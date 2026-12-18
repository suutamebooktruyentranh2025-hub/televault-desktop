const { ipcMain, shell, BrowserWindow } = require('electron');
const { AccountManager } = require('../auth/AccountManager');
const tgApiStore = require('../auth/telegramApiCredentialsStore');
const { TelegramCoordinator } = require('../telegram/telegramCoordinator');
const path = require('path');
const {
  registerVaultHandlers,
  registerSharedVaultHandlers,
  broadcastVaultChanged,
  safeBroadcast,
} = require('./vaultHandlers');
const { SyncService } = require('../sync/syncService');
const { registerSyncHandlers } = require('./syncHandlers');
const { GDriveSyncService } = require('../gdrive/gdriveSyncService');
const { readVaultIgnoredFormats } = require('../gdrive/sharedGDriveStore');
const { registerGDriveHandlers } = require('./gdriveHandlers');
const { registerUpdateHandlers } = require('./updateHandlers');

/** @typedef {'booting'|'supabaseAuth'|'telegramApiSetup'|'telegramBooting'|'auth'|'syncing'|'ready'} SessionPhase */

/**
 * @param {{ userDataPath: string }} ctx
 */
function registerSessionHandlers(ctx) {
  /** @type {SessionPhase} */
  let phase = 'booting';
  let telegramApi = null;
  let authError = null;
  let telegramRestartRecommended = false;
  
  const accountManager = new AccountManager(ctx.userDataPath);
  
  function getActiveUserDataPath() {
    const activeId = accountManager.getActiveAccountId() || 'default';
    return path.join(ctx.userDataPath, 'accounts', activeId);
  }

  function broadcastState() {
    const state = buildState();
    safeBroadcast('session:changed', state);
    if (state.phase === 'ready') {
      broadcastVaultChanged();
    }
    return state;
  }

  async function guardUpload(destPath) {
    return true;
  }

  async function onUploadSucceeded(destPath) {
    // no-op
  }

  let syncService = null;
  let gdriveSyncService = null;
  let lifecycleChain = Promise.resolve();

  function runLifecycle(fn) {
    const next = lifecycleChain.then(fn, fn);
    lifecycleChain = next.catch(() => {});
    return next;
  }

  async function stopBackgroundServices({ keepGDriveIfDb = false } = {}) {
    if (syncService) {
      const svc = syncService;
      syncService = null;
      await svc.stop().catch(() => {});
      if (typeof broadcastSyncChanged === 'function') broadcastSyncChanged();
    }
    if (!keepGDriveIfDb && gdriveSyncService) {
      const gsvc = gdriveSyncService;
      gdriveSyncService = null;
      if (typeof gsvc.dispose === 'function') gsvc.dispose();
      else gsvc.stopPolling();
      if (typeof broadcastGDriveChanged === 'function') broadcastGDriveChanged();
    }
  }

  async function ensureBackgroundServicesStarted() {
    if (telegram.db && telegram.vault && !syncService) {
      const svc = new SyncService({
        db: telegram.db,
        vault: telegram.vault,
        onChange: () => {
          if (typeof broadcastSyncChanged === 'function') broadcastSyncChanged();
        },
      });
      syncService = svc;
      await svc.start().catch((err) => console.error('[SyncService start failed]', err));
    }
    if (telegram.db && telegram.vault && !gdriveSyncService) {
      const gsvc = createGDriveSyncService();
      gdriveSyncService = gsvc;
      await gsvc.startPolling().catch((err) => console.error('[gdrive startPolling failed]', err));
    }
  }

  /** @type {TelegramCoordinator} */
  let telegram;

  function createGDriveSyncService() {
    return new GDriveSyncService({
      db: telegram.db,
      vault: telegram.vault,
      rootUserDataPath: ctx.userDataPath,
      canWriteVault: (chatId) => telegram.sharedVaults?.canWriteVault?.(Number(chatId)) === true,
      listWritableSharedVaultIds: async () => {
        const manager = telegram.sharedVaults;
        if (!manager) return [];
        await manager.discover();
        return manager.getDiscoveredVaults().filter((v) => v.canWrite === true).map((v) => v.chatId);
      },
      getPersonalVault: () => telegram.vault,
      resolveVault: async (chatId) => {
        if (chatId == null || chatId === '') {
          if (!telegram.vault) throw new Error('Personal vault not ready');
          return telegram.vault;
        }
        if (telegram.chatId != null && Number(chatId) === Number(telegram.chatId)) {
          if (!telegram.vault) throw new Error('Personal vault not ready');
          return telegram.vault;
        }
        let mgr = telegram.sharedVaults;
        if (!mgr) {
          // Wait up to 5s if telegram is currently initializing shared vaults on boot
          for (let i = 0; i < 50 && !mgr; i++) {
            await new Promise((r) => setTimeout(r, 100));
            mgr = telegram.sharedVaults;
          }
        }
        if (!mgr) throw new Error('Shared vaults not ready');
        if (!telegram.queue) throw new Error('Transfer queue not ready');
        return mgr.ensureUploadVault(chatId, {
          queue: telegram.queue,
          onChange: () => {
            if (typeof broadcastGDriveChanged === 'function') broadcastGDriveChanged();
          },
        });
      },
      onChange: () => {
        if (typeof broadcastGDriveChanged === 'function') broadcastGDriveChanged();
      },
      onProgress: (payload) => {
        if (typeof broadcastGDriveProgress === 'function') broadcastGDriveProgress(payload);
      },
    });
  }

  telegram = new TelegramCoordinator({
    userDataPath: getActiveUserDataPath(),
    rootUserDataPath: ctx.userDataPath,
    onAccountInfo: (info) => {
      const activeId = accountManager.getActiveAccountId();
      if (activeId) {
        accountManager.addOrUpdateAccount(activeId, info);
        broadcastState();
      }
    },
    onUploadDone: (destPath) => {
      void onUploadSucceeded(destPath);
    },
    onSyncReady: async () => {
      await runLifecycle(() => ensureBackgroundServicesStarted());
    },
    onChange: () => {
      if (telegram.getSnapshot().authState === 'ready') {
        telegramRestartRecommended = false;
      }
      void runLifecycle(async () => {
        await recomputePhase();
        broadcastState();
        if (phase === 'ready' && telegram.db && telegram.vault) {
          await ensureBackgroundServicesStarted();
        } else {
          await stopBackgroundServices({ keepGDriveIfDb: Boolean(telegram.db) });
        }
      });
    },
  });

  function getVaultIgnoredFormats(chatId) {
    if (chatId == null) return undefined;
    if (String(gdriveSyncService?.vault?.chatId) === String(chatId)) {
      const configured = gdriveSyncService.db?.gdriveStateGet('ignored_extensions');
      if (configured != null) return configured;
    }
    return readVaultIgnoredFormats(ctx.userDataPath, chatId);
  }

  registerVaultHandlers(ipcMain, {
    getDb: () => telegram.db,
    getVault: () => telegram.vault,
    getQueue: () => telegram.queue,
    getChannel: () => telegram.channel,
    getChatId: () => telegram.chatId,
    getIgnoredFormats: () => getVaultIgnoredFormats(telegram.vault?.chatId ?? telegram.chatId)
      ?? telegram.db?.gdriveStateGet('ignored_extensions', ''),
    getSharedVaults: () => telegram.sharedVaults,
    isReady: () => phase === 'ready' && Boolean(telegram.db),
    guardUpload,
    onCancelJournal: () => telegram.clearFloodWait(),
  });

  registerSharedVaultHandlers(ipcMain, {
    getSharedVaults: () => telegram.sharedVaults,
    getClient: () => telegram.client,
    getDb: () => telegram.db,
    getIgnoredFormats: getVaultIgnoredFormats,
    getQueue: () => telegram.queue,
    isReady: () => telegram.syncComplete ?? false,
  });

  const { broadcastSyncChanged } = registerSyncHandlers(ipcMain, {
    getDb: () => telegram.db,
    getSyncService: () => syncService,
    isReady: () => phase === 'ready' && Boolean(telegram.db),
  });

  const { broadcastGDriveChanged, broadcastGDriveProgress } = registerGDriveHandlers(ipcMain, {
    getDb: () => gdriveSyncService?.db || telegram.db,
    getGDriveSyncService: () => {
      if (gdriveSyncService) return gdriveSyncService;
      if (telegram?.db && telegram.vault) {
        gdriveSyncService = createGDriveSyncService();
        gdriveSyncService.startPolling().catch((err) => console.error('[gdrive startPolling failed]', err));
        return gdriveSyncService;
      }
      return null;
    },
    getSharedVaults: () => telegram.sharedVaults,
    getPersonalVaultChatId: () => telegram.chatId ?? telegram.vault?.chatId ?? null,
    isReady: () => phase === 'ready' && Boolean(telegram.db),
    getActiveAccountId: () => accountManager.getActiveAccountId(),
    listAccounts: () => accountManager.getAccounts(),
    getAccountDir: (id) => path.join(ctx.userDataPath, 'accounts', id),
    getAppVersion: () => require('electron').app.getVersion(),
  });
  registerUpdateHandlers(ipcMain);

  function telegramSnapshot() {
    return telegram.getSnapshot();
  }

  async function recomputePhase() {
    const tgSnap = telegramSnapshot();
    const activeId = accountManager.getActiveAccountId() || 'default';
    
    telegramApi = tgApiStore.load({
      userDataPath: ctx.userDataPath,
      userId: activeId,
    });

    if (!telegramApi) {
      phase = 'telegramApiSetup';
      return;
    }

    const tg = telegramSnapshot();
    if (tg.booting) {
      phase = 'telegramBooting';
      return;
    }
    if (tg.bootError) {
      phase = 'telegramApiSetup';
      return;
    }

    if (tg.authState === 'ready' && tg.syncError) {
      phase = 'auth';
      return;
    }
    if (tg.authState === 'ready' && telegram.channel && tg.syncComplete) {
      phase = 'ready';
      return;
    }
    if (tg.authState === 'ready' && telegram.channel) {
      phase = 'syncing';
      return;
    }
    if (tg.authState === 'ready') {
      phase = tg.syncError ? 'auth' : 'syncing';
      return;
    }

    phase = 'auth';
  }

  async function maybeStartTelegram() {
    const activeId = accountManager.getActiveAccountId() || 'default';
    const creds = tgApiStore.load({
      userDataPath: ctx.userDataPath,
      userId: activeId,
    });
    if (!creds) return;
    telegramApi = creds;
    if (telegram.isActive()) {
      await recomputePhase();
      return;
    }
    try {
      await telegram.start(creds);
    } catch (e) {
      authError = String(e.message || e);
    }
    await recomputePhase();
  }

  function buildState() {
    const tgSnap = telegramSnapshot();
    return {
      phase,
      authError: authError || tgSnap.authError,
      syncError: tgSnap.syncError,
      hasTelegramApi: Boolean(telegramApi),
      telegramApiId: telegramApi?.apiId || null,
      authState: tgSnap.authState,
      authDetail: tgSnap.authDetail || {},
      scannedCount: tgSnap.scannedCount,
      entryCount: tgSnap.entryCount,
      bootError: tgSnap.bootError,
      floodWaitSec: tgSnap.floodWaitSec || 0,
      telegramRestartRecommended,
      accounts: accountManager.getAccounts(),
      activeAccountId: accountManager.getActiveAccountId(),
    };
  }

  /** @type {Promise<ReturnType<typeof buildState>> | null} */
  let hydratePromise = null;

  async function hydrate() {
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      phase = 'booting';
      await recomputePhase();
      if (telegramApi) {
        await maybeStartTelegram();
      }
      await recomputePhase();
      return buildState();
    })().finally(() => {
      hydratePromise = null;
    });
    return hydratePromise;
  }

  ipcMain.handle('session:hydrate', hydrate);
  ipcMain.handle('session:getState', async () => {
    await recomputePhase();
    return buildState();
  });
  ipcMain.handle('session:checkAccountStatus', async () => {
    return telegram.checkAccountStatus();
  });


  ipcMain.handle('session:signOut', async () => {
    // Close TDLib client without logOut — Telegram auth stays in userData/td for next sign-in.
    await runLifecycle(() => stopBackgroundServices());
    await telegram.shutdown();
    telegramApi = null;
    phase = 'telegramApiSetup';
    authError = null;
    return buildState();
  });


  ipcMain.handle('session:saveTelegramApi', async (_evt, { apiId, apiHash }) => {
    authError = null;
    const activeId = accountManager.getActiveAccountId();
    let accountId = activeId;
    if (!accountId) {
      const acc = accountManager.addOrUpdateAccount(null, { name: 'Mới' });
      accountId = acc.id;
    }
    
    const id = Number(apiId);
    const hash = String(apiHash || '').trim();
    if (!Number.isFinite(id) || id <= 0 || !hash) {
      authError = 'telegram_api_invalid';
      return { ok: false, error: authError };
    }
    try {
      tgApiStore.save({ userDataPath: ctx.userDataPath, userId: accountId, apiId: id, apiHash: hash });
      telegramApi = { apiId: id, apiHash: hash };
      telegram.userDataPath = getActiveUserDataPath();
      await telegram.start({ apiId: id, apiHash: hash });
      await recomputePhase();
      return { ok: true, state: buildState() };
    } catch (e) {
      authError = String(e.message || e);
      return { ok: false, error: authError };
    }
  });

  ipcMain.handle('session:submitPhone', async (_evt, { phone }) => {
    telegram.submitPhone(phone);
    await recomputePhase();
    return buildState();
  });

  ipcMain.handle('session:submitEmail', async (_evt, { email }) => {
    telegram.submitEmail(email);
    await recomputePhase();
    return buildState();
  });

  ipcMain.handle('session:submitEmailCode', async (_evt, { code }) => {
    telegram.submitEmailCode(code);
    await recomputePhase();
    return buildState();
  });

  ipcMain.handle('session:submitRegistration', async (_evt, { firstName, lastName }) => {
    telegram.submitRegistration(firstName, lastName);
    await recomputePhase();
    return buildState();
  });

  ipcMain.handle('session:submitCode', async (_evt, { code }) => {
    telegram.submitCode(code);
    await recomputePhase();
    return buildState();
  });

  ipcMain.handle('session:submitPassword', async (_evt, { password }) => {
    telegram.submitPassword(password);
    await recomputePhase();
    return buildState();
  });

  ipcMain.handle('session:signOutTelegram', async () => {
    try {
      authError = null;
      await telegram.logOutTelegram(telegramApi);
      telegramRestartRecommended = true;
    } catch (e) {
      authError = String(e.message || e);
    }
    await recomputePhase();
    broadcastState();
    return buildState();
  });

  ipcMain.handle('session:switchAccount', async (_evt, accountId) => {
    if (accountManager.setActiveAccount(accountId)) {
      await runLifecycle(() => stopBackgroundServices());
      await telegram.shutdown();
      telegram.userDataPath = getActiveUserDataPath();
      telegramApi = null;
      phase = 'booting';
      authError = null;
      await recomputePhase();
      if (telegramApi) {
        await maybeStartTelegram();
      }
      await recomputePhase();
    }
    return buildState();
  });

  ipcMain.handle('session:addAccount', async () => {
    await runLifecycle(() => stopBackgroundServices());
    await telegram.shutdown();
    const acc = accountManager.addOrUpdateAccount(null, { name: 'Mới' });
    accountManager.setActiveAccount(acc.id);
    telegram.userDataPath = getActiveUserDataPath();
    telegramApi = null;
    phase = 'telegramApiSetup';
    authError = null;
    await recomputePhase();
    return buildState();
  });

  ipcMain.handle('session:resetTelegramApi', async () => {
    await runLifecycle(() => stopBackgroundServices());
    const activeId = accountManager.getActiveAccountId();
    if (activeId) {
      tgApiStore.clear({ userDataPath: ctx.userDataPath, userId: activeId });
    }
    await telegram.shutdown();
    telegramApi = null;
    phase = 'telegramApiSetup';
    authError = null;
    await recomputePhase();
    return buildState();
  });

  ipcMain.handle('session:factoryReset', async () => {
    const { app } = require('electron');
    const fs = require('fs');
    await runLifecycle(() => stopBackgroundServices());
    await telegram.shutdown();
    try {
      fs.rmSync(ctx.userDataPath, { recursive: true, force: true });
    } catch (e) {
      console.error('Failed to wipe user data:', e);
    }
    app.relaunch();
    app.exit(0);
  });

  ipcMain.handle('backup:export', async (_evt, { includeSessions = false } = {}) => {
    const { app, dialog, BrowserWindow } = require('electron');
    const { createAppBackupArchive } = require('../backup/appBackup');
    const account_id = accountManager.getActiveAccountId() || 'default';
    const account_dir = getActiveUserDataPath();
    const index_path = path.join(account_dir, 'index.db');
    const fs = require('fs');
    if (!fs.existsSync(index_path)) {
      return { ok: false, error: 'index.db_not_found' };
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const save_result = await dialog.showSaveDialog(win, {
      title: 'Export TeleVault backup',
      defaultPath: `televault-backup-${stamp}.televault-backup.zip`,
      filters: [{ name: 'TeleVault Backup', extensions: ['televault-backup.zip', 'zip'] }],
    });
    if (save_result.canceled || !save_result.filePath) {
      return { ok: false, cancelled: true };
    }

    let zip_path = save_result.filePath;
    if (!zip_path.endsWith('.zip')) {
      zip_path = `${zip_path}.televault-backup.zip`;
    }

    const driveService = gdriveSyncService;
    try {
      await driveService?.waitForSyncTarget();
      if ((accountManager.getActiveAccountId() || 'default') !== account_id) {
        throw new Error('backup_account_changed');
      }
      driveService?.stopPolling();
      const result = await createAppBackupArchive({
        accountDir: account_dir,
        userDataPath: ctx.userDataPath,
        accountId: account_id,
        zipPath: zip_path,
        includeSessions: Boolean(includeSessions),
        appVersion: app.getVersion(),
        gdriveVaultChatIds: [telegram.vault?.chatId, driveService?.vault?.chatId].filter(Boolean),
      });
      return { ok: true, path: result.zipPath, includesSessions: result.includesSessions };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    } finally {
      driveService?.startPolling().catch((err) => console.error('[gdrive startPolling failed]', err));
    }
  });

  ipcMain.handle('backup:import', async () => {
    const { app, dialog, BrowserWindow } = require('electron');
    const { restoreAppBackupArchive } = require('../backup/appBackup');
    const fs = require('fs');
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const open_result = await dialog.showOpenDialog(win, {
      title: 'Import TeleVault backup',
      properties: ['openFile'],
      filters: [{ name: 'TeleVault Backup', extensions: ['televault-backup.zip', 'zip'] }],
    });
    if (open_result.canceled || !open_result.filePaths?.[0]) {
      return { ok: false, cancelled: true };
    }

    const zip_path = open_result.filePaths[0];
    const account_id = accountManager.getActiveAccountId() || 'default';
    const account_dir = getActiveUserDataPath();

    try {
      await runLifecycle(() => stopBackgroundServices());
      await telegram.shutdown();

      // Ensure parent dirs exist after wipe/fresh install.
      fs.mkdirSync(account_dir, { recursive: true });
      fs.mkdirSync(ctx.userDataPath, { recursive: true });

      // Keep accounts.json pointing at this account id if missing.
      if (!accountManager.getActiveAccountId()) {
        accountManager.addOrUpdateAccount(account_id, { name: account_id });
        accountManager.setActiveAccount(account_id);
      }

      await restoreAppBackupArchive({
        zipPath: zip_path,
        accountDir: account_dir,
        userDataPath: ctx.userDataPath,
        accountId: account_id,
      });

      app.relaunch();
      app.exit(0);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  async function shutdown() {
    await runLifecycle(() => stopBackgroundServices());
    await telegram.shutdown();
  }

  return { hydrate, getState: buildState, broadcastState, shutdown };
}

module.exports = { registerSessionHandlers };
