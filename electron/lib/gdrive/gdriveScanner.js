const { applyDriveChanges, applyCachedChanges } = require('./versionChanges');
const { isInTrash } = require('@televault/core');
const {
  nfcPath,
  matchChangeToSubscription,
  buildVaultPath,
  shouldEnqueueDriveFile,
  buildVaultLookupIndex,
} = require('./gdriveDiscovery');
const { fetchFullIndex, fetchScopedIndex } = require('./gdriveCacheIndexer');
const { applyChangesToCache, isTokenExpiredError } = require('./gdriveCacheDelta');
const { isAuthError, FRIENDLY_AUTH_ERROR_MSG } = require('./gdriveFloodController');
const { isMacOSMetadata } = require('./fileFilters');

/**
 * Finds queued (non-running) sync queue entries belonging to scanned subscriptions
 * whose driveFileId was not seen in the latest Google Drive scan.
 *
 * @param {object} params
 * @param {Array<object>} params.queuedItems
 * @param {Array<object>} params.scannedSubs
 * @param {Set<string>} params.seenDriveFileIds
 * @returns {string[]}
 */
function findStaleQueuedDriveFileIds({ queuedItems = [], scannedSubs = [], seenDriveFileIds = new Set() }) {
  if (!Array.isArray(queuedItems) || !Array.isArray(scannedSubs) || scannedSubs.length === 0) {
    return [];
  }
  const normalizedSubs = scannedSubs.map((sub) => {
    const rawVaultPath = nfcPath(sub?.vaultPath || '');
    const isFolder = Boolean(sub?.isFolder);
    const prefix = isFolder && rawVaultPath && !rawVaultPath.endsWith('/')
      ? `${rawVaultPath}/`
      : rawVaultPath;
    return { isFolder, prefix };
  }).filter((sub) => Boolean(sub.prefix));

  if (normalizedSubs.length === 0) return [];

  const staleIds = [];
  for (const item of queuedItems) {
    if (!item || item.status !== 'queued' || !item.driveFileId) continue;
    if (seenDriveFileIds.has(item.driveFileId)) continue;
    const itemVaultPath = nfcPath(item.vaultPath || '');
    if (!itemVaultPath) continue;
    const inScannedSub = normalizedSubs.some((sub) => (
      sub.isFolder ? itemVaultPath.startsWith(sub.prefix) : itemVaultPath === sub.prefix
    ));
    if (inScannedSub) {
      staleIds.push(item.driveFileId);
    }
  }
  return staleIds;
}

const scannerMethods = {
  setPollInterval(ms) {
    this._pollIntervalMs = ms;
    this.db.gdriveStateSet('poll_interval_ms', ms.toString());
    if (this._pollTimer) {
      this.stopPolling();
      if (ms > 0) this.startPolling().catch((err) => console.error('[GDriveSyncService] startPolling failed:', err?.message || err));
    }
  },

  async startPolling() {
    if (this.vault?.versionOperation) await this.vault.versionOperation;
    const pendingTarget = this.waitForSyncTarget?.() ?? this._syncTargetReady;
    if (pendingTarget) {
      try {
        await pendingTarget;
      } catch {
        // _applySavedSyncTarget already handles fallback
      }
    }

    if (this._disposed || this._pollTimer || this._pollIntervalMs <= 0) return;
    if (!this.auth.isConnected() || this.isPaused) return;

    if (this._pathMaintenance) {
      this._pollAfterMaintenance = true;
      return;
    }
    const requeued = this._requeueOrphanManifests();
    const isAutoSync = typeof this.isAutoSyncEnabled === 'function'
      ? this.isAutoSyncEnabled()
      : (typeof this.db?.gdriveStateGet === 'function' ? this.db.gdriveStateGet('auto_sync_after_scan', '1') !== '0' : true);
    if (requeued > 0) {
      this.pendingCount = this.db.gdriveSyncQueueCount();
      if (!this.isPaused && isAutoSync) {
        this._startQueueWorker();
      }
      if (typeof this.onChange === 'function') this.onChange();
    }

    void this._runPollSync();
    this._pollTimer = setInterval(() => void this._runPollSync(), this._pollIntervalMs);
  },

  stopPolling() {
    this._pollAfterMaintenance = false;
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  },

  _checkVaultIndexSanity({ allowMassRequeue = false } = {}) {
    if (typeof this._isVaultAlignedWithActiveDb === 'function' && !this._isVaultAlignedWithActiveDb()) {
      return { ok: false, reason: 'misaligned' };
    }
    const vaultEntries = this._vaultEntries({ driveLookup: true });
    if (!Array.isArray(vaultEntries)) {
      return { ok: false, reason: 'unavailable' };
    }

    const manifests = typeof this.db?.gdriveManifestAll === 'function' ? this.db.gdriveManifestAll() : [];
    const vaultPaths = new Set(
      vaultEntries
        .filter((entry_item) => !isInTrash(entry_item.path))
        .map((entry_item) => nfcPath(entry_item.path)),
    );

    if (manifests.length === 0) {
      return { ok: true, vaultEntries, vaultPaths, manifests, orphans: [] };
    }

    if (vaultPaths.size === 0 && manifests.length >= 5 && !allowMassRequeue) {
      return {
        ok: false,
        reason: 'empty_vault',
        manifestCount: manifests.length,
        orphanCount: manifests.length,
      };
    }

    const orphans = manifests.filter((manifest) => !vaultPaths.has(nfcPath(manifest.vaultPath)));
    if (manifests.length >= 20 && orphans.length / manifests.length >= 0.8 && !allowMassRequeue) {
      return {
        ok: false,
        reason: 'mass_orphan',
        manifestCount: manifests.length,
        orphanCount: orphans.length,
      };
    }

    return { ok: true, vaultEntries, vaultPaths, manifests, orphans };
  },

  _requeueOrphanManifests({ allowMassRequeue = false, sanity = this._checkVaultIndexSanity({ allowMassRequeue }) } = {}) {
    if (typeof this.db?.gdriveManifestAll !== 'function') return 0;
    if (!sanity.ok) {
      if (sanity.reason === 'misaligned') {
        console.warn('[GDriveSyncService] Skipping orphan manifest check: vault is misaligned with active sync DB');
      } else if (sanity.reason === 'unavailable') {
        console.warn('[GDriveSyncService] Skipping orphan manifest check: vault index unavailable');
      } else if (sanity.reason === 'empty_vault') {
        console.warn(
          `[GDriveSyncService] Skipping orphan requeue: vault index has 0 visible entries while manifest has ${sanity.manifestCount} entries`,
        );
      } else if (sanity.reason === 'mass_orphan') {
        console.warn(
          `[GDriveSyncService] Refusing mass orphan requeue (${sanity.orphanCount}/${sanity.manifestCount}) without verified full rescan`,
        );
      }
      return 0;
    }

    const { orphans } = sanity;
    if (orphans.length === 0) return 0;

    const already_queued = new Set(
      (typeof this.db.gdriveSyncQueueGetAll === 'function'
        ? this.db.gdriveSyncQueueGetAll()
        : []
      ).map((item) => item.driveFileId),
    );
    let requeued = 0;
    const apply = () => {
      for (const manifest of orphans) {
        this.db.gdriveManifestDelete(manifest.driveFileId);
        if (!already_queued.has(manifest.driveFileId)) {
          const leaf = String(manifest.drivePath || '').split('/').pop() || manifest.drivePath;
          if (typeof this._shouldSyncFile === 'function' && !this._shouldSyncFile(leaf, manifest.drivePath)) {
            continue;
          }
          this.db.gdriveSyncQueueAdd({
            driveFileId: manifest.driveFileId,
            fileName: leaf,
            drivePath: manifest.drivePath,
            vaultPath: manifest.vaultPath,
            size: manifest.size,
            modifiedTime: manifest.driveModifiedTime,
            md5Checksum: manifest.md5 || null,
          });
          already_queued.add(manifest.driveFileId);
        }
        requeued += 1;
      }
    };
    if (typeof this.db?.gdriveTransaction === 'function') {
      this.db.gdriveTransaction(apply);
    } else {
      apply();
    }
    if (requeued > 0 && typeof this.db?.gdriveManifestAll === 'function') {
      this.syncedCount = this.db.gdriveManifestAll().length;
    }
    return requeued;
  },

  async rescanSyncTargetVault(onProgress, opts = {}) {
    const signal = opts?.signal;
    const pendingTarget = this.waitForSyncTarget?.() ?? this._syncTargetReady;
    if (pendingTarget) {
      try {
        await pendingTarget;
      } catch {
        // Fallback handled in _applySavedSyncTarget
      }
    }
    const vault = this.vault;
    if (!vault?.channel || typeof vault.channel.scanHistory !== 'function' || vault.chatId == null) {
      throw new Error('vault_unavailable');
    }
    const chatId = Number(vault.chatId);
    this.vaultRescanBusy = true;
    this.vaultRescanInfo = { messagesScanned: 0 };
    if (typeof this.onChange === 'function') this.onChange();
    try {
      const scanned = await vault.channel.scanHistory(
        chatId,
        (n) => {
          this.vaultRescanInfo = { messagesScanned: n };
          if (typeof this.onChange === 'function') this.onChange();
          if (typeof onProgress === 'function') onProgress(n);
        },
        { forceFull: true, signal },
      );
      if (typeof this.reconcileExistingVaultFiles === 'function') {
        try {
          this.reconcileExistingVaultFiles();
        } catch (recErr) {
          console.warn('[GDriveSyncService] Reconcile after vault rescan error:', recErr);
        }
      }
      // After a verified full Telegram rescan, allow clearing legitimately deleted manifests
      if (typeof this._requeueOrphanManifests === 'function') {
        try {
          const requeued = this._requeueOrphanManifests({ allowMassRequeue: true });
          if (requeued > 0 && typeof this.db?.gdriveSyncQueueCount === 'function') {
            this.pendingCount = this.db.gdriveSyncQueueCount();
          }
        } catch (orphanErr) {
          console.warn('[GDriveSyncService] Orphan cleanup after vault rescan error:', orphanErr);
        }
      }
      const fileCount = (this._vaultEntries() || []).filter(
        (entry) => !isInTrash(entry.path) && !String(entry.path).endsWith('/'),
      ).length;
      return { ok: true, scanned, fileCount, chatId };
    } catch (e) {
      if (e.name === 'AbortError' || signal?.aborted) {
        return { ok: false, aborted: true };
      }
      throw e;
    } finally {
      this.vaultRescanBusy = false;
      this.vaultRescanInfo = null;
      if (typeof this.onChange === 'function') this.onChange();
    }
  },

  async scanNow(opts = {}) {
    const { forceIndex = false } = opts;
    if (this.vault?.versionOperation || this._pathMaintenance || this._scanPending) {
      throw new Error('Đang trong quá trình quét hoặc đồng bộ Google Drive.');
    }
    // Each wait owns its cancellation callback. An old wait must never release a newer scan.
    let cancel;
    const cancelled = new Promise(resolve => { cancel = resolve; });
    this._scanPending = cancel;
    try {
      const pendingTarget = this.waitForSyncTarget?.() ?? this._syncTargetReady;
      if (pendingTarget) await Promise.race([pendingTarget, cancelled]);
      if (this._scanPending !== cancel) return;
    } finally {
      if (this._scanPending === cancel) this._scanPending = null;
    }
    if (this._disposed) return;
    const captured_generation = this._lifecycleGeneration || 0;
    if (!this.auth.isConnected()) {
      const errMsg = 'Chưa kết nối tài khoản Google Drive hoặc phiên làm việc đã kết thúc. Vui lòng kết nối lại tài khoản.';
      this.status = 'disconnected';
      this.lastError = errMsg;
      this.scanPhase = null;
      this.scanInfo = null;
      this._syncInProgress = false;
      if (typeof this._stopActiveWorkersAndClaims === 'function') {
        this._stopActiveWorkersAndClaims();
      }
      if (typeof this.onChange === 'function') this.onChange();
      throw new Error(errMsg);
    }
    if (this._syncInProgress) {
      throw new Error('Đang trong quá trình quét hoặc đồng bộ Google Drive.');
    }
    if (this.isPaused && !forceIndex) {
      throw new Error('Đồng bộ Google Drive đang tạm dừng.');
    }

    const controller = new AbortController();
    this._activeAbortController = controller;
    this._syncInProgress = true;
    this.status = 'syncing';
    this.scanPhase = 'preparing';
    this.scanInfo = { currentFolder: '/', filesFound: 0 };
    this.lastError = null;
    this.onChange?.(true);

    // Full snapshots include the entire history and queue. Only send counters
    // between the start and terminal snapshots, including on phase transitions.
    let lastPhase;
    let lastSent = 0;
    let pendingSample;
    let progressTimer;
    const reportScan = () => {
      if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
      const now = Date.now();
      if (this.scanInfo?.recentItems?.length) pendingSample = this.scanInfo.recentItems;
      clearTimeout(progressTimer);
      const delay = 200 - (now - lastSent);
      if (lastPhase === this.scanPhase && delay > 0) {
        // Deliver the last operation even when it is followed by a long network wait.
        if (this.scanInfo?.operation) progressTimer = setTimeout(reportScan, delay);
        return;
      }
      lastSent = now;
      lastPhase = this.scanPhase;
      if (!this.onProgress) return this.onChange?.();
      // Carry the latest page across a phase boundary if it arrived within the throttle window.
      const scanInfo = pendingSample ? { ...this.scanInfo, recentItems: pendingSample } : this.scanInfo;
      pendingSample = undefined;
      this.onProgress({ scanPhase: this.scanPhase, scanInfo });
    };

    const runChanges = async process => {
      const filesFound = this.scanInfo?.filesFound || 0;
      const task = process((checked, total, phase = 'reconciling', detail) => {
        if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
        this.scanPhase = phase;
        this.scanInfo = { filesFound, checked, total, ...detail };
        reportScan();
      });
      this._changeTask = task;
      try {
        const unverified = await task;
        if (unverified && !controller.signal.aborted) throw new Error('drive_trash_unverified');
      } finally {
        if (this._changeTask === task) this._changeTask = null;
      }
    };

    // Validate token freshness and proactively verify connection to Google Drive API
    try {
      if (typeof this.auth?.getValidToken === 'function') {
        await this.auth.getValidToken();
      }
      if (!this._isLifecycleCurrent(captured_generation) || controller.signal.aborted) return;
      if (typeof this.api?.getAbout === 'function') {
        await this.api.getAbout();
      }
    } catch (authErr) {
      if (!this._isLifecycleCurrent(captured_generation) || controller.signal.aborted) return;
      this._activeAbortController = null;
      const friendlyErr = isAuthError(authErr)
        ? FRIENDLY_AUTH_ERROR_MSG
        : `Lỗi kết nối Google Drive: ${authErr?.message || authErr}`;
      this.status = 'error';
      this.lastError = friendlyErr;
      this._syncInProgress = false;
      this.scanPhase = null;
      this.scanInfo = null;
      if (typeof this._stopActiveWorkersAndClaims === 'function') {
        this._stopActiveWorkersAndClaims();
      }
      if (typeof this.onChange === 'function') this.onChange();
      throw new Error(friendlyErr);
    }

    try {
      await this._awaitTelegramFloodClear(controller.signal);
      if (!this._isLifecycleCurrent(captured_generation) || controller.signal.aborted) return;

      this._stopActiveWorkersAndClaims?.();
      const preScanSanity = this._checkVaultIndexSanity();
      if (!preScanSanity.ok) {
        throw new Error(
          preScanSanity.reason === 'misaligned' || preScanSanity.reason === 'unavailable'
            ? 'Index Vault đích chưa sẵn sàng hoặc không khớp. Vui lòng thử lại hoặc quét lại TeleVault.'
            : 'Phát hiện chênh lệch lớn giữa index TeleVault và lịch sử đồng bộ. Hãy bấm "Quét lại Televault" trước khi quét Google Drive để tránh tải trùng.'
        );
      }

      if (this._requeueOrphanManifests({ sanity: preScanSanity }) > 0) {
        this.pendingCount = this.db.gdriveSyncQueueCount();
        reportScan();
      }

      const subs = this.db.gdriveSubscriptionsAll().filter(s => s.enabled);

      this.scanPhase = 'scanning';
      this.scanInfo = { currentFolder: '/', filesFound: 0 };
      this.totalCount = 0;
      this.syncedCount = 0;
      this.currentSyncFile = null;
      this.currentSyncProgress = 0;
      reportScan();

      const canUseCache = typeof this.db?.gdriveCacheNodesCount === 'function'
        && typeof this.db?.gdriveCacheNodesQuerySubtree === 'function';

      const shouldFetchIndex = canUseCache && (
        forceIndex ||
        this.db.gdriveCacheNodesCount() === 0 ||
        this.db.gdriveStateGet('cache_status') !== 'ready' ||
        (typeof this.db.gdriveCacheHasCorruptedNodes === 'function' && this.db.gdriveCacheHasCorruptedNodes())
      );

      if (shouldFetchIndex) {
        const useScoped = subs.length > 0 && (
          typeof this.api?.listAllFilesFlat === 'function' || typeof this.api?.listFolder === 'function'
        );
        const onIndexProgress = (p) => {
          if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
          this.scanPhase = p.phase === 'ready' ? 'reconciling' : p.phase;
          this.scanInfo = {
            currentFolder: p.currentFolder || '/',
            filesFound: p.loadedCount,
            totalCount: p.totalCount,
            recentItems: p.recentItems || [],
          };
          reportScan();
        };

        if (useScoped) {
          this.scanPhase = 'indexing';
          this.scanInfo = { currentFolder: '/', filesFound: 0 };
          reportScan();
          await fetchScopedIndex(this.api, this.db, subs, onIndexProgress, { signal: controller.signal });
          if (!this._isLifecycleCurrent(captured_generation) || controller.signal.aborted) return;
        } else if (typeof this.api?.listAllFilesFlat === 'function') {
          this.scanPhase = 'indexing';
          this.scanInfo = { currentFolder: '/', filesFound: 0 };
          reportScan();
          await fetchFullIndex(this.api, this.db, onIndexProgress, { signal: controller.signal });
          if (!this._isLifecycleCurrent(captured_generation) || controller.signal.aborted) return;
        }
      }

      if (canUseCache) {
        this.scanPhase = 'reconciling';
        const filesFound = this.db.gdriveCacheNodesCount();
        this.scanInfo = { currentFolder: '/', filesFound };
        reportScan();
        await runChanges(onProgress => applyCachedChanges(this, subs, controller.signal, onProgress));
        if (!this._isLifecycleCurrent(captured_generation) || controller.signal.aborted) return;
      }
      this.scanPhase = 'vault-index';
      this.scanInfo = { filesFound: this.scanInfo?.filesFound };
      reportScan();
      await new Promise(resolve => setImmediate(resolve));
      if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
      const scanVaultEntries = this._vaultEntries({ driveLookup: true });
      if (!Array.isArray(scanVaultEntries)) {
        throw new Error('Index Vault đích không khả dụng.');
      }
      const vaultLookup = buildVaultLookupIndex([]);
      for (const [index, entry] of scanVaultEntries.entries()) {
        if (index && index % 500 === 0) {
          this.scanInfo = { filesFound: this.scanInfo.filesFound, checked: index, total: scanVaultEntries.length };
          reportScan();
          await new Promise(resolve => setImmediate(resolve));
          if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
        }
        vaultLookup.addEntry(entry);
      }
      this.scanPhase = 'comparing';
      this.scanInfo = { filesFound: this.scanInfo.filesFound };
      reportScan();
      const seenDriveFileIds = new Set();
      const scannedSubs = [];

      for (const sub of subs) {
        if (isMacOSMetadata(sub.drivePath?.replace(/\/$/, ''))) continue;
        if (canUseCache && this.db.gdriveCacheNodesCount() > 0) {
          if (sub.isFolder) {
            const folderNode = this.db.gdriveCacheNodesGet(sub.driveId);
            const subDrivePath = folderNode?.drivePath || (sub.drivePath.endsWith('/') ? sub.drivePath : `${sub.drivePath}/`);
            const cachedFiles = this.db.gdriveCacheNodesQuerySubtree(subDrivePath, {
              filesOnly: true,
              nonTrashedOnly: true,
            });

            const reportComparison = (checked) => {
              this.scanInfo = { filesFound: this.scanInfo?.filesFound, currentFolder: subDrivePath, checked, total: cachedFiles.length };
              reportScan();
            };
            reportComparison(0);
            let loopIndex = 0;
            for (const f of cachedFiles) {
              if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
              if (loopIndex && loopIndex % 100 === 0) {
                reportComparison(loopIndex);
                await new Promise((resolve) => setImmediate(resolve));
                if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
              }
              loopIndex += 1;
              if (f.mimeType && f.mimeType.startsWith('application/vnd.google-apps.')) continue;
              if (!this._shouldSyncFile(f.name, f.drivePath)) continue;
              seenDriveFileIds.add(f.id);

              const relativePath = f.drivePath.startsWith(subDrivePath)
                ? f.drivePath.slice(subDrivePath.length)
                : f.name;
              const target_path = `${sub.vaultPath}${relativePath}`.replace(/\/+/g, '/');

              const manifest = this.db.gdriveManifestGet(f.id);
              if (!manifest) {
                const match = vaultLookup.findMatch({
                  targetPath: target_path,
                  drivePath: f.drivePath || relativePath,
                  fileName: f.name,
                  size: f.size,
                });
                if (match) {
                  this.db.gdriveManifestUpsert({
                    driveFileId: f.id,
                    drivePath: relativePath,
                    vaultPath: match.path,
                    md5: f.md5Checksum || null,
                    sha256: match.sha256,
                    size: Number(f.size),
                    driveModifiedTime: f.modifiedTime || new Date().toISOString(),
                  });
                  this.db.gdriveSyncQueueRemove(f.id);
                  this.db.gdriveSyncErrorRemove(f.id);
                  this.syncedCount += 1;
                  continue;
                }
              }

              const normTarget = nfcPath(manifest?.vaultPath || target_path);
              const vault_entries_at_path = vaultLookup.getEntriesAtPath(normTarget);
              if (!shouldEnqueueDriveFile({
                manifest,
                driveModifiedTime: f.modifiedTime,
                driveMd5: f.md5Checksum,
                vaultEntry: vault_entries_at_path[0] || null,
                vaultEntriesAtPath: vault_entries_at_path,
                driveSize: f.size,
              })) continue;

              if (!this._hasEnabledSubscription(f.id, target_path)) continue;
              this.db.gdriveSyncQueueAdd({
                driveFileId: f.id,
                fileName: f.name,
                drivePath: relativePath,
                vaultPath: target_path,
                size: f.size,
                modifiedTime: f.modifiedTime,
                md5Checksum: f.md5Checksum,
              });
              this.totalCount += 1;
              if (loopIndex % 50 === 0) {
                this.pendingCount = this.db.gdriveSyncQueueCount();
                reportScan();
              }
            }
            reportComparison(loopIndex);
            this.pendingCount = this.db.gdriveSyncQueueCount();
            reportScan();
            scannedSubs.push(sub);
          } else {
            const f = this.db.gdriveCacheNodesGet(sub.driveId);
            scannedSubs.push(sub);
            if (f && !f.trashed && !f.mimeType?.startsWith('application/vnd.google-apps.') && this._shouldSyncFile(f.name, f.drivePath || sub.drivePath)) {
              seenDriveFileIds.add(f.id);
              const manifest = this.db.gdriveManifestGet(sub.driveId);
              if (!manifest) {
                const match = vaultLookup.findMatch({
                  targetPath: sub.vaultPath,
                  drivePath: sub.drivePath,
                  fileName: f.name,
                  size: f.size,
                });
                if (match) {
                  this.db.gdriveManifestUpsert({
                    driveFileId: f.id,
                    drivePath: sub.drivePath,
                    vaultPath: match.path,
                    md5: f.md5Checksum || null,
                    sha256: match.sha256,
                    size: Number(f.size),
                    driveModifiedTime: f.modifiedTime || new Date().toISOString(),
                  });
                  this.db.gdriveSyncQueueRemove(f.id);
                  this.db.gdriveSyncErrorRemove(f.id);
                  this.syncedCount += 1;
                  continue;
                }
              }

              const vault_entries_at_path = vaultLookup.getEntriesAtPath(manifest?.vaultPath || sub.vaultPath);
              if (shouldEnqueueDriveFile({
                manifest,
                driveModifiedTime: f.modifiedTime,
                vaultEntry: vault_entries_at_path[0] || null,
                vaultEntriesAtPath: vault_entries_at_path,
                driveSize: f.size,
              }) && this._hasEnabledSubscription(f.id, sub.vaultPath)) {
                this.db.gdriveSyncQueueAdd({
                  driveFileId: f.id,
                  fileName: f.name,
                  drivePath: sub.drivePath,
                  vaultPath: sub.vaultPath,
                  size: Number(f.size) || 0,
                  modifiedTime: f.modifiedTime,
                  md5Checksum: f.md5Checksum || null,
                });
                this.totalCount += 1;
                this.pendingCount = this.db.gdriveSyncQueueCount();
                reportScan();
              }
            }
          }
          continue;
        }

        if (sub.isFolder) {
          const visited_ids = new Set();
          this._folderIdCache.set(sub.driveId, new Set([sub.driveId]));
          await this.api.listFolderRecursive(sub.driveId, '', visited_ids, {
            onProgress: (info) => {
              if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
              this.scanInfo = { currentFolder: `${sub.drivePath}/${info.currentFolder}`, filesFound: info.filesFound };
              reportScan();
            },
            onFile: (f) => {
              if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
              if (!this._shouldSyncFile(f.name, f.drivePath)) return;
              seenDriveFileIds.add(f.id);
              const manifest = this.db.gdriveManifestGet(f.id);
              const target_path = `${sub.vaultPath}${f.drivePath}`;

              if (!manifest) {
                const match = vaultLookup.findMatch({
                  targetPath: target_path,
                  drivePath: f.drivePath,
                  fileName: f.name,
                  size: f.size,
                });
                if (match) {
                  this.db.gdriveManifestUpsert({
                    driveFileId: f.id,
                    drivePath: f.drivePath,
                    vaultPath: match.path,
                    md5: f.md5Checksum || null,
                    sha256: match.sha256,
                    size: Number(f.size),
                    driveModifiedTime: f.modifiedTime || new Date().toISOString(),
                  });
                  this.db.gdriveSyncQueueRemove(f.id);
                  this.db.gdriveSyncErrorRemove(f.id);
                  this.syncedCount += 1;
                  return;
                }
              }

              const vault_entries_at_path = vaultLookup.getEntriesAtPath(manifest?.vaultPath || target_path);
              if (!shouldEnqueueDriveFile({
                manifest,
                driveModifiedTime: f.modifiedTime,
                vaultEntry: vault_entries_at_path[0] || null,
                vaultEntriesAtPath: vault_entries_at_path,
                driveSize: f.size,
              })) return;
              if (!this._hasEnabledSubscription(f.id, target_path)) return;
              this.db.gdriveSyncQueueAdd({
                driveFileId: f.id,
                fileName: f.name,
                drivePath: f.drivePath,
                vaultPath: target_path,
                size: f.size,
                modifiedTime: f.modifiedTime,
                md5Checksum: f.md5Checksum,
              });
              this.totalCount += 1;
              this.pendingCount = this.db.gdriveSyncQueueCount();
              reportScan();
            },
          });
          if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
          this._folderIdCache.set(sub.driveId, new Set([sub.driveId, ...visited_ids]));
          scannedSubs.push(sub);
        } else {
          try {
            const file = await this.api.getFile(sub.driveId);
            if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
            if (file?.trashed) {
              await runChanges(onProgress => applyDriveChanges(
                this, [{ fileId: sub.driveId, file }], subs, controller.signal, { onProgress },
              ));
              if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
              this.scanPhase = 'comparing';
              this.scanInfo = { filesFound: this.scanInfo.filesFound };
              reportScan();
            }
            if (!file || file.trashed || file.mimeType?.startsWith('application/vnd.google-apps.')) {
              scannedSubs.push(sub);
              continue;
            }
            if (!this._shouldSyncFile(file.name, sub.drivePath)) {
              scannedSubs.push(sub);
              continue;
            }
            seenDriveFileIds.add(file.id);
            scannedSubs.push(sub);
            const manifest = this.db.gdriveManifestGet(sub.driveId);

            if (!manifest) {
              const match = vaultLookup.findMatch({
                targetPath: sub.vaultPath,
                drivePath: sub.drivePath,
                fileName: file.name,
                size: file.size,
              });
              if (match) {
                this.db.gdriveManifestUpsert({
                  driveFileId: file.id,
                  drivePath: sub.drivePath,
                  vaultPath: match.path,
                  md5: file.md5Checksum || null,
                  sha256: match.sha256,
                  size: Number(file.size),
                  driveModifiedTime: file.modifiedTime || new Date().toISOString(),
                });
                this.db.gdriveSyncQueueRemove(file.id);
                this.db.gdriveSyncErrorRemove(file.id);
                this.syncedCount += 1;
                continue;
              }
            }

            const vault_entries_at_path = vaultLookup.getEntriesAtPath(manifest?.vaultPath || sub.vaultPath);
            if (!shouldEnqueueDriveFile({
              manifest,
              driveModifiedTime: file.modifiedTime,
              vaultEntry: vault_entries_at_path[0] || null,
              vaultEntriesAtPath: vault_entries_at_path,
              driveSize: file.size,
            })) continue;
            if (!this._hasEnabledSubscription(file.id, sub.vaultPath)) continue;
            this.db.gdriveSyncQueueAdd({
              driveFileId: file.id,
              fileName: file.name,
              drivePath: sub.drivePath,
              vaultPath: sub.vaultPath,
              size: Number(file.size) || 0,
              modifiedTime: file.modifiedTime,
              md5Checksum: file.md5Checksum || null,
            });
            this.totalCount += 1;
            this.pendingCount = this.db.gdriveSyncQueueCount();
            reportScan();
          } catch (e) {
            if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
            if (isAuthError(e) || this.scanPhase === 'applying') throw e;
            console.warn(`[GDriveSyncService] Failed to get file ${sub.driveId}:`, e.message);
          }
        }
      }

      this.scanPhase = 'finalizing';
      this.scanInfo = { filesFound: this.scanInfo?.filesFound };
      reportScan();
      if (scannedSubs.length > 0 && typeof this.db?.gdriveSyncQueueGetAll === 'function') {
        const staleIds = findStaleQueuedDriveFileIds({
          queuedItems: this.db.gdriveSyncQueueGetAll(),
          scannedSubs,
          seenDriveFileIds,
        });
        if (staleIds.length > 0) {
          if (typeof this.db.gdriveSyncQueueRemoveBatch === 'function') {
            this.db.gdriveSyncQueueRemoveBatch(staleIds);
          } else if (typeof this.db.gdriveSyncQueueRemove === 'function') {
            for (const id of staleIds) this.db.gdriveSyncQueueRemove(id);
          }
          this.pendingCount = typeof this.db.gdriveSyncQueueCount === 'function' ? this.db.gdriveSyncQueueCount() : 0;
          reportScan();
        }
      }

      if (typeof this.reconcileExistingVaultFiles === 'function') {
        try {
          this.reconcileExistingVaultFiles({ emitChange: false });
        } catch (recErr) {
          console.warn('[GDriveSyncService] Auto-reconciliation post-scan error:', recErr);
        }
      }

      if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
      try {
        const token = typeof this.db?.gdriveStateGet === 'function' ? this.db.gdriveStateGet('changes_page_token') : null;
        if (!token && typeof this.api?.getChanges === 'function') {
          const { newStartPageToken } = await this.api.getChanges(null);
          if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
          if (typeof this.db?.gdriveStateSet === 'function') {
            this.db.gdriveStateSet('changes_page_token', newStartPageToken);
          }
        }
      } catch (tokenErr) {
        if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
        if (isAuthError(tokenErr)) throw tokenErr;
        console.warn('[GDriveSyncService] Failed to set changes token post-scan:', tokenErr.message);
      }

      if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
      this.lastSyncAt = new Date().toISOString();
      const remainingInQueue = typeof this.db?.gdriveSyncQueueCount === 'function'
        ? this.db.gdriveSyncQueueCount()
        : 0;
      this.pendingCount = remainingInQueue;
      const autoSyncAfterScan = typeof this.db?.gdriveStateGet === 'function'
        ? this.db.gdriveStateGet('auto_sync_after_scan', '1') !== '0'
        : true;

      this.scanPhase = null;
      this.scanInfo = null;
      if (remainingInQueue === 0) {
        this.status = 'idle';
      } else if (autoSyncAfterScan && !this.isPaused) {
        this.status = 'syncing';
        this._startQueueWorker();
      } else {
        this.status = 'idle';
      }
    } catch (e) {
      if (controller.signal.aborted || !this._isLifecycleCurrent(captured_generation)) return;
      if (e.name === 'AbortError' || e.message?.includes('aborted') || e.message?.includes('Indexing aborted')) {
        this.status = 'idle';
        this.lastError = null;
        this.scanPhase = null;
        this.scanInfo = null;
        this._syncInProgress = false;
        return;
      }
      const friendlyErr = isAuthError(e)
        ? FRIENDLY_AUTH_ERROR_MSG
        : String(e?.message || e);
      this.status = 'error';
      this.lastError = friendlyErr;
      this.scanPhase = null;
      this.scanInfo = null;
      this._syncInProgress = false;
      if (typeof this._stopActiveWorkersAndClaims === 'function') {
        this._stopActiveWorkersAndClaims();
      }
      console.error('[GDriveSyncService] scan error:', e);
      throw new Error(friendlyErr);
    } finally {
      clearTimeout(progressTimer);
      const stopping = this._activeAbortController === controller && this.scanPhase === 'stopping';
      if (this._activeAbortController === controller) this._activeAbortController = null;
      if ((this._lifecycleGeneration || 0) === captured_generation && (!controller.signal.aborted || stopping)) {
        if (stopping) this.status = 'idle';
        this.currentSyncFile = null;
        this.currentSyncProgress = 0;
        this.scanPhase = null;
        this.scanInfo = null;
        this._syncInProgress = false;
        this.onChange?.(true);
      }
    }
  },

  abortScan() {
    if (this._changeTask && this._activeAbortController && ['applying', 'stopping'].includes(this.scanPhase)) {
      this.scanPhase = 'stopping';
      this._activeAbortController.abort();
      this.onProgress?.({ scanPhase: this.scanPhase, scanInfo: this.scanInfo });
      // Do not release the lease while a Telegram edit can still commit.
      return this._changeTask.catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
    }
    if (this._scanPending) {
      this._scanPending();
      this._scanPending = null;
    }
    if (this._activeAbortController) {
      try {
        this._activeAbortController.abort();
      } catch {
        // ignore
      }
      this._activeAbortController = null;
      if (this.db?.gdriveStateGet?.('cache_status') === 'indexing') {
        this.db.gdriveStateSet('cache_status', 'stale');
      }
    }
    this.scanPhase = null;
    this.scanInfo = null;
    this._syncInProgress = false;
    this.status = 'idle';
    if (typeof this.onChange === 'function') this.onChange();
  },

  async _runPollSync() {
    if (this._disposed || this.vault?.versionOperation || this._pathMaintenance || this._scanPending || this._syncInProgress || this.isPaused) return;
    if (!this.auth.isConnected()) return;

    const captured_generation = this._lifecycleGeneration || 0;
    const controller = new AbortController();
    this._pollAbortController = controller;
    let queueStarted = false;
    this._syncInProgress = true;
    this.status = 'syncing';
    this.lastError = null;
    this.onChange?.(true);

    try {
      let pageToken = this.db.gdriveStateGet('changes_page_token');
      if (!pageToken) {
        const { newStartPageToken } = await this.api.getChanges(null);
        if (!this._isLifecycleCurrent(captured_generation)) return;
        this.db.gdriveStateSet('changes_page_token', newStartPageToken);
        return;
      }

      let changes;
      let newStartPageToken;
      try {
        const changesRes = await this.api.getChanges(pageToken);
        changes = changesRes.changes;
        newStartPageToken = changesRes.newStartPageToken;
      } catch (pollErr) {
        if (!this._isLifecycleCurrent(captured_generation)) return;
        if (isTokenExpiredError(pollErr)) {
          console.warn('[GDriveSyncService] Changes token expired (410), resetting token...');
          this.db.gdriveStateSet('changes_page_token', '');
          this.db.gdriveStateSet('cache_status', 'stale');
          if (typeof this.db?.gdriveCacheNodesUpsertBatch === 'function') {
            const subs = this.db.gdriveSubscriptionsAll().filter((s) => s.enabled);
            if (subs.length > 0 && (typeof this.api?.listAllFilesFlat === 'function' || typeof this.api?.listFolder === 'function')) {
              await fetchScopedIndex(this.api, this.db, subs, null, { signal: controller.signal });
            } else if (typeof this.api?.listAllFilesFlat === 'function') {
              await fetchFullIndex(this.api, this.db, null, { signal: controller.signal });
            }
          }
          return;
        }
        throw pollErr;
      }
      if (!this._isLifecycleCurrent(captured_generation)) return;

      if (typeof this.db?.gdriveCacheNodesUpsertBatch === 'function') {
        applyChangesToCache(changes, this.db);
      }

      const pollSanity = this._checkVaultIndexSanity();
      if (!pollSanity.ok) {
        console.warn(`[GDriveSyncService] Skipping poll enqueue due to vault index sanity check (${pollSanity.reason})`);
        return;
      }

      const subs = this.db.gdriveSubscriptionsAll().filter(s => s.enabled);
      await applyDriveChanges(this, changes, subs, controller.signal);
      if (!this._isLifecycleCurrent(captured_generation) || controller.signal.aborted) return;
      const filesToSync = [];
      const vaultLookup = buildVaultLookupIndex(this._vaultEntries());

      for (const change of changes) {
        if (change.removed || change.file?.trashed) {
          for (let pending_index = filesToSync.length - 1; pending_index >= 0; pending_index -= 1) {
            if (filesToSync[pending_index].driveFileId === change.fileId) {
              filesToSync.splice(pending_index, 1);
            }
          }
          continue;
        }
        if (!change.file) continue;
        if (change.file.mimeType === 'application/vnd.google-apps.folder') continue;
        if (change.file.mimeType?.startsWith('application/vnd.google-apps.')) continue;
        const cachedPath = this.db.gdriveCacheNodesGet?.(change.fileId)?.drivePath;
        if (!this._shouldSyncFile(change.file.name, cachedPath || change.file.drivePath)) continue;

        for (const sub of subs) {
          if (isMacOSMetadata(sub.drivePath?.replace(/\/$/, ''))) continue;
          const manifest = this.db.gdriveManifestGet(change.fileId);
          const is_manifest_match = Boolean(
            manifest && (
              sub.isFolder
                ? String(manifest.vaultPath).startsWith(sub.vaultPath)
                : sub.driveId === change.fileId
            ),
          );
          let discovery_hit = matchChangeToSubscription(change, sub, {
            manifest,
            folderIds: this._folderIdCache.get(sub.driveId),
          });

          if (sub.isFolder) {
            const parent_ids = change.file.parents || [];
            const is_direct_child = parent_ids.includes(sub.driveId);
            if (!is_manifest_match && !is_direct_child) {
              discovery_hit = await this._resolveUnderSubscription(change.file, sub);
              if (!this._isLifecycleCurrent(captured_generation)) return;
            }
          }

          if (!discovery_hit || !this._shouldSyncFile(change.file.name, discovery_hit.drivePath)) continue;

          if (!manifest) {
            const match = vaultLookup.findMatch({
              targetPath: discovery_hit.vaultPath,
              drivePath: discovery_hit.drivePath,
              fileName: change.file.name,
              size: change.file.size,
            });
            if (match) {
              this.db.gdriveManifestUpsert({
                driveFileId: change.fileId,
                drivePath: discovery_hit.drivePath,
                vaultPath: match.path,
                md5: change.file.md5Checksum || null,
                sha256: match.sha256,
                size: Number(change.file.size) || 0,
                driveModifiedTime: change.file.modifiedTime || new Date().toISOString(),
              });
              this.db.gdriveSyncQueueRemove(change.fileId);
              this.db.gdriveSyncErrorRemove(change.fileId);
              break;
            }
          }

          const normTarget = nfcPath(manifest?.vaultPath || discovery_hit.vaultPath);
          const vault_entries_at_path = vaultLookup.getEntriesAtPath(normTarget);
          if (!shouldEnqueueDriveFile({
            manifest,
            driveModifiedTime: change.file.modifiedTime,
            driveMd5: change.file.md5Checksum,
            vaultEntry: vault_entries_at_path[0] || null,
            vaultEntriesAtPath: vault_entries_at_path,
            driveSize: change.file.size,
          })) break;

          filesToSync.push({
            driveFileId: change.fileId,
            fileName: change.file.name,
            drivePath: discovery_hit.drivePath,
            vaultPath: discovery_hit.vaultPath,
            size: Number(change.file.size) || 0,
            modifiedTime: change.file.modifiedTime,
            md5Checksum: change.file.md5Checksum || null,
          });
          break;
        }
      }

      if (!this._isLifecycleCurrent(captured_generation)) return;
      this.pendingCount = this.db.gdriveSyncQueueCount();
      this.totalCount += filesToSync.length;
      if (typeof this.onChange === 'function') this.onChange();

      for (const f of filesToSync) {
        if (!this._hasEnabledSubscription(f.driveFileId, f.vaultPath)) continue;
        this.db.gdriveSyncQueueAdd({
          driveFileId: f.driveFileId,
          fileName: f.fileName,
          drivePath: f.drivePath,
          vaultPath: f.vaultPath,
          size: f.size,
          modifiedTime: f.modifiedTime,
          md5Checksum: f.md5Checksum,
        });
      }
      this.pendingCount = this.db.gdriveSyncQueueCount();
      if (typeof this.onChange === 'function') this.onChange();

      if (!this._isLifecycleCurrent(captured_generation)) return;
      this.db.gdriveStateSet('changes_page_token', newStartPageToken);
      this._downloadGate?.notifyChange();
      this.lastSyncAt = new Date().toISOString();
      const isAutoSync = typeof this.isAutoSyncEnabled === 'function'
        ? this.isAutoSyncEnabled()
        : (typeof this.db?.gdriveStateGet === 'function' ? this.db.gdriveStateGet('auto_sync_after_scan', '1') !== '0' : true);
      if (this.pendingCount === 0) {
        this.status = 'idle';
      } else if (isAutoSync && !this.isPaused) {
        queueStarted = true;
        this.status = 'syncing';
        this._startQueueWorker();
      } else {
        this.status = 'idle';
      }
    } catch (e) {
      if (!this._isLifecycleCurrent(captured_generation)) return;
      this.status = 'error';
      this.lastError = String(e.message || e);
      console.error('[GDriveSyncService] poll error:', e);
    } finally {
      if (this._pollAbortController === controller) this._pollAbortController = null;
      if ((this._lifecycleGeneration || 0) === captured_generation) {
        this._syncInProgress = false;
        if (!queueStarted && !this._activeWorkersMap?.size && this.status === 'syncing') {
          this.status = this.isPaused ? 'paused' : 'idle';
        }
        this.onChange?.(true);
      }
    }
  },

  _isLifecycleCurrent(captured_generation) {
    return (this._lifecycleGeneration || 0) === captured_generation && this.auth.isConnected();
  },

  _hasEnabledSubscription(driveFileId, vaultPath) {
    return this.db.gdriveSubscriptionsAll().some((subscription_item) => (
      subscription_item.enabled && (
        subscription_item.isFolder
          ? String(vaultPath).startsWith(subscription_item.vaultPath)
          : subscription_item.driveId === driveFileId || subscription_item.vaultPath === vaultPath
      )
    ));
  },

  async _resolveUnderSubscription(fileMeta, sub) {
    const cached_ids = this._folderIdCache.get(sub.driveId) || new Set([sub.driveId]);
    this._folderIdCache.set(sub.driveId, cached_ids);
    const initial_parents = fileMeta.parents || [];

    for (const initial_parent of initial_parents) {
      const relative_parts = [fileMeta.name];
      const walked_ids = [];
      let current_parent = initial_parent;

      for (let current_depth = 0; current_depth <= 20; current_depth += 1) {
        if (current_parent === sub.driveId) {
          for (const walked_id of walked_ids) cached_ids.add(walked_id);
          const drive_path = relative_parts.join('/');
          return {
            drivePath: drive_path,
            vaultPath: buildVaultPath(sub.vaultPath, drive_path),
          };
        }
        if (current_depth === 20 || !current_parent) break;

        let parent_meta;
        try {
          parent_meta = await this.api.getFile(current_parent);
        } catch {
          break;
        }
        if (!parent_meta || parent_meta.trashed || isMacOSMetadata(parent_meta.name)) break;

        walked_ids.push(current_parent);
        relative_parts.unshift(parent_meta.name);
        current_parent = parent_meta.parents?.[0];
      }
    }

    return null;
  },

  addSubscription({ driveId, drivePath, vaultPath, isFolder }) {
    this.db.gdriveSubscriptionAdd({ driveId, drivePath, vaultPath, isFolder });
    if (isFolder) this._folderIdCache.set(driveId, new Set([driveId]));
    if (typeof this.onChange === 'function') this.onChange();
  },

  removeSubscription(driveId) {
    this._lifecycleGeneration = (this._lifecycleGeneration || 0) + 1;
    this._syncInProgress = false;
    const sub = this.db.gdriveSubscriptionsAll().find(s => s.driveId === driveId);
    this._queueWorkerRunning = false;
    this._activeWorkers = 0;
    for (const active_controller of this._workerControllers.values()) {
      active_controller.abort();
    }
    this._workerControllers.clear();
    this._retryController?.abort();
    if (sub) {
      const is_folder = sub.isFolder || sub.vaultPath.endsWith('/');
      if (is_folder) {
        this.db.gdriveManifestRemoveByVaultPathPrefix(sub.vaultPath);
        this.db.gdriveSyncQueueRemoveByVaultPathPrefix(sub.vaultPath);
        this.db.gdriveSyncErrorsRemoveByVaultPathPrefix(sub.vaultPath);
      } else {
        this.db.gdriveManifestDelete(driveId);
        this.db.gdriveSyncQueueRemove(driveId);
        this.db.gdriveSyncErrorRemove(driveId);
      }
    }
    this.db.gdriveSubscriptionRemove(driveId);
    this._folderIdCache.delete(driveId);
    this.pendingCount = this.db.gdriveSyncQueueCount();
    if (this.auth.isConnected() && !this.isPaused) this._startQueueWorker();
    if (typeof this.onChange === 'function') this.onChange();
  },

  toggleSubscription(driveId, enabled) {
    this.db.gdriveSubscriptionSetEnabled(driveId, enabled);
    if (typeof this.onChange === 'function') this.onChange();
  },

  async listDriveFolder(folderId = 'root') {
    return this.api.listFolder(folderId);
  },
};

module.exports = { scannerMethods, findStaleQueuedDriveFileIds };
