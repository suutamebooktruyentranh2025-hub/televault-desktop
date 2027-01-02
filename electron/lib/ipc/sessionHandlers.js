const { ipcMain, shell, BrowserWindow, safeStorage, app } = require('electron');
const { TvencKeyService } = require('../crypto/tvencKeyService');
const { registerCryptoHandlers, clearDecryptedTempDir } = require('./cryptoHandlers');
const { AccountManager } = require('../auth/AccountManager');
const { AccountRotationManager } = require('../auth/accountRotationManager');
const tgApiStore = require('../auth/telegramApiCredentialsStore');
const { TelegramCoordinator } = require('../telegram/telegramCoordinator');
const { UploadHealthMonitor } = require('../telegram/uploadHealthMonitor');
const { BotPoolStore } = require('../telegram/botPoolStore');
const { BotUploadPool } = require('../telegram/botUploadPool');
const { registerUploadBoostHandlers } = require('./uploadBoostHandlers');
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
const { CoverCacheService } = require('../cover/coverCacheService');
const { registerYoutubeHandlers, createSessionEmitter } = require('./youtubeHandlers');
const { openStore: openYoutubeStore } = require('../youtube/store');
const { resolveTools: resolveYoutubeTools, probeTools: probeYoutubeTools } = require('../youtube/tools');
const { createEngine: createYoutubeEngine } = require('../youtube/engine');
const { createVaultAdapter: createYoutubeVaultAdapter } = require('../youtube/vaultAdapter');
const { createYoutubeService } = require('../youtube/service');
const crypto = require('crypto');

/** @typedef {'booting'|'supabaseAuth'|'telegramApiSetup'|'telegramBooting'|'auth'|'syncing'|'ready'} SessionPhase */

/**
 * @param {{ userDataPath: string }} ctx
 */
function registerSessionHandlers(ctx) {
  /** @type {SessionPhase} */
  let phase = 'booting';
  let telegramApi = null;
  let authError = null;
  let signingOut = null;
  
  const accountManager = new AccountManager(ctx.userDataPath);
  const coverCacheService = new CoverCacheService({
    coversDir: path.join(ctx.userDataPath, 'covers'),
  });
  const tvencKeyService = new TvencKeyService({
    safeStorage,
    onLock: () => clearDecryptedTempDir(),
    getStorage: () => {
      const db = telegram?.db;
      if (!db?.getSetting || !db?.setSetting) return null;
      return {
        get: (key) => db.getSetting(key, null),
        set: (key, value) => db.setSetting(key, value),
        delete: (key) => {
          if (typeof db.deleteSetting === 'function') db.deleteSetting(key);
          else db.setSetting(key, '');
        },
      };
    },
  });
  const onAppBlur = () => tvencKeyService.onAppBlurred();
  const onAppFocus = () => tvencKeyService.onAppFocused();
  app?.on?.('browser-window-blur', onAppBlur);
  app?.on?.('browser-window-focus', onAppFocus);
  const accountRotationManager = new AccountRotationManager(ctx.userDataPath);
  const initialBoostConfig = accountRotationManager.getConfig();
  const uploadHealthMonitor = new UploadHealthMonitor({
    smartPacingEnabled: initialBoostConfig.smartPacingEnabled,
    slowSpeedBps: initialBoostConfig.slowSpeedKbps * 1024,
  });
  const botPoolStore = new BotPoolStore(ctx.userDataPath);
  let rotationInProgress = false;
  let accountTransitionInProgress = false;

  async function runAccountTransition(fn, onBusy = buildState) {
    if (signingOut || accountTransitionInProgress) return onBusy();
    accountTransitionInProgress = true;
    try {
      return await fn();
    } finally {
      accountTransitionInProgress = false;
    }
  }

  const botUploadPool = new BotUploadPool({
    store: botPoolStore,
    rootUserDataPath: ctx.userDataPath,
    getApiCredentials: () => {
      if (telegramApi?.apiId && telegramApi?.apiHash) return telegramApi;
      const activeId = accountManager.getActiveAccountId() || 'default';
      return tgApiStore.load({ userDataPath: ctx.userDataPath, userId: activeId });
    },
    onChange: () => {
      safeBroadcast('uploadBoost:changed', {});
    },
  });

  function getActiveSharedTargetChatId() {
    const raw = gdriveSyncService?.getSyncTargetChatId?.();
    if (!raw) return null;
    const num = Number(raw);
    if (!Number.isFinite(num)) return null;
    if (telegram?.chatId != null && num === Number(telegram.chatId)) return null;
    return num;
  }

  function canSwitchTo(account) {
    return account && account.id !== accountManager.getActiveAccountId() &&
      accountManager.isSelectable(account) &&
      Boolean(tgApiStore.load({ userDataPath: ctx.userDataPath, userId: account.id }));
  }

  async function performSwitchAccount(accountId) {
    return runAccountTransition(async () => {
      if (!canSwitchTo(accountManager.getAccount(accountId))) return false;
      await runLifecycle(() => stopBackgroundServices());
      await telegram.shutdown();
      if (!accountManager.setActiveAccount(accountId)) return false;
      return startSelectedAccount();
    }, () => false);
  }

  async function startSelectedAccount() {
    uploadHealthMonitor.reset();
    telegram.userDataPath = getActiveUserDataPath();
    telegramApi = null;
    phase = 'booting';
    authError = null;
    await recomputePhase();
    if (telegramApi) {
      await maybeStartTelegram();
    }
    await recomputePhase();
    broadcastState();
    return true;
  }

  async function triggerAccountRotation({ reason = 'manual', markCurrentCooldown = false } = {}) {
    if (signingOut) return { ok: false, reason: 'signing_out' };
    if (rotationInProgress) return { ok: false, reason: 'rotation_in_progress' };
    if (accountTransitionInProgress) return { ok: false, reason: 'account_transition' };
    const activeId = accountManager.getActiveAccountId();
    const targetChatId = getActiveSharedTargetChatId();
    if (!targetChatId) return { ok: false, reason: 'no_shared_target' };
    const allAccountIds = accountManager.getAccounts().map((a) => a.id);
    if (markCurrentCooldown && activeId) {
      accountRotationManager.markCooldown(activeId, { reason });
    }
    const nextId = accountRotationManager.pickNextAccount({
      activeAccountId: activeId,
      targetChatId,
      allAccountIds,
    });
    if (!nextId) {
      safeBroadcast('uploadBoost:changed', {});
      return { ok: false, reason: 'no_eligible_account' };
    }
    rotationInProgress = true;
    try {
      console.log(`[UploadBoost] Rotating Telegram account ${activeId} -> ${nextId} (reason=${reason}, target=${targetChatId})`);
      const switched = await performSwitchAccount(nextId);
      safeBroadcast('uploadBoost:changed', {});
      return switched ? { ok: true, switchedToAccountId: nextId } : { ok: false, reason: 'switch_failed' };
    } finally {
      rotationInProgress = false;
    }
  }
  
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
  let youtubeService = null;
  let youtubeSessionId = null;
  let lifecycleChain = Promise.resolve();

  function runLifecycle(fn) {
    const next = lifecycleChain.then(fn, fn);
    lifecycleChain = next.catch(() => {});
    return next;
  }

  async function resolveVaultForYoutube(chatId) {
    if (chatId == null || chatId === '') return telegram.vault || null;
    const targetNum = Number(chatId);
    if (!Number.isFinite(targetNum)) return null;
    if (telegram.chatId != null && targetNum === Number(telegram.chatId)) {
      return telegram.vault || null;
    }
    const owned = typeof telegram.listOwnedVaults === 'function' ? telegram.listOwnedVaults() : [];
    const matchingOwned = Array.isArray(owned) ? owned.find((v) => Number(v.chatId) === targetNum) : null;
    if (matchingOwned && Number(telegram.getActiveVaultChatId?.()) === targetNum) {
      return telegram.getActiveVault?.() || telegram.vault || null;
    }
    const mgr = telegram.sharedVaults;
    if (!mgr || !telegram.queue) return null;
    try {
      return await mgr.ensureUploadVault(targetNum, {
        queue: telegram.queue,
        onChange: () => {
          broadcastVaultChanged();
        },
      });
    } catch {
      return null;
    }
  }

  function createYoutubeServiceForActiveAccount() {
    const sid = crypto.randomBytes(12).toString('hex');
    const accountDir = getActiveUserDataPath();
    const store = openYoutubeStore(accountDir);
    const tools = resolveYoutubeTools({
      packaged: Boolean(app?.isPackaged),
      resourcesPath: process.resourcesPath,
    });
    const engine = createYoutubeEngine({
      tools,
      root: path.join(accountDir, 'youtube-staging'),
    });
    const adapter = createYoutubeVaultAdapter({
      resolveVault: resolveVaultForYoutube,
      guardUpload,
      getTvencKeyService: () => tvencKeyService,
    });
    youtubeSessionId = sid;
    const svc = createYoutubeService({
      store,
      engine,
      adapter,
      sessionId: sid,
      getDesiredConcurrency: computeDesiredYoutubeConcurrency,
      emit: createSessionEmitter({
        sessionId: sid,
        getSessionId: () => youtubeSessionId,
        broadcast: safeBroadcast,
      }),
      probeTools: () => probeYoutubeTools(tools),
    });
    return svc;
  }

  async function stopBackgroundServices({ keepGDriveIfDb = false } = {}) {
    if (youtubeService) {
      const ysvc = youtubeService;
      youtubeService = null;
      youtubeSessionId = null;
      await ysvc.dispose().catch((err) => console.warn('[YoutubeService dispose failed]', err?.message || err));
    } else {
      youtubeSessionId = null;
    }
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
    if (telegram.db && telegram.vault && !youtubeService) {
      try {
        const ysvc = createYoutubeServiceForActiveAccount();
        youtubeService = ysvc;
        void ysvc.init().catch((err) => console.error('[YoutubeService init failed]', err?.message || err));
      } catch (err) {
        youtubeService = null;
        youtubeSessionId = null;
        console.error('[YoutubeService create failed]', err?.message || err);
      }
    }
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
      syncQueueAndGDriveConcurrency();
      if (botPoolStore.isEnabled()) {
        void botUploadPool.syncClients().catch((err) => {
          console.warn('[BotUploadPool] syncClients failed:', err?.message || err);
        });
      }
      const gsvc = createGDriveSyncService();
      gdriveSyncService = gsvc;
      await gsvc.startPolling().catch((err) => console.error('[gdrive startPolling failed]', err));
    }
  }

  /** @type {TelegramCoordinator} */
  let telegram;
  const MAX_CONCURRENT_HARD_CAP = 20;

  function computeDesiredGDriveConcurrency() {
    const rawSetting = Number(telegram?.db?.getSetting?.('max_concurrent_transfers', '2') || 2);
    const enabledBots = botPoolStore.isEnabled()
      ? botPoolStore.getPublicBots().filter((b) => b.enabled !== false).length
      : 0;
    const upperBound = Math.max(5, Math.min(MAX_CONCURRENT_HARD_CAP, enabledBots));
    const setting = Math.max(1, Math.min(upperBound, Number.isFinite(rawSetting) ? rawSetting : 2));
    if (enabledBots >= 2) {
      const maxConcurrency = Math.max(setting, Math.min(MAX_CONCURRENT_HARD_CAP, enabledBots));
      const initialConcurrency = Math.min(MAX_CONCURRENT_HARD_CAP, Math.max(setting, enabledBots));
      return { maxConcurrency, initialConcurrency };
    }
    return { maxConcurrency: Math.max(3, setting), initialConcurrency: setting };
  }

  function createGDriveSyncService() {
    return new GDriveSyncService({
      db: telegram.db,
      vault: telegram.vault,
      rootUserDataPath: ctx.userDataPath,
      getDesiredConcurrency: computeDesiredGDriveConcurrency,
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
            // Scan completion publishes the full updated manifest once.
            if (['applying', 'stopping'].includes(gdriveSyncService?.scanPhase)) return;
            if (typeof broadcastGDriveChanged === 'function') broadcastGDriveChanged();
          },
        });
      },
      onChange: (immediate) => {
        if (typeof broadcastGDriveChanged === 'function') broadcastGDriveChanged(immediate === true);
      },
      onProgress: (payload) => {
        if (typeof broadcastGDriveProgress === 'function') broadcastGDriveProgress(payload);
      },
    });
  }

  function getMainAccountLabel() {
    const activeId = accountManager.getActiveAccountId();
    const acc = activeId ? accountManager.getAccount(activeId) : null;
    if (acc?.username) return `@${String(acc.username).replace(/^@+/, '')}`;
    return acc?.name || null;
  }

  telegram = new TelegramCoordinator({
    userDataPath: getActiveUserDataPath(),
    rootUserDataPath: ctx.userDataPath,
    healthMonitor: uploadHealthMonitor,
    botUploadPool,
    getMainAccountLabel,
    onAccountInfo: (info) => {
      const activeId = accountManager.getActiveAccountId();
      if (activeId) {
        accountManager.addOrUpdateAccount(activeId, info);
        broadcastState();
      }
    },
    onUploadSuccess: ({ bytes }) => {
      const activeId = accountManager.getActiveAccountId();
      if (activeId && bytes > 0) {
        accountRotationManager.recordUploadedBytes(activeId, bytes);
        safeBroadcast('uploadBoost:changed', {});
        const cfg = accountRotationManager.getConfig();
        if (cfg.autoRotateEnabled && accountRotationManager.isOverBudget(activeId)) {
          void triggerAccountRotation({ reason: 'budget', markCurrentCooldown: true });
        }
      }
    },
    onThrottleDetected: ({ reason }) => {
      safeBroadcast('uploadBoost:changed', {});
      const cfg = accountRotationManager.getConfig();
      if (!cfg.autoRotateEnabled) return;
      if (reason === 'stall' || reason === 'slow' || reason === 'flood') {
        void triggerAccountRotation({ reason, markCurrentCooldown: true });
      }
    },
    onSharedVaultsDiscovered: (vaults) => {
      const activeId = accountManager.getActiveAccountId();
      if (activeId && Array.isArray(vaults)) {
        const writableIds = vaults.filter((v) => v.canWrite === true).map((v) => v.chatId);
        accountRotationManager.recordWritableVaults(activeId, writableIds);
      }
    },
    onUploadDone: (destPath) => {
      void onUploadSucceeded(destPath);
    },
    onSyncReady: async () => {
      const activeId = accountManager.getActiveAccountId();
      if (activeId && telegram.sharedVaults) {
        const writableIds = telegram.sharedVaults
          .getDiscoveredVaults()
          .filter((v) => v.canWrite === true)
          .map((v) => v.chatId);
        accountRotationManager.recordWritableVaults(activeId, writableIds);
      }
      if (botPoolStore.isEnabled()) {
        void botUploadPool.syncClients().catch((err) => {
          console.warn('[BotUploadPool] syncClients failed:', err?.message || err);
        });
        syncQueueAndGDriveConcurrency();
      }
      await runLifecycle(() => ensureBackgroundServicesStarted());
      safeBroadcast('uploadBoost:changed', {});
    },
    onChange: () => {
      const { authState } = telegram.getSnapshot();
      if (authState === 'ready') {
        accountManager.finishAccountAddition();
      } else if (authState === 'waitPhone') {
        // TDLib has requested authentication again for a previously saved session.
        const active = accountManager.getAccount(accountManager.getActiveAccountId());
        if (active && !active.previousAccountId && !active.signedOut) {
          accountManager.addOrUpdateAccount(active.id, { signedOut: true });
        }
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

  function computeDesiredYoutubeConcurrency() {
    const rawSetting = Number(telegram?.db?.getSetting?.('max_concurrent_transfers', '2') || 2);
    const setting = Math.max(
      1,
      Math.min(MAX_CONCURRENT_HARD_CAP, Number.isFinite(rawSetting) ? Math.floor(rawSetting) : 2),
    );
    return {
      maxConcurrency: setting,
      downloadConcurrency: setting,
    };
  }

  function syncQueueAndGDriveConcurrency() {
    const desired = computeDesiredGDriveConcurrency();
    if (telegram?.queue) {
      const baseSetting = Number(telegram?.db?.getSetting?.('max_concurrent_transfers', '2') || 2);
      const targetQueueMax = botPoolStore.isEnabled()
        ? Math.max(baseSetting, desired.maxConcurrency)
        : Math.max(1, Math.min(5, baseSetting));
      telegram.queue.setMaxConcurrent(targetQueueMax);
    }
    gdriveSyncService?.syncConcurrency?.();
    youtubeService?.syncConcurrency?.();
  }

  registerVaultHandlers(ipcMain, {
    versionBusy: () => Boolean(accountTransitionInProgress || syncService?._syncInProgress || gdriveSyncService?._scanPending
      || gdriveSyncService?._syncInProgress || gdriveSyncService?._pathMaintenance
      || gdriveSyncService?.vaultRescanBusy || gdriveSyncService?._activeWorkersMap?.size),
    getAccountDb: () => telegram.db,
    getDb: () => telegram.getActiveVaultDb(),
    getVault: () => telegram.getActiveVault(),
    getQueue: () => telegram.queue,
    getChannel: () => telegram.getActiveVaultChannel(),
    getClient: () => telegram.client,
    getChatId: () => telegram.getActiveVaultChatId(),
    getCoverCacheService: () => coverCacheService,
    getIgnoredFormats: () => getVaultIgnoredFormats(telegram.getActiveVaultChatId())
      ?? telegram.db?.gdriveStateGet('ignored_extensions', ''),
    getSharedVaults: () => telegram.sharedVaults,
    listOwnedVaults: () => telegram.listOwnedVaults(),
    getActiveVaultChatId: () => telegram.getActiveVaultChatId(),
    getSyncTargetChatId: () => telegram.getSyncTargetChatId(),
    switchOwnedVault: (chatId) => telegram.switchOwnedVault(chatId),
    createOwnedVault: (title) => telegram.createOwnedVault(title),
    onMaxConcurrentChanged: () => {
      syncQueueAndGDriveConcurrency();
    },
    isReady: () => phase === 'ready' && Boolean(telegram.db),
    guardUpload,
    onCancelJournal: () => telegram.clearFloodWait(),
    getTvencKeyService: () => tvencKeyService,
  });

  registerSharedVaultHandlers(ipcMain, {
    getSharedVaults: () => telegram.sharedVaults,
    refreshPrimaryVaultInfo: () => telegram.refreshPrimaryVaultInfo(),
    getClient: () => telegram.client,
    getDb: () => telegram.db,
    getCoverCacheService: () => coverCacheService,
    getIgnoredFormats: getVaultIgnoredFormats,
    getQueue: () => telegram.queue,
    guardUpload,
    isReady: () => telegram.syncComplete ?? false,
    getTvencKeyService: () => tvencKeyService,
  });

  registerCryptoHandlers(ipcMain, {
    getTvencKeyService: () => tvencKeyService,
    getDb: () => telegram.getActiveVaultDb(),
    getVault: () => telegram.getActiveVault(),
    getActiveVaultChatId: () => telegram.getActiveVaultChatId(),
    getSharedVaults: () => telegram.sharedVaults,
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
    getRootUserDataPath: () => ctx.userDataPath,
    getCoverCacheService: () => coverCacheService,
    isReady: () => phase === 'ready' && Boolean(telegram.db),
    getActiveAccountId: () => accountManager.getActiveAccountId(),
    listAccounts: () => accountManager.getAccounts(),
    getAccountDir: (id) => path.join(ctx.userDataPath, 'accounts', id),
    getAppVersion: () => require('electron').app.getVersion(),
  });
  registerUpdateHandlers(ipcMain);
  registerYoutubeHandlers({
    ipcMain,
    getService: () => youtubeService,
    getSessionId: () => youtubeSessionId,
    broadcast: safeBroadcast,
  });
  registerUploadBoostHandlers(ipcMain, {
    accountRotationManager,
    healthMonitor: uploadHealthMonitor,
    botPoolStore,
    botUploadPool,
    getActiveAccountId: () => accountManager.getActiveAccountId(),
    getAccounts: () => accountManager.getAccounts(),
    getActiveSharedTargetChatId,
    getDefaultBotTestChatId: () => getActiveSharedTargetChatId() ?? telegram?.chatId ?? null,
    getBaseConcurrency: () => telegram?.queue?.maxConcurrent ?? Number(telegram?.db?.getSetting?.('max_concurrent_transfers', '2') || 2),
    rotateAccountNow: () => triggerAccountRotation({ reason: 'manual', markCurrentCooldown: false }),
    onBoostChanged: () => {
      syncQueueAndGDriveConcurrency();
      safeBroadcast('uploadBoost:changed', {});
    },
  });

  function telegramSnapshot() {
    return telegram.getSnapshot();
  }

  async function recomputePhase() {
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
    // Sidebar sign-out preserves API settings but closes the login handler.
    // A delayed onChange must not turn the setup screen back into phone login.
    if (tg.bootError || !telegram.auth) {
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
      telegramRestartRecommended: Boolean(tgSnap.bootError),
      accounts: accountManager.getAccounts().filter(account =>
        account.id === accountManager.getActiveAccountId() ||
        !['auth', 'telegramApiSetup'].includes(phase) ||
        canSwitchTo(account)
      ),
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
      const active = accountManager.getAccount(accountManager.getActiveAccountId() || 'default');
      if (telegramApi && !active?.signedOut) {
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


  async function signOutCurrent(fromSettings) {
    const currentId = accountManager.getActiveAccountId();
    authError = null;
    tvencKeyService.resetForAccountSwitch();
    try {
      await runLifecycle(() => stopBackgroundServices());
      if (fromSettings || telegramSnapshot().authState === 'ready') {
        await telegram.logOutTelegram(fromSettings ? telegramApi : null);
      } else {
        await telegram.shutdown();
      }
      if (currentId) accountManager.addOrUpdateAccount(currentId, { signedOut: true });
    } catch (error) {
      authError = String(error.message || error);
    }
    await recomputePhase();
    return broadcastState();
  }

  function signOut(fromSettings) {
    if (!signingOut) {
      signingOut = runAccountTransition(() => signOutCurrent(fromSettings)).finally(() => { signingOut = null; });
    }
    return signingOut;
  }

  ipcMain.handle('session:signOut', () => signOut(false));
  ipcMain.handle('session:signOutTelegram', () => signOut(true));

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

  function registerAuthInput(method, expectedState, submit) {
    ipcMain.handle('session:' + method, async (_evt, input) => {
      // An IPC request can outlive the form that submitted it.
      await recomputePhase();
      if (phase === 'auth' && telegram.auth && telegramSnapshot().authState === expectedState) {
        submit(input);
        await recomputePhase();
      }
      return buildState();
    });
  }

  registerAuthInput('submitPhone', 'waitPhone', ({ phone }) => telegram.submitPhone(phone));
  registerAuthInput('submitEmail', 'waitEmail', ({ email }) => telegram.submitEmail(email));
  registerAuthInput('submitEmailCode', 'waitEmailCode', ({ code }) => telegram.submitEmailCode(code));
  registerAuthInput('submitRegistration', 'waitRegistration', ({ firstName, lastName }) =>
    telegram.submitRegistration(firstName, lastName));
  registerAuthInput('submitCode', 'waitCode', ({ code }) => telegram.submitCode(code));
  registerAuthInput('submitPassword', 'waitPassword', ({ password }) => telegram.submitPassword(password));

  ipcMain.handle('session:switchAccount', async (_evt, accountId) => {
    tvencKeyService.resetForAccountSwitch();
    await performSwitchAccount(accountId);
    return buildState();
  });

  ipcMain.handle('session:addAccount', async () => runAccountTransition(async () => {
    tvencKeyService.resetForAccountSwitch();
    await runLifecycle(() => stopBackgroundServices());
    await telegram.shutdown();
    accountManager.beginAccountAddition();
    telegram.userDataPath = getActiveUserDataPath();
    telegramApi = null;
    phase = 'telegramApiSetup';
    authError = null;
    await recomputePhase();
    return buildState();
  }));

  ipcMain.handle('session:cancelAddAccount', async (_evt, draftId) => runAccountTransition(async () => {
    const draft = accountManager.getAccount(accountManager.getActiveAccountId());
    const previousId = draft?.previousAccountId;
    if (!previousId || draft.id !== draftId || !accountManager.getAccount(previousId) ||
        telegramSnapshot().authState === 'ready') return buildState();

    await runLifecycle(() => stopBackgroundServices());
    await telegram.shutdown();
    // Login may have completed while shutdown was queued.
    if (accountManager.cancelAccountAddition(draftId, previousId)) {
      tgApiStore.clear({ userDataPath: ctx.userDataPath, userId: draftId });
      accountManager.removeAccountData(draftId);
      accountRotationManager.removeAccount?.(draftId);
    }
    await startSelectedAccount();
    return buildState();
  }));

  ipcMain.handle('session:resetTelegramApi', async () => runAccountTransition(async () => {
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
  }));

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
      safeBroadcast('backup:exportProgress', { stage: 'preparing', percent: 5 });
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
        vaultIndexChatIds: [telegram.primaryChatId, telegram.vault?.chatId, driveService?.vault?.chatId].filter(Boolean),
        onProgress: (progress) => safeBroadcast('backup:exportProgress', progress),
      });
      return { ok: true, path: result.zipPath, includesSessions: result.includesSessions };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    } finally {
      if (driveService && driveService === gdriveSyncService && !driveService._disposed) {
        driveService.startPolling().catch((err) => console.error('[gdrive startPolling failed]', err));
      }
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
      await botUploadPool.dispose().catch(() => {});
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
    app?.removeListener?.('browser-window-blur', onAppBlur);
    app?.removeListener?.('browser-window-focus', onAppFocus);
    clearDecryptedTempDir();
    await runLifecycle(() => stopBackgroundServices());
    await botUploadPool.dispose().catch(() => {});
    await telegram.shutdown();
  }

  return { hydrate, getState: buildState, broadcastState, shutdown };
}

module.exports = { registerSessionHandlers };
