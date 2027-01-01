const { shell, app } = require('electron');
const fs = require('fs');
const path = require('path');
const { isInTrash } = require('@televault/core');
const { planRepairs, applyRepairs } = require('../gdrive/pathRepair');
const { planVaultPathAlignment, applyVaultPathAlignment } = require('../gdrive/vaultPathAligner');
const { readVaultGDriveAuthSummary } = require('../gdrive/sharedGDriveStore');
const { resolveTargetVaultPath } = require('../gdrive/vaultPathResolver');
const { broadcastVaultChanged } = require('./vault/vaultShared');
const { createHash } = require('node:crypto');
const { safeBroadcast } = require('./vaultHandlers');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{
 *   getDb: () => any,
 *   getGDriveSyncService: () => import('../gdrive/gdriveSyncService').GDriveSyncService | null,
 *   getSharedVaults?: () => import('../vault/sharedVaultManager').SharedVaultManager | null,
 *   getPersonalVaultChatId?: () => number | null,
 *   isReady: () => boolean,
 *   getActiveAccountId?: () => string | null,
 *   listAccounts?: () => Array<{ id: string, name?: string }>,
 *   getAccountDir?: (id: string) => string,
 *   getAppVersion?: () => string,
 * }} ctx
 */
function registerGDriveHandlers(ipcMain, ctx) {
  let broadcastTimer = null;
  let lastBroadcastTime = 0;
  let gdriveCoverPrefetch = {
    controller: null,
    status: {
      running: false,
      total: 0,
      processed: 0,
      downloaded: 0,
      cached: 0,
      failed: 0,
      currentTitle: '',
      cancelled: false,
    },
  };

  function broadcastGDriveChanged(immediate = false) {
    const now = Date.now();
    const THROTTLE_MS = 200;

    if (immediate || now - lastBroadcastTime >= THROTTLE_MS) {
      if (broadcastTimer) {
        clearTimeout(broadcastTimer);
        broadcastTimer = null;
      }
      lastBroadcastTime = now;
      const svc = ctx.getGDriveSyncService();
      const snapshot = svc ? svc.getSnapshot() : null;
      safeBroadcast('gdrive:changed', snapshot);
    } else if (!broadcastTimer) {
      broadcastTimer = setTimeout(() => {
        broadcastTimer = null;
        broadcastGDriveChanged(true);
      }, THROTTLE_MS - (now - lastBroadcastTime));
    }
  }

  function broadcastGDriveProgress(payload) {
    safeBroadcast('gdrive:progress', payload);
  }

  ipcMain.handle('gdrive:getStatus', () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc && typeof ctx.getDb === 'function') {
      const db = ctx.getDb();
      if (db) {
        const refreshToken = db.gdriveTokenGet?.('refresh_token');
        const accessToken = db.gdriveTokenGet?.('access_token');
        const clientId = db.gdriveTokenGet?.('client_id');
        const clientSecret = db.gdriveTokenGet?.('client_secret');
        const email = db.gdriveTokenGet?.('email');
        const connected = Boolean(refreshToken || accessToken);
        return {
          ok: true,
          connected,
          email: email || '',
          clientId: clientId || '',
          clientSecret: clientSecret || '',
          status: connected ? 'idle' : 'disconnected',
          isPaused: false,
          pendingCount: 0,
          totalCount: 0,
          syncedCount: 0,
          syncQueue: db.gdriveSyncQueueGetAll?.() || [],
          recentSynced: db.gdriveManifestRecent?.() || [],
        };
      }
    }
    if (!svc) return { ok: false, connected: false };
    return { ok: true, ...svc.getSnapshot() };
  });

  ipcMain.handle('gdrive:connect', async (_evt, { clientId, clientSecret }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    try {
      const result = await svc.connect(clientId, clientSecret);
      if (result.ok) svc.startPolling().catch((err) => console.error('[gdrive startPolling failed]', err));
      broadcastGDriveChanged();
      return result;
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('gdrive:saveCredentials', (_evt, { clientId, clientSecret }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    const res = svc.saveCredentials(clientId, clientSecret);
    broadcastGDriveChanged();
    return res;
  });

  ipcMain.handle('gdrive:cancelConnect', () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    svc.cancelConnect();
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:disconnect', async (_evt, opts) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'GDrive service not initialized' };
    await svc.waitForSyncTarget?.();
    if (svc !== ctx.getGDriveSyncService()) return { ok: false, error: 'Google Drive session changed' };
    if (svc.scanPhase || svc._scanPending) return { ok: false, busy: true };
    const safeOpts = (opts && typeof opts === 'object') ? opts : {};
    svc.disconnect(safeOpts);
    broadcastGDriveChanged(true);
    return { ok: true };
  });

  ipcMain.handle('gdrive:listFolder', async (_evt, { folderId }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, files: [] };
    try {
      const files = await svc.listDriveFolder(folderId || 'root');
      return { ok: true, files };
    } catch (e) {
      return { ok: false, error: String(e.message || e), files: [] };
    }
  });

  ipcMain.handle('gdrive:addSubscription', async (_evt, sub) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    svc.addSubscription(sub);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:removeSubscription', async (_evt, { driveId }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    if (svc.scanPhase || svc._scanPending) return { ok: false, busy: true };
    svc.removeSubscription(driveId);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:toggleSubscription', async (_evt, { driveId, enabled }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    if (svc.scanPhase || svc._scanPending) return { ok: false, busy: true };
    svc.toggleSubscription(driveId, enabled);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:getSubscriptions', () => {
    const db = ctx.getDb();
    if (!db) return { ok: false, subscriptions: [] };
    return { ok: true, subscriptions: db.gdriveSubscriptionsAll() };
  });

  let activeVaultRescanAbortController = null;

  function finishMaintenance(svc) {
    svc._pathMaintenance = null;
    if (svc._pollAfterMaintenance && !svc._disposed) {
      svc._pollAfterMaintenance = false;
      void svc.startPolling().catch(() => console.error('[gdrive] polling restart failed'));
    }
  }

  function maintenanceBlocker(svc) {
    if (svc.vault?.versionOperation || activeVaultRescanAbortController || svc.vaultRescanBusy) return 'sync_in_progress';
    if (svc._pathMaintenance) return svc._pathMaintenance;
    if (svc._scanPending || svc._syncInProgress || svc.status === 'syncing' || svc._activeWorkersMap?.size) {
      return 'sync_in_progress';
    }
    return null;
  }
  ipcMain.handle('gdrive:alignVaultPaths', async (_evt, token) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { skipped: true, reason: 'service_unavailable' };
    if (!svc.vault) return { skipped: true, reason: 'vault_not_ready' };
    const reason = maintenanceBlocker(svc);
    if (reason) return { busy: true, reason };
    const plan = planVaultPathAlignment(svc);
    const digest = createHash('sha256')
      .update(JSON.stringify([
        ctx.getActiveAccountId?.(),
        svc.vault.chatId,
        plan.items,
      ]))
      .digest('hex');
    if (!token) {
      return {
        ok: true,
        token: digest,
        count: plan.items.length,
        skippedDuplicates: plan.skippedDuplicates,
      };
    }
    if (token !== digest) return { ok: false, stale: true };
    svc._pathMaintenance = 'aligning';
    try {
      const result = await applyVaultPathAlignment(svc, plan, (progress) => {
        safeBroadcast('gdrive:alignProgress', progress);
      });
      if (result.completed > 0 || result.failed > 0) {
        broadcastVaultChanged();
        broadcastGDriveChanged(true);
      }
      return {
        ok: !result.error,
        ...result,
        skippedDuplicates: plan.skippedDuplicates,
      };
    } finally {
      finishMaintenance(svc);
    }
  });
  ipcMain.handle('gdrive:repairPaths', async (_evt, token) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { skipped: true, reason: 'service_unavailable' };
    if (!svc.vault) return { skipped: true, reason: 'vault_not_ready' };
    const reason = maintenanceBlocker(svc);
    if (reason) return { busy: true, reason };
    const plan = planRepairs(svc);
    const digest = createHash('sha256')
      .update(JSON.stringify([ctx.getActiveAccountId?.(), svc.vault.chatId, plan.items]))
      .digest('hex');
    if (!token) return { token: digest, count: plan.items.length, total: plan.total };
    if (token !== digest) return { stale: true };
    svc._pathMaintenance = 'repairing';
    try {
      const result = await applyRepairs(svc, plan);
      if (result.completed) {
        broadcastVaultChanged();
        broadcastGDriveChanged();
      }
      return result;
    } finally {
      finishMaintenance(svc);
    }
  });

  ipcMain.handle('gdrive:scanNow', async (_evt, opts = {}) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    if (svc.vault?.versionOperation || activeVaultRescanAbortController || svc._pathMaintenance || svc._scanPending || svc._syncInProgress) {
      return { ok: false, error: 'Đang trong quá trình quét hoặc đồng bộ Google Drive.' };
    }

    // Launch scan asynchronously in background so IPC does not block the UI
    svc.scanNow({ forceIndex: true, ...opts }).catch((e) => {
      console.error('[GDriveSyncService] background scan error:', e);
    });

    return { ok: true, started: true };
  });

  ipcMain.handle('gdrive:abortScan', async () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    if (typeof svc.abortScan === 'function') {
      await svc.abortScan();
    }
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:retryFile', async (_evt, { driveFileId }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    try {
      const res = typeof svc.retryErrors === 'function'
        ? svc.retryErrors([driveFileId])
        : await svc.retryFile(driveFileId);
      broadcastGDriveChanged();
      return res;
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('gdrive:retryErrors', async (_evt, { driveFileIds } = {}) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    try {
      const res = typeof svc.retryErrors === 'function'
        ? svc.retryErrors(driveFileIds)
        : { ok: false, error: 'retryErrors not supported' };
      broadcastGDriveChanged();
      return res;
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('gdrive:retryAllErrors', async () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    try {
      const res = typeof svc.retryAllErrors === 'function'
        ? svc.retryAllErrors()
        : { ok: false, error: 'retryAllErrors not supported' };
      broadcastGDriveChanged();
      return res;
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('gdrive:removeQueueItem', async (_evt, { driveFileId }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    svc.removeQueueItem(driveFileId);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:removeQueueBatch', async (_evt, { driveFileIds }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    const ids = Array.isArray(driveFileIds) ? [...new Set(driveFileIds.filter(Boolean))] : [];
    if (ids.length === 0) return { ok: true, removedCount: 0 };
    if (typeof svc.removeQueueBatch === 'function') {
      svc.removeQueueBatch(ids);
    } else {
      for (const id of ids) {
        svc.removeQueueItem(id);
      }
    }
    broadcastGDriveChanged();
    return { ok: true, removedCount: ids.length };
  });

  ipcMain.handle('gdrive:clearQueue', async () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    if (typeof svc.clearQueue === 'function') {
      svc.clearQueue();
    } else {
      const db = ctx.getDb();
      db?.gdriveSyncQueueClear?.();
    }
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:reorderQueue', async (_evt, { orderedIds } = {}) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    if (typeof svc.reorderQueue === 'function') {
      svc.reorderQueue(orderedIds);
    } else {
      ctx.getDb()?.gdriveSyncQueueReorder?.(orderedIds);
    }
    broadcastGDriveChanged(true);
    return { ok: true };
  });

  ipcMain.handle('gdrive:sortQueue', async (_evt, { field, direction } = {}) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    if (typeof svc.sortQueue === 'function') {
      svc.sortQueue({ field, direction });
    } else {
      ctx.getDb()?.gdriveSyncQueueSort?.({ field, direction });
    }
    broadcastGDriveChanged(true);
    return { ok: true };
  });

  ipcMain.handle('gdrive:skipItem', async (_evt, { driveFileId }) => {
    const db = ctx.getDb();
    if (!db || !driveFileId) return { ok: false };
    db.gdriveSyncQueueRemove?.(driveFileId);
    broadcastGDriveChanged(true);
    return { ok: true };
  });

  ipcMain.handle('gdrive:checkConnection', async () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    const res = await svc.checkConnection();
    broadcastGDriveChanged();
    return res;
  });

  ipcMain.handle('gdrive:startSync', async () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    if (svc.vault?.versionOperation || activeVaultRescanAbortController || svc._pathMaintenance || svc._scanPending) return { ok: false, busy: true };
    const res = svc.startSync();
    broadcastGDriveChanged();
    return res;
  });

  ipcMain.handle('gdrive:setAutoSyncAfterScan', async (_evt, { enabled }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    const res = svc.setAutoSyncAfterScan(enabled);
    broadcastGDriveChanged();
    return res;
  });

  ipcMain.handle('gdrive:setPaused', async (_evt, { paused }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    svc.setPaused(paused);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:setPollInterval', async (_evt, { intervalMs }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    svc.setPollInterval(intervalMs);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:setFilters', async (_evt, { ignored, allowed }) => {
    const svc = ctx.getGDriveSyncService();
    await svc?.waitForSyncTarget?.();
    const db = svc?.db || ctx.getDb();
    if (!db) return { ok: false };
    db.gdriveStateSet('ignored_extensions', ignored || '');
    db.gdriveStateSet('allowed_extensions', allowed || '');
    if (svc && typeof svc.purgeIgnoredQueueItems === 'function') {
      svc.purgeIgnoredQueueItems();
    }
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:setTempDir', async (_evt, { tempDir }) => {
    const db = ctx.getDb();
    if (!db) return { ok: false };
    db.gdriveStateSet('temp_download_dir', tempDir || '');
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:openDownloadFolder', async (_evt, { driveFileId, fileName } = {}) => {
    const db = ctx.getDb();
    const customTempDir = db?.gdriveStateGet?.('temp_download_dir', '') || '';
    const defaultTempRoot = app?.getPath ? app.getPath('temp') : (require('os').tmpdir?.() || '/tmp');
    const osTempDir = path.join(defaultTempRoot, 'gdrive-sync');

    // 1. If file name and ID provided, check if the file currently exists on disk
    if (driveFileId && fileName) {
      const safeName = String(fileName).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
      const targetFileName = `${driveFileId}_${safeName}`;

      // Check custom temp dir first if configured
      if (customTempDir) {
        try {
          const candidatePath = path.join(customTempDir, targetFileName);
          if (fs.existsSync(candidatePath)) {
            shell.showItemInFolder(candidatePath);
            return { ok: true, path: candidatePath, target: 'file' };
          }
        } catch {
          // ignore EACCES or other filesystem errors
        }
      }

      // Check default OS temp dir
      try {
        const osCandidatePath = path.join(osTempDir, targetFileName);
        if (fs.existsSync(osCandidatePath)) {
          shell.showItemInFolder(osCandidatePath);
          return { ok: true, path: osCandidatePath, target: 'file' };
        }
      } catch {
        // ignore
      }
    }

    // 2. If file not found or not provided, open the active download folder
    let targetFolder = null;
    if (customTempDir) {
      try {
        if (!fs.existsSync(customTempDir)) fs.mkdirSync(customTempDir, { recursive: true });
        targetFolder = customTempDir;
      } catch (err) {
        console.warn(`[gdrive:openDownloadFolder] Custom temp dir "${customTempDir}" inaccessible (${err.code || err.message}), falling back to OS temp dir`);
        targetFolder = null;
      }
    }

    if (!targetFolder) {
      try {
        if (!fs.existsSync(osTempDir)) fs.mkdirSync(osTempDir, { recursive: true });
        targetFolder = osTempDir;
      } catch {
        targetFolder = defaultTempRoot;
      }
    }

    if (targetFolder) {
      await shell.openPath(targetFolder);
      return { ok: true, path: targetFolder, target: 'folder' };
    }
    return { ok: false, error: 'Could not resolve download folder' };
  });

  ipcMain.handle('gdrive:setConflictPolicy', async (_evt, { policy }) => {
    const db = ctx.getDb();
    if (!db) return { ok: false };
    const allowed_policies = new Set(['skip', 'overwrite', 'keep_both']);
    if (!allowed_policies.has(policy)) {
      return { ok: false, error: 'Invalid conflict policy' };
    }
    db.gdriveStateSet('conflict_policy', policy);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:setPropagateDeletes', async (_evt, { enabled }) => {
    const current_db = ctx.getDb();
    if (!current_db) return { ok: false };
    current_db.gdriveStateSet('propagate_deletes', enabled ? '1' : '0');
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:clearErrors', () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    svc.db.gdriveSyncErrorsClear();
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:clearHistory', () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    svc.db.gdriveManifestClear();
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:removeErrorItem', (_evt, { driveFileId }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    svc.db.gdriveSyncErrorRemove(driveFileId);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:removeErrorsBatch', (_evt, { driveFileIds }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    const ids = Array.isArray(driveFileIds) ? [...new Set(driveFileIds.filter(Boolean))] : [];
    if (ids.length === 0) return { ok: true, removedCount: 0 };
    if (typeof svc.db.gdriveSyncErrorsRemoveBatch === 'function') {
      svc.db.gdriveSyncErrorsRemoveBatch(ids);
    } else {
      for (const id of ids) {
        svc.db.gdriveSyncErrorRemove(id);
      }
    }
    broadcastGDriveChanged();
    return { ok: true, removedCount: ids.length };
  });

  ipcMain.handle('gdrive:removeHistoryItem', (_evt, { driveFileId }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false };
    svc.db.gdriveManifestDelete(driveFileId);
    broadcastGDriveChanged();
    return { ok: true };
  });

  ipcMain.handle('gdrive:removeHistoryBatch', (_evt, { driveFileIds }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    const ids = Array.isArray(driveFileIds) ? [...new Set(driveFileIds.filter(Boolean))] : [];
    if (ids.length === 0) return { ok: true, removedCount: 0 };
    if (typeof svc.db.gdriveManifestDeleteBatch === 'function') {
      svc.db.gdriveManifestDeleteBatch(ids);
    } else {
      for (const id of ids) {
        svc.db.gdriveManifestDelete(id);
      }
    }
    broadcastGDriveChanged();
    return { ok: true, removedCount: ids.length };
  });

  async function awaitWithTimeout(promise, timeoutMs, label) {
    if (!promise || typeof promise.then !== 'function') return undefined;
    let timer;
    try {
      return await Promise.race([
        promise,
        new Promise((resolve) => {
          timer = setTimeout(() => {
            console.warn(`[gdrive:getSyncTargets] ${label} timed out after ${timeoutMs}ms`);
            resolve(undefined);
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  ipcMain.handle('gdrive:getSyncTargets', async () => {
    const syncTargetTimeoutMs = Number(ctx.syncTargetTimeoutMs) > 0 ? Number(ctx.syncTargetTimeoutMs) : 5000;
    const personalChatId = ctx.getPersonalVaultChatId?.() ?? null;
    const svc = ctx.getGDriveSyncService();
    await awaitWithTimeout(svc?.waitForSyncTarget?.(), syncTargetTimeoutMs, 'waitForSyncTarget');
    const rootUserDataPath = ctx.getRootUserDataPath?.() || svc?.rootUserDataPath || null;
    const selectedChatId = svc ? svc.getSyncTargetChatId() : '';

    const resolveTargetAuth = ({ chatId, effectiveChatId, canWrite }) => {
      if (canWrite === false) {
        return { gdriveConnected: false, gdriveEmail: '' };
      }
      if (svc) {
        if (effectiveChatId && svc._sharedDbChatId && String(svc._sharedDbChatId) === String(effectiveChatId)) {
          return {
            gdriveConnected: Boolean(svc.auth?.isConnected?.()),
            gdriveEmail: svc.auth?.email || '',
          };
        }
        if (!svc._sharedDbChatId && String(chatId || '') === String(selectedChatId || '')) {
          return {
            gdriveConnected: Boolean(svc.auth?.isConnected?.()),
            gdriveEmail: svc.auth?.email || '',
          };
        }
      }
      if (rootUserDataPath && effectiveChatId) {
        const summary = readVaultGDriveAuthSummary(rootUserDataPath, effectiveChatId);
        return {
          gdriveConnected: Boolean(summary.connected),
          gdriveEmail: summary.email || '',
        };
      }
      return { gdriveConnected: false, gdriveEmail: '' };
    };

    const personalEffectiveChatId = personalChatId != null && personalChatId !== '' ? String(personalChatId) : '';
    const personalAuth = resolveTargetAuth({
      chatId: '',
      effectiveChatId: personalEffectiveChatId,
      canWrite: true,
    });
    const targets = [{
      chatId: '',
      label: 'personal',
      titleKey: 'gdriveSyncTargetPersonal',
      isPersonal: true,
      personalChatId,
      canWrite: true,
      ...personalAuth,
    }];
    const mgr = ctx.getSharedVaults?.();
    if (mgr) {
      if (mgr.getDiscoveredVaults().length === 0 && typeof mgr.discover === 'function') {
        try {
          await awaitWithTimeout(mgr.discover(), syncTargetTimeoutMs, 'sharedVaults.discover');
        } catch (e) {
          console.warn('[gdrive:getSyncTargets] discover error:', e?.message || e);
        }
      }
      for (const vault_item of mgr.getDiscoveredVaults()) {
        // Never offer the personal vault as a "shared" duplicate.
        if (personalChatId != null && Number(vault_item.chatId) === Number(personalChatId)) continue;
        const canWrite = vault_item.canWrite !== false;
        const sharedChatIdStr = String(vault_item.chatId);
        const sharedAuth = resolveTargetAuth({
          chatId: sharedChatIdStr,
          effectiveChatId: sharedChatIdStr,
          canWrite,
        });
        targets.push({
          chatId: sharedChatIdStr,
          label: vault_item.title || sharedChatIdStr,
          titleKey: null,
          isPersonal: false,
          personalChatId: null,
          canWrite,
          ...sharedAuth,
        });
      }
    }
    return {
      ok: true,
      targets,
      selectedChatId,
    };
  });

  ipcMain.handle('gdrive:setSyncTarget', async (_evt, { chatId }) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    if (svc.scanPhase || svc._scanPending) return { ok: false, busy: true };
    try {
      const switchRes = await svc.setSyncTargetChatId(chatId == null || chatId === '' ? null : chatId);
      broadcastGDriveChanged(true);
      return {
        ok: true,
        syncTargetChatId: svc.getSyncTargetChatId(),
        connected: switchRes?.connected ?? Boolean(svc.auth?.isConnected?.()),
        reusedAuthEmail: switchRes?.reusedAuthEmail ?? null,
      };
    } catch (e) {
      broadcastGDriveChanged(true);
      return { ok: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('gdrive:reuseSession', async (_evt, { sourceChatId } = {}) => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    try {
      const res = await svc.reuseAuthSessionFromVault(sourceChatId);
      if (res?.ok) {
        svc.startPolling?.().catch((err) => console.error('[gdrive startPolling failed]', err));
      }
      broadcastGDriveChanged(true);
      return res;
    } catch (e) {
      broadcastGDriveChanged(true);
      return { ok: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('gdrive:clearLastError', async () => {
    const svc = ctx.getGDriveSyncService();
    if (svc && typeof svc.clearLastError === 'function') {
      svc.clearLastError();
    }
    return { ok: true };
  });

  ipcMain.handle('gdrive:rescanSyncTargetVault', async () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'Service not available' };
    if (svc.vault?.versionOperation || activeVaultRescanAbortController || svc._pathMaintenance || svc._scanPending || svc.vaultRescanBusy) {
      return { ok: false, busy: true };
    }
    const abortController = new AbortController();
    activeVaultRescanAbortController = abortController;
    const signal = abortController.signal;
    let resume = false;
    try {
      await svc.waitForSyncTarget?.();
      if (signal.aborted || svc._disposed) return { ok: false, aborted: true };
      if (!svc.isPaused) {
        svc.setPaused(true);
        resume = true;
      }
      const target = svc.getSyncTargetChatId();
      const personalChatId = ctx.getPersonalVaultChatId?.() ?? null;
      const isPersonalTarget = !target || (personalChatId != null && String(target) === String(personalChatId));
      const mgr = ctx.getSharedVaults?.();
      // Shared target: use manager forceRescan so session scanned-flag resets too.
      if (!isPersonalTarget && mgr && typeof mgr.forceRescanVault === 'function') {
        await svc.setSyncTargetChatId(target);
        svc.vaultRescanBusy = true;
        svc.vaultRescanInfo = { messagesScanned: 0 };
        broadcastGDriveChanged();
        try {
          const scanned = await mgr.forceRescanVault(Number(target), (n) => {
            svc.vaultRescanInfo = { messagesScanned: n };
            safeBroadcast('vault:scanProgress', { chatId: Number(target), scanned: n });
            broadcastGDriveChanged();
          }, { signal });
          await svc.setSyncTargetChatId(target);
          if (typeof svc.reconcileExistingVaultFiles === 'function') {
            try {
              svc.reconcileExistingVaultFiles();
            } catch (recErr) {
              console.warn('[GDriveSyncService] Reconcile after shared vault rescan error:', recErr);
            }
          }
          if (typeof svc._requeueOrphanManifests === 'function') {
            try {
              const requeued = svc._requeueOrphanManifests({ allowMassRequeue: true });
              if (requeued > 0 && typeof svc.db?.gdriveSyncQueueCount === 'function') {
                svc.pendingCount = svc.db.gdriveSyncQueueCount();
              }
            } catch (orphanErr) {
              console.warn('[GDriveSyncService] Orphan cleanup after shared vault rescan error:', orphanErr);
            }
          }
          const fileCount = (svc._vaultEntries() || []).filter(
            (entry) => !isInTrash(entry.path) && !String(entry.path).endsWith('/'),
          ).length;
          return { ok: true, scanned, fileCount, chatId: Number(target) };
        } catch (err) {
          if (err.name === 'AbortError' || signal.aborted) {
            return { ok: false, aborted: true };
          }
          throw err;
        } finally {
          svc.vaultRescanBusy = false;
          svc.vaultRescanInfo = null;
          broadcastGDriveChanged();
        }
      }
      const targetChatId = svc.vault?.chatId ? Number(svc.vault.chatId) : null;
      const result = await svc.rescanSyncTargetVault((n) => {
        if (targetChatId != null) {
          safeBroadcast('vault:scanProgress', { chatId: targetChatId, scanned: n });
        }
      }, { signal });
      broadcastGDriveChanged();
      return result;
    } catch (e) {
      broadcastGDriveChanged();
      if (e.name === 'AbortError' || signal.aborted) {
        return { ok: false, aborted: true };
      }
      return { ok: false, error: String(e.message || e) };
    } finally {
      if (activeVaultRescanAbortController === abortController) {
        activeVaultRescanAbortController = null;
      }
      if (resume && !svc._disposed) svc.setPaused(false);
    }
  });

  ipcMain.handle('gdrive:cancelRescanVault', () => {
    if (activeVaultRescanAbortController) {
      activeVaultRescanAbortController.abort();
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('gdrive:queryCacheFiles', async (_evt, opts = {}) => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available', items: [], total: 0 };
    try {
      const res = db.gdriveCacheQueryFiles(opts);
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: err.message || String(err), items: [], total: 0 };
    }
  });

  ipcMain.handle('gdrive:getCacheSummary', async () => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available' };
    try {
      const summary = db.gdriveCacheSummaryStats();
      return { ok: true, summary };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('gdrive:queryFolderTree', async (_evt, opts = {}) => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available', folders: [] };
    try {
      const folders = db.gdriveCacheFolderTree(opts.parentId || null, opts);
      return { ok: true, folders };
    } catch (err) {
      return { ok: false, error: err.message || String(err), folders: [] };
    }
  });

  ipcMain.handle('gdrive:searchFolders', async (_evt, opts = {}) => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available', folders: [] };
    try {
      const folders = db.gdriveCacheSearchFolders(opts.search || '', opts.limit || 100, opts);
      return { ok: true, folders };
    } catch (err) {
      return { ok: false, error: err.message || String(err), folders: [] };
    }
  });

  ipcMain.handle('gdrive:getFolderAncestors', async (_evt, opts = {}) => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available', ancestors: [] };
    try {
      const ancestors = db.gdriveCacheFolderAncestors(opts.folderId || null);
      return { ok: true, ancestors };
    } catch (err) {
      return { ok: false, error: err.message || String(err), ancestors: [] };
    }
  });

  ipcMain.handle('gdrive:queryFolderChildren', async (_evt, opts = {}) => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available', items: [], total: 0 };
    try {
      const res = db.gdriveCacheFolderChildren(opts);
      const coverSvc = ctx.getCoverCacheService?.();
      if (coverSvc && Array.isArray(res.items)) {
        for (const item of res.items) {
          const targetDriveId = item.isFolder ? item.coverDriveFileId : item.id;
          if (!item.isFolder) item.coverRevision = item.md5Checksum || item.modifiedTime || null;
          item.coverLocalPath = targetDriveId ? coverSvc.getCachedGDriveCoverPath(targetDriveId, item.coverRevision) : null;
        }
      }
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: err.message || String(err), items: [], total: 0 };
    }
  });

  ipcMain.handle('gdrive:getCoverThumbnail', async (_evt, { driveFileId, expectedRevision } = {}) => {
    const coverSvc = ctx.getCoverCacheService?.();
    if (!coverSvc) return { ok: false, error: 'cover_service_unavailable' };
    const svc = ctx.getGDriveSyncService?.();
    const db = svc?.db || ctx.getDb();
    return coverSvc.getGDriveCover({
      driveFileId,
      expectedRevision,
      db,
      api: svc?.api || null,
      vaultDb: svc?.vault?.db || ctx.getDb(),
    });
  });

  ipcMain.handle('gdrive:getCoverPrefetchStatus', () => ({
    ok: true,
    ...gdriveCoverPrefetch.status,
  }));

  ipcMain.handle('gdrive:cancelCoverPrefetch', () => {
    if (gdriveCoverPrefetch.controller) {
      gdriveCoverPrefetch.controller.abort();
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  });

  ipcMain.handle('gdrive:prefetchCovers', async (_evt, { parentId = null } = {}) => {
    const coverSvc = ctx.getCoverCacheService?.();
    if (!coverSvc) return { ok: false, error: 'cover_service_unavailable' };
    if (gdriveCoverPrefetch.controller) {
      return { ok: false, error: 'already_running', ...gdriveCoverPrefetch.status };
    }
    const svc = ctx.getGDriveSyncService?.();
    const db = svc?.db || ctx.getDb();
    if (!db || typeof db.gdriveCacheAllCoverTargets !== 'function') {
      return { ok: false, error: 'Database not available' };
    }

    const targets = db.gdriveCacheAllCoverTargets(parentId || null);
    const controller = new AbortController();
    gdriveCoverPrefetch.controller = controller;
    gdriveCoverPrefetch.status = {
      running: true,
      total: targets.length,
      processed: 0,
      downloaded: 0,
      cached: 0,
      failed: 0,
      currentTitle: '',
      cancelled: false,
    };

    try {
      const summary = await coverSvc.prefetchCovers({
        items: targets,
        concurrency: 4,
        signal: controller.signal,
        isCached: (item) => Boolean(coverSvc.getCachedGDriveCoverPath(item.driveFileId, item.coverRevision)),
        fetchItem: (item) =>
          coverSvc.getGDriveCover({
            driveFileId: item.driveFileId,
            expectedRevision: item.coverRevision,
            db,
            api: svc?.api || null,
            vaultDb: svc?.vault?.db || ctx.getDb(),
          }),
        onProgress: (snap) => {
          gdriveCoverPrefetch.status = { ...snap };
          safeBroadcast('gdrive:coverPrefetchProgress', gdriveCoverPrefetch.status);
        },
      });
      if (summary.downloaded > 0) {
        broadcastGDriveChanged(true);
      }
      return { ok: true, ...summary };
    } finally {
      if (gdriveCoverPrefetch.controller === controller) {
        gdriveCoverPrefetch.controller = null;
      }
    }
  });

  ipcMain.handle('gdrive:syncFolder', async (_evt, opts = {}) => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available' };
    const { folderId, includeSubfolders = false } = opts;
    if (!folderId) return { ok: false, error: 'folderId is required' };

    try {
      const svc = ctx.getGDriveSyncService();
      const { files } = db.gdriveCacheSyncFolderFiles(folderId, includeSubfolders);

      // Filter by sync service's file extension rules
      const eligible = files.filter((f) => {
        if (svc && typeof svc._shouldSyncFile === 'function' && !svc._shouldSyncFile(f.name, f.drivePath)) return false;
        return true;
      });

      const subs = db.gdriveSubscriptionsAll().filter((s) => s.enabled);
      const queueBatch = eligible.map((node) => {
        const { targetVaultPath, relativePath } = resolveTargetVaultPath(node, subs, db);
        return {
          driveFileId: node.id,
          fileName: node.name,
          drivePath: relativePath || node.name,
          vaultPath: targetVaultPath,
          size: node.size,
          modifiedTime: node.modifiedTime,
          md5Checksum: node.md5Checksum,
        };
      });

      let enqueuedCount = 0;
      if (queueBatch.length > 0) {
        if (typeof db.gdriveSyncQueueAddBatch === 'function') {
          enqueuedCount = db.gdriveSyncQueueAddBatch(queueBatch);
        } else {
          for (const item of queueBatch) {
            db.gdriveSyncErrorRemove(item.driveFileId);
            db.gdriveSyncQueueAdd(item);
            enqueuedCount += 1;
          }
        }
      }

      broadcastGDriveChanged();
      return { ok: true, enqueuedCount };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('gdrive:requeueCacheFile', async (_evt, { driveFileId } = {}) => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available' };
    if (!driveFileId) return { ok: false, error: 'driveFileId is required' };

    try {
      const node = db.gdriveCacheNodesGet(driveFileId);
      if (!node) return { ok: false, error: 'Node not found in cache' };
      if (node.isFolder) return { ok: false, error: 'Cannot enqueue a folder' };

      const svc = ctx.getGDriveSyncService();
      if (svc && typeof svc._shouldSyncFile === 'function' && !svc._shouldSyncFile(node.name, node.drivePath)) {
        return { ok: false, error: `Định dạng tệp "${node.name}" nằm trong danh sách bỏ qua (Ignored formats)` };
      }

      const subs = db.gdriveSubscriptionsAll().filter((s) => s.enabled);
      const { targetVaultPath, relativePath } = resolveTargetVaultPath(node, subs, db);

      db.gdriveSyncErrorRemove(driveFileId);
      db.gdriveSyncQueueAdd({
        driveFileId: node.id,
        fileName: node.name,
        drivePath: relativePath || node.name,
        vaultPath: targetVaultPath,
        size: node.size,
        modifiedTime: node.modifiedTime,
        md5Checksum: node.md5Checksum,
      });

      broadcastGDriveChanged();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('gdrive:requeueAllPending', async (_evt, opts = {}) => {
    const svc = ctx.getGDriveSyncService();
    if (svc?.vault?.versionOperation || svc?._pathMaintenance || activeVaultRescanAbortController) return { ok: false, busy: true };
    await svc?.waitForSyncTarget?.();
    if (svc?.vault?.versionOperation || svc?._pathMaintenance || activeVaultRescanAbortController) return { ok: false, busy: true };
    const db = svc?.db || ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available' };

    try {
      if (svc && typeof svc.reconcileExistingVaultFiles === 'function') {
        try {
          svc.reconcileExistingVaultFiles();
        } catch (recErr) {
          console.warn('[GDrive] Pre-requeue reconcile error:', recErr);
        }
      }

      const queryOpts = {
        limit: opts.limit || 100000,
        offset: 0,
        isFolder: 0,
        search: opts.search || '',
      };
      const pendingFiles = db.gdriveCacheQueryFiles(queryOpts);
      const eligible = pendingFiles.items.filter((item) => {
        if (item.status !== 'pending' && item.status !== 'error') return false;
        if (svc && typeof svc._shouldSyncFile === 'function' && !svc._shouldSyncFile(item.name, item.drivePath)) return false;
        return true;
      });
      const subs = db.gdriveSubscriptionsAll().filter((s) => s.enabled);

      const queueBatch = eligible.map((node) => {
        const { targetVaultPath, relativePath } = resolveTargetVaultPath(node, subs, db);
        return {
          driveFileId: node.id,
          fileName: node.name,
          drivePath: relativePath || node.name,
          vaultPath: targetVaultPath,
          size: node.size,
          modifiedTime: node.modifiedTime,
          md5Checksum: node.md5Checksum,
        };
      });

      let enqueuedCount = 0;
      if (queueBatch.length > 0) {
        if (typeof db.gdriveSyncQueueAddBatch === 'function') {
          enqueuedCount = db.gdriveSyncQueueAddBatch(queueBatch);
        } else {
          for (const item of queueBatch) {
            db.gdriveSyncErrorRemove(item.driveFileId);
            db.gdriveSyncQueueAdd(item);
            enqueuedCount += 1;
          }
        }
      }

      broadcastGDriveChanged();
      return { ok: true, enqueuedCount };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('gdrive:exportCacheCsv', async (_evt, opts = {}) => {
    const db = ctx.getDb();
    if (!db) return { ok: false, error: 'Database not available' };
    try {
      const { items } = db.gdriveCacheQueryFiles({ limit: 100000, offset: 0, ...opts });
      const headers = ['ID', 'Tên', 'Đường dẫn Drive', 'Kích thước (Bytes)', 'Loại', 'Thời gian sửa đổi', 'Trạng thái', 'Đường dẫn Vault', 'Lỗi'];
      const rows = items.map((item) => [
        `"${String(item.id).replace(/"/g, '""')}"`,
        `"${String(item.name).replace(/"/g, '""')}"`,
        `"${String(item.drivePath).replace(/"/g, '""')}"`,
        item.size || 0,
        item.isFolder ? 'Thư mục' : 'Tệp',
        `"${String(item.modifiedTime || '').replace(/"/g, '""')}"`,
        `"${String(item.status).replace(/"/g, '""')}"`,
        `"${String(item.vaultPath || '').replace(/"/g, '""')}"`,
        `"${String(item.errorMessage || '').replace(/"/g, '""')}"`,
      ].join(','));
      const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
      return { ok: true, csvContent };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('gdrive:reconcileExisting', async () => {
    const svc = ctx.getGDriveSyncService();
    if (!svc) return { ok: false, error: 'GDrive service unavailable' };
    try {
      if (svc?.vault?.versionOperation || svc?._pathMaintenance || activeVaultRescanAbortController) return { ok: false, busy: true };
      await svc.waitForSyncTarget?.();
      if (svc?.vault?.versionOperation || svc?._pathMaintenance || activeVaultRescanAbortController) return { ok: false, busy: true };
      const res = svc.reconcileExistingVaultFiles();
      broadcastGDriveChanged(true);
      return res;
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  return { broadcastGDriveChanged, broadcastGDriveProgress };
}

module.exports = { registerGDriveHandlers };
