const { bindDriveEntry, ownsDriveEntry } = require('./versionChanges');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { repairQueuedPaths } = require('./pathRepair');
const { stage, publish, pinned } = require('../vault/versionArchive');
const { isInTrash } = require('@televault/core');
const { shouldSkipDownload, resolveConflictVaultPath } = require('./gdriveDiscovery');
const { createSpeedTracker } = require('../transfer/transferMetrics');
const { DownloadGate } = require('./downloadGate');
const { createAbortError } = require('./gdriveFloodController');
const { checkDiskSpaceForGDriveSync } = require('../diskSpace');

function isDownloadIntegrityMismatch(err) {
  const msg = String(err?.message || err || '');
  return /Download (md5|size) mismatch/i.test(msg);
}

const uploaderMethods = {
  _assertSubscriptionExists(driveFileId, vaultPath) {
    if (typeof this.db?.gdriveSubscriptionsAll !== 'function') return;
    if (String(vaultPath).startsWith('/GoogleDrive/')) return;
    const current_subscriptions = this.db.gdriveSubscriptionsAll();
    const matching_subscription = current_subscriptions.some((subscription_item) => (
      subscription_item.isFolder
        ? String(vaultPath).startsWith(subscription_item.vaultPath)
        : subscription_item.driveId === driveFileId || subscription_item.vaultPath === vaultPath
    ));
    if (!matching_subscription) throw createAbortError();
  },

  _getVaultEntriesAtPath(vaultPath) {
    if (this._sharedDb) {
      if (typeof this._isVaultAlignedWithActiveDb === 'function' && !this._isVaultAlignedWithActiveDb()) {
        return null;
      }
      const vault_db = this.vault?.db;
      if (vault_db && typeof vault_db.getEntriesByPath === 'function') {
        return vault_db.getEntriesByPath(vaultPath).filter((e) => !isInTrash(e.path));
      }
      const entries = this._vaultEntries();
      if (!Array.isArray(entries)) return null;
      return entries.filter((e) => e.path === vaultPath && !isInTrash(e.path));
    }
    const vault_db = this.vault?.db;
    if (vault_db && typeof vault_db.getEntriesByPath === 'function') {
      return vault_db.getEntriesByPath(vaultPath).filter((e) => !isInTrash(e.path));
    }
    if (typeof this.db?.getEntriesByPath === 'function') {
      return this.db.getEntriesByPath(vaultPath).filter((e) => !isInTrash(e.path));
    }
    const entries = this._vaultEntries();
    if (!Array.isArray(entries)) return null;
    return entries.filter((e) => e.path === vaultPath && !isInTrash(e.path));
  },

  async _syncFile(item, signal, workerId) {
    let { driveFileId, fileName, drivePath, vaultPath, size, modifiedTime, md5Checksum = null } = item;
    if (typeof this._isVaultAlignedWithActiveDb === 'function' && !this._isVaultAlignedWithActiveDb()) {
      throw createAbortError();
    }
    const vault = this.vault;
    try {
      ({ fileName, drivePath, vaultPath } = repairQueuedPaths(this.db, { driveFileId, fileName, drivePath, vaultPath }));
      if (typeof this._shouldSyncFile === 'function' && !this._shouldSyncFile(fileName, this.db.gdriveCacheNodesGet?.(driveFileId)?.drivePath || drivePath)) {
        console.log(`[GDriveSyncService] _syncFile skipping ignored file: ${fileName}`);
        this.db.gdriveSyncQueueRemove(driveFileId);
        return;
      }
      if (!workerId || !this._activeWorkersMap || this._activeWorkersMap.size <= 1) {
        this.currentSyncProgress = 0;
        this._currentSpeedBps = 0;
        this._syncPhase = 'download';
        this._downloadFraction = 0;
        this._uploadFraction = 0;
        this._downloadSpeedTracker = createSpeedTracker({ now: this._now });
      }
      if (typeof this.onChange === 'function') this.onChange();

      if (signal?.aborted) throw createAbortError();

      const existing_manifest = this.db.gdriveManifestGet(driveFileId);
      const matching_entries = this._getVaultEntriesAtPath(vaultPath);
      if (!Array.isArray(matching_entries)) throw createAbortError();
      const matching_entry = matching_entries.find(
        (vault_entry) => Number(vault_entry.size) === Number(size),
      ) || matching_entries[0] || null;
      if (shouldSkipDownload({
        manifest: existing_manifest,
        driveMd5: md5Checksum,
        vaultEntry: matching_entry,
        driveSize: size,
      })) {
        this._assertSubscriptionExists(driveFileId, vaultPath);
        this.db.gdriveManifestUpsert({
          driveFileId,
          drivePath,
          vaultPath,
          md5: md5Checksum,
          sha256: existing_manifest?.sha256 ?? matching_entry.sha256,
          size: existing_manifest?.size ?? matching_entry.size,
          driveModifiedTime: modifiedTime,
        });
        this.db.gdriveSyncErrorRemove(driveFileId);
        return;
      }

      // Download to temp — check available disk space BEFORE downloading any bytes
      const customTempDir = this.db.gdriveStateGet('temp_download_dir', '');
      const defaultTempRoot = os.tmpdir?.() || '/tmp';
      const downloadDir = (customTempDir && fs.existsSync(customTempDir))
        ? customTempDir
        : path.join(defaultTempRoot, 'gdrive-sync');
      const partsDir = path.join(defaultTempRoot, 'televault');
      const safeName = String(fileName || '').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
      const expectedTempPath = path.join(downloadDir, `${driveFileId}_${safeName}`);
      const getExistingPartialBytes = () => {
        try {
          if (fs.existsSync(expectedTempPath)) {
            const st = fs.statSync(expectedTempPath);
            return st.size < (Number(size) || 0) ? st.size : 0;
          }
        } catch {
          // ignore
        }
        return 0;
      };
      const assertEnoughDiskSpace = (targetSize) => {
        if (!(Number(targetSize) > 0)) return;
        const spaceCheck = checkDiskSpaceForGDriveSync({
          fileSize: targetSize,
          downloadDir,
          partsDir,
          existingPartialBytes: getExistingPartialBytes(),
          getAvailableBytes: this._getAvailableDiskBytes,
        });
        if (!spaceCheck.ok) {
          throw spaceCheck.error;
        }
      };

      assertEnoughDiskSpace(size);

      const gate = this._downloadGate ??= new DownloadGate();
      let resultHolder = {};
      const download = () => gate.run(size, signal, async () => {
        // A flood wait may have started while this file waited for capacity.
        await this._awaitTelegramFloodClear(signal);
        if (signal?.aborted) throw createAbortError();
        const startedAt = Date.now();
        const file = await this.api.downloadFile(driveFileId, fileName, customTempDir, (progress) => {
          this._noteDownloadProgress(progress, size, workerId);
        }, {
          signal,
          expectedSize: size,
          expectedMd5: md5Checksum,
          resultHolder,
        });
        const elapsed_sec = Math.max(0.001, (Date.now() - startedAt) / 1000);
        const mbps = (Number(size) || 0) / elapsed_sec / (1024 * 1024);
        console.log(`[GDrive] download done ${fileName}: ${mbps.toFixed(2)} MB/s (${size || 0} bytes in ${elapsed_sec.toFixed(1)}s)`);
        return file;
      });
      let tempPath;
      try {
        tempPath = await download();
      } catch (downloadErr) {
        if (signal?.aborted || !isDownloadIntegrityMismatch(downloadErr) || typeof this.api?.getFile !== 'function') {
          throw downloadErr;
        }
        let fresh = null;
        try {
          fresh = await this.api.getFile(driveFileId);
        } catch {
          throw downloadErr;
        }
        if (signal?.aborted) throw createAbortError();
        if (!fresh || fresh.trashed) throw downloadErr;
        const freshMd5 = fresh.md5Checksum || null;
        const freshSize = Number(fresh.size) || 0;
        const metadataChanged = (freshMd5 && freshMd5 !== md5Checksum)
          || (freshSize > 0 && freshSize !== (Number(size) || 0));
        if (!metadataChanged) throw downloadErr;

        md5Checksum = freshMd5 || md5Checksum;
        if (freshSize > 0) size = freshSize;
        if (fresh.modifiedTime) modifiedTime = fresh.modifiedTime;
        assertEnoughDiskSpace(size);
        if (workerId) {
          // Worker retries reuse this item. Pause/resume claims it from SQLite again.
          Object.assign(item, { size, md5Checksum, modifiedTime });
          this.db.gdriveSyncQueueUpdateMetadataIfOwner(driveFileId, workerId, item);
          const task = this._activeWorkersMap?.get(workerId);
          if (task) {
            task.size = size;
            task.speedTracker?.reset();
            this._noteDownloadProgress(0, size, workerId);
          }
        }
        resultHolder = {};
        console.warn(`[GDriveSyncService] Refreshed stale Drive metadata for ${fileName} after integrity mismatch; retrying download`);
        tempPath = await download();
      }

      // Only an active upload or a failed transfer awaiting retry needs this download.
      let keepTemp = false;
      let uploadCompleted = false;
      try {
        if (signal?.aborted) throw createAbortError();
        const verified_size = fs.statSync(tempPath).size;
        let sha256 = resultHolder.sha256;
        if (!sha256) {
          this._noteHashProgress(workerId);
          sha256 = await this._sha256OfAsync(tempPath, signal);
        }
        if (signal?.aborted) throw createAbortError();
        this._assertSubscriptionExists(driveFileId, vaultPath);

        // Dedup check: if same SHA256 + size already on vault at same path, skip
        const original_vault_path = vaultPath;
        const existingEntries = this._getVaultEntriesAtPath(original_vault_path);
        let previous = null;
        if (existingEntries.length > 0) {
          const existing = existingEntries.find(
            (vault_entry) => vault_entry.sha256 === sha256 && vault_entry.size === verified_size,
          ) || null;
          if (existing) {
            uploadCompleted = true;
            this._assertSubscriptionExists(driveFileId, vaultPath);
            bindDriveEntry(vault, driveFileId, vaultPath, sha256);
            this.db.gdriveManifestUpsert({
              driveFileId, drivePath, vaultPath, md5: md5Checksum, sha256, size: verified_size,
              driveModifiedTime: modifiedTime,
            });
            this.db.gdriveSyncErrorRemove(driveFileId);
            return;
          }

          const owned = ownsDriveEntry(vault, driveFileId, existingEntries[0])
            && existing_manifest?.vaultPath === vaultPath
            && !this.db.gdriveManifestHasOtherOwner?.(driveFileId, vaultPath);
          const linked = owned && existingEntries[0].sha256 === existing_manifest.sha256;
          const restored = pinned(vault, existingEntries[0]);
          if (restored && (!owned || existing_manifest.driveModifiedTime === modifiedTime
              || (md5Checksum && existing_manifest.md5 === md5Checksum))) {
            throw new Error('archive_restored');
          }
          const conflict_policy = linked || restored ? 'overwrite' : this.db.gdriveStateGet('conflict_policy', 'skip');
          const all_vault_entries = this._vaultEntries();
          if (!Array.isArray(all_vault_entries)) throw createAbortError();
          const existing_paths = all_vault_entries.map((vault_entry) => vault_entry.path);
          const conflict_decision = resolveConflictVaultPath({
            policy: conflict_policy,
            vaultPath,
            existingPaths: existing_paths,
            now: new Date(),
          });
          if (conflict_decision.action === 'skip') {
            this._assertSubscriptionExists(driveFileId, vaultPath);
            this.db.gdriveSyncErrorAdd({
              driveFileId,
              fileName,
              drivePath,
              vaultPath,
              size,
              modifiedTime,
              errorMessage: 'conflict: vault has different content',
            });
            return;
          }
          if (conflict_policy === 'overwrite' && conflict_decision.vaultPath === original_vault_path) {
            if (existingEntries.length !== 1) throw new Error('archive_ambiguous');
            previous = existingEntries[0];
          }
          vaultPath = conflict_decision.vaultPath;
        }

        // Upload to Telegram vault
        if (signal?.aborted) throw createAbortError();
        const uploadPath = previous ? stage(vaultPath, 'gdrive') : vaultPath;
        const pending_upload = await vault.enqueueUpload(tempPath, uploadPath, {
          metadata: { source: 'gdrive', sha256 },
          sha256,
        });
        if (pending_upload.reason === 'already_queued') {
          // Drive uses a stable temp path, so another task may still be reading it.
          keepTemp = pending_upload.task?.localPath === tempPath;
          throw new Error('archive_busy');
        }
        let active_cancellation = null;
        let active_unsubscribe = null;
        try {
          if (!pending_upload.skipped && pending_upload.task) {
            keepTemp = true;
            active_cancellation = () => vault.queue.cancel(pending_upload.task.id);
            signal?.addEventListener('abort', active_cancellation, { once: true });
            if (signal?.aborted) active_cancellation();

            active_unsubscribe = pending_upload.task.onProgress((progress) => {
              const uploadSpeedBps = Number(pending_upload.task.speedBps) > 0
                ? Number(pending_upload.task.speedBps)
                : (pending_upload.task.speedTracker?.getSnapshot?.().speedBps || 0);
              this._noteUploadProgress(
                progress,
                uploadSpeedBps,
                workerId,
                pending_upload.task.metadata?.uploaderLabel || null,
                pending_upload.task.metadata?.uploaderType || null,
              );
            });
            this._noteUploadProgress(
              0,
              0,
              workerId,
              pending_upload.task.metadata?.uploaderLabel || null,
              pending_upload.task.metadata?.uploaderType || null,
            );
            await pending_upload.done;
            if (pending_upload.task.status === 'failed') {
              const upload_error = pending_upload.task.error || new Error('Upload failed');
              throw upload_error instanceof Error
                ? upload_error
                : new Error(String(upload_error.message || upload_error));
            }
            keepTemp = false;
            if (pending_upload.task.status === 'cancelled') throw createAbortError();
          } else {
            this.currentSyncProgress = 1;
            this._downloadFraction = 1;
            this._uploadFraction = 1;
            this._currentSpeedBps = 0;
            this._notifyProgress();
          }
          uploadCompleted = true;
          if (signal?.aborted) throw createAbortError();
        } finally {
          if (pending_upload.task?.status === 'cancelled') keepTemp = false;
          if (active_cancellation) {
            signal?.removeEventListener('abort', active_cancellation);
          }
          active_unsubscribe?.();
        }

        if (previous) {
          if (signal?.aborted || vault !== this.vault || this._disposed) throw createAbortError();
          this._assertSubscriptionExists(driveFileId, original_vault_path);
          await publish(vault, previous, uploadPath, sha256);
        }

        if (signal?.aborted) throw createAbortError();
        this._assertSubscriptionExists(driveFileId, original_vault_path);
        bindDriveEntry(vault, driveFileId, vaultPath, sha256);
        this.db.gdriveManifestUpsert({
          driveFileId, drivePath, vaultPath, md5: md5Checksum, sha256, size: verified_size,
          driveModifiedTime: modifiedTime,
        });
        this.db.gdriveSyncErrorRemove(driveFileId);
      } finally {
        // Staged uploads use distinct destinations but may share a Drive download.
        // A successful retry supersedes earlier failed tasks for that download.
        const stillNeeded = vault.queue?.tasks?.some(task =>
          task.kind === 'upload' && task.localPath === tempPath &&
          (['queued', 'running', 'paused'].includes(task.status) || (!uploadCompleted && task.status === 'failed')));
        if (!keepTemp && !stillNeeded) {
          try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); }
          catch (e) { console.warn('[GDriveSyncService] temp cleanup failed:', e); }
        }
      }
    } catch (e) {
      if (signal?.aborted) {
        if (e.name === 'AbortError') throw e;
        throw createAbortError();
      }
      if (e.name === 'AbortError') throw e;
      this._assertSubscriptionExists(driveFileId, vaultPath);
      this.db.gdriveSyncErrorAdd({
        driveFileId, fileName, drivePath, vaultPath, size,
        modifiedTime, errorMessage: String(e.message || e),
      });
      throw e;
    }
  },
};

module.exports = { uploaderMethods };
