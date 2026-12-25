const fs = require('fs');
const path = require('path');
const { openIndexDb } = require('../db/indexDb');
const {
  getSharedGDriveDbPath,
  hasSharedGDriveData,
  hasGDriveAuthTokens,
  copyTokens,
  writeTokensToDb,
  readVaultGDriveTokens,
  migrateAccountGDriveToSharedDb,
  findActiveSharedGDriveVaultId,
} = require('./sharedGDriveStore');
const { GDriveAuth } = require('./gdriveAuth');
const { GDriveApi } = require('./gdriveApi');
const { ApiRateLimiter } = require('./apiRateLimiter');
const { SyncThrottleController } = require('./syncThrottleController');
const { createSpeedTracker } = require('../transfer/transferMetrics');
const { isAuthError, FRIENDLY_AUTH_ERROR_MSG } = require('./gdriveFloodController');
const { buildVaultLookupIndex } = require('./gdriveDiscovery');

const { downloaderMethods } = require('./gdriveFileDownloader');
const { uploaderMethods } = require('./gdriveFileUploader');
const { queueWorkerMethods } = require('./gdriveQueueWorker');
const { scannerMethods } = require('./gdriveScanner');

/**
 * @typedef {'idle'|'syncing'|'error'|'disconnected'} GDriveSyncStatus
 */

class GDriveSyncService {
  /**
   * @param {{
   *   db: import('../db/indexDb').ReturnType<import('../db/indexDb').openIndexDb>,
   *   vault: import('../vault/vaultService').VaultService,
   *   onChange?: () => void,
   *   onProgress?: (payload: { currentSyncFile: string|null, currentSyncProgress: number, speedBps: number }) => void,
   *   resolveVault?: (chatId: string|null) => Promise<import('../vault/vaultService').VaultService>,
   *   getPersonalVault?: () => import('../vault/vaultService').VaultService,
   * }} opts
   */
  constructor({
    db,
    vault,
    onChange,
    onProgress,
    resolveVault,
    getPersonalVault,
    rootUserDataPath = null,
    canWriteVault = null,
    listWritableSharedVaultIds = null,
    getDesiredConcurrency = null,
    throttleOpts = {},
  }) {
    this._accountDb = db;
    this._sharedDb = null;
    this._sharedDbChatId = null;
    this.db = db;
    this.vault = vault;
    this.rootUserDataPath = rootUserDataPath;
    this.canWriteVault = typeof canWriteVault === 'function' ? canWriteVault : () => true;
    this.listWritableSharedVaultIds =
      typeof listWritableSharedVaultIds === 'function' ? listWritableSharedVaultIds : () => [];
    this.getDesiredConcurrency = typeof getDesiredConcurrency === 'function' ? getDesiredConcurrency : null;
    this.onChange = onChange || (() => {});
    this.onProgress = onProgress || (() => {});
    this.resolveVault = resolveVault || (async () => this.vault);
    this.getPersonalVault = getPersonalVault || (() => this.vault);
    this.rateLimiter = new ApiRateLimiter();
    this.throttleController = new SyncThrottleController({
      minConcurrency: 1,
      maxConcurrency: 3,
      scaleUpAfter: 2,
      ...throttleOpts,
    });
    this.syncConcurrency();
    this.auth = new GDriveAuth({
      db,
      onAuthUrl: () => {
        if (typeof this.onChange === 'function') this.onChange();
      },
    });
    this.api = new GDriveApi({ auth: this.auth, rateLimiter: this.rateLimiter });
    /** @type {GDriveSyncStatus} */
    this.isPaused = this.db?.gdriveStateGet?.('is_paused') === '1';
    /** @type {GDriveSyncStatus | 'paused'} */
    this.status = this.isPaused ? 'paused' : (this.auth.isConnected() ? 'idle' : 'disconnected');
    this.lastSyncAt = null;
    this.pendingCount = 0;
    this.lastError = null;
    this.totalCount = 0;
    this.syncedCount = 0;
    this.currentSyncFile = null;
    this.currentSyncProgress = 0;
    this._currentSpeedBps = 0;
    /** @type {'download'|'hash'|'upload'|null} */
    this._syncPhase = null;
    /** @type {number} 0..1 Drive download fraction */
    this._downloadFraction = 0;
    /** @type {number} 0..1 Telegram upload fraction */
    this._uploadFraction = 0;
    this._downloadSpeedTracker = createSpeedTracker();
    this._lastProgressNotifyAt = 0;
    this.scanPhase = null; // 'scanning' | 'syncing' | null
    this.scanInfo = null;  // { currentFolder, filesFound }
    /** @type {NodeJS.Timeout | null} */
    this._pollTimer = null;
    this._lifecycleGeneration = 0;
    this._syncInProgress = false;
    this._queueWorkerRunning = false;
    this._activeWorkers = 0;
    this._workerIdSeq = 0;
    /** @type {Map<string, AbortController>} */
    this._workerControllers = new Map();
    /** @type {AbortController | null} */
    this._retryController = null;
    /** @type {Map<string, Set<string>>} */
    this._folderIdCache = new Map();
    /** @type {number} epoch ms — pause Drive queue/downloads until Telegram flood clears */
    this._telegramFloodUntil = 0;
    const savedPoll = this.db?.gdriveStateGet?.('poll_interval_ms');
    this._pollIntervalMs = savedPoll !== undefined && savedPoll !== null && savedPoll !== '' 
      ? parseInt(savedPoll, 10) 
      : 5 * 60 * 1000; // default 5 min

    if (!this.rootUserDataPath && this.auth.isConnected()) {
      this.pendingCount = this.db.gdriveSyncQueueCount();
      if (!this.isPaused && this.isAutoSyncEnabled()) {
        this._startQueueWorker();
      }
    }

    this._syncTargetReady = this._applySavedSyncTarget().catch((err) => {
      console.warn('[GDriveSyncService] apply sync target failed:', err?.message || err);
    });
    if (this.rootUserDataPath) {
      void this._syncTargetReady.then(() => this._resumeTargetQueue());
    }
  }

  syncConcurrency() {
    if (typeof this.getDesiredConcurrency !== 'function') return;
    const raw = this.getDesiredConcurrency();
    if (raw == null) return;
    const maxConcurrency = typeof raw === 'number' ? raw : raw.maxConcurrency;
    const initialConcurrency = typeof raw === 'number' ? raw : raw.initialConcurrency;
    if (Number.isFinite(Number(maxConcurrency)) && Number(maxConcurrency) >= 1) {
      this.throttleController.setMaxConcurrency(Number(maxConcurrency), {
        boostTo: initialConcurrency != null ? Number(initialConcurrency) : null,
      });
      if (this._queueWorkerRunning && typeof this._adjustWorkers === 'function') {
        this._adjustWorkers();
      }
    }
  }

  isAutoSyncEnabled() {
    return typeof this.db?.gdriveStateGet === 'function'
      ? this.db.gdriveStateGet('auto_sync_after_scan', '1') !== '0'
      : true;
  }

  /** Vault file index for the active sync target (personal or shared). */
  _vaultEntries() {
    const vault_db = this.vault?.db;
    if (vault_db && typeof vault_db.getAll === 'function') return vault_db.getAll();
    if (typeof this.db?.getAll === 'function') return this.db.getAll();
    return [];
  }

  _getAccountDb() {
    return this._accountDb || this.db;
  }

  _canWriteTarget(chatId) {
    return typeof this.canWriteVault === 'function' ? this.canWriteVault(chatId) : true;
  }

  getSyncTargetChatId() {
    const raw = this._getAccountDb()?.gdriveStateGet?.('sync_target_chat_id', '');
    return raw ? String(raw) : '';
  }

  _refreshStateFromActiveDb() {
    this.isPaused = this.db?.gdriveStateGet?.('is_paused') === '1';
    this.status = this.isPaused ? 'paused' : (this.auth?.isConnected?.() ? 'idle' : 'disconnected');
    if (typeof this.db?.gdriveSyncQueueCount === 'function') {
      this.pendingCount = this.db.gdriveSyncQueueCount();
    }
    if (typeof this.db?.gdriveManifestAll === 'function') {
      this.syncedCount = this.db.gdriveManifestAll().length;
    }
    const savedPoll = this.db?.gdriveStateGet?.('poll_interval_ms');
    this._pollIntervalMs = savedPoll !== undefined && savedPoll !== null && savedPoll !== ''
      ? parseInt(savedPoll, 10)
      : 5 * 60 * 1000;
  }

  _closeSharedDb() {
    if (this._sharedDb && this._sharedDb !== this._accountDb) {
      try {
        this._sharedDb.close?.();
      } catch {}
    }
    this._sharedDb = null;
    this._sharedDbChatId = null;
  }

  _resolveEffectiveVaultChatId(targetChatId) {
    const normalized = targetChatId == null || targetChatId === '' ? '' : String(targetChatId);
    if (normalized) return normalized;
    const personalChatId =
      this.getPersonalVault?.()?.chatId ??
      this.vault?.chatId ??
      this._getAccountDb()?.getVaultChatId?.();
    return personalChatId != null && personalChatId !== '' ? String(personalChatId) : '';
  }

  _isPersonalTarget(targetChatId) {
    const normalized = targetChatId == null || targetChatId === '' ? '' : String(targetChatId);
    if (!normalized) return true;
    const personalChatId =
      this.getPersonalVault?.()?.chatId ??
      this._getAccountDb()?.getVaultChatId?.();
    return personalChatId != null && String(personalChatId) === normalized;
  }

  _clearDbAccountSyncData(targetDb) {
    if (!targetDb) return;
    if (typeof targetDb.gdriveSubscriptionsAll === 'function') {
      for (const sub of targetDb.gdriveSubscriptionsAll()) {
        targetDb.gdriveSubscriptionRemove?.(sub.driveId);
      }
    }
    targetDb.gdriveManifestClear?.();
    if (typeof targetDb.gdriveCacheNodesClear === 'function') {
      targetDb.gdriveCacheNodesClear();
    }
    targetDb.gdriveSyncQueueClear?.();
    targetDb.gdriveSyncErrorsClear?.();
    targetDb.gdriveStateSet?.('changes_page_token', '');
  }

  _switchActiveDb(targetChatId, nextVault, { inheritAuthFromCurrent = false } = {}) {
    if (!this._isPersonalTarget(targetChatId) && !this._canWriteTarget(targetChatId)) {
      throw new Error('Shared vault is read-only for this account');
    }

    const effectiveChatId = this.rootUserDataPath ? this._resolveEffectiveVaultChatId(targetChatId) : null;
    if (nextVault === this.vault && (this._sharedDbChatId || null) === (effectiveChatId || null)) {
      return { reusedAuthEmail: null };
    }

    const accountDb = this._getAccountDb();
    const prevDb = this.db;
    let nextSharedDb = this._sharedDb;
    let reusedAuthEmail = null;
    if (effectiveChatId !== this._sharedDbChatId) {
      nextSharedDb = null;
      if (effectiveChatId) {
        const dbPath = getSharedGDriveDbPath(this.rootUserDataPath, effectiveChatId);
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        nextSharedDb = openIndexDb(dbPath);
        try {
          if (accountDb.gdriveStateGet('legacy_gdrive_migration') === effectiveChatId) {
            migrateAccountGDriveToSharedDb(accountDb, nextSharedDb);
            accountDb.gdriveStateSet('legacy_gdrive_migration', 'complete');
          }
          if (this._isPersonalTarget(targetChatId)) {
            for (const key of ['ignored_extensions', 'allowed_extensions']) {
              const previous = accountDb.gdriveStateGet(key);
              if (previous != null && nextSharedDb.gdriveStateGet(key) == null) {
                nextSharedDb.gdriveStateSet(key, previous);
              }
            }
          }
          if (
            inheritAuthFromCurrent &&
            prevDb &&
            prevDb !== nextSharedDb &&
            hasGDriveAuthTokens(prevDb) &&
            !hasGDriveAuthTokens(nextSharedDb) &&
            nextSharedDb.gdriveStateGet?.('auth_disconnected') !== '1'
          ) {
            copyTokens(prevDb, nextSharedDb);
            const rawEmail = (prevDb.gdriveTokenGet?.('email') || '').trim();
            const normalizedEmail = rawEmail.toLowerCase();
            if (normalizedEmail) {
              const destLastEmail = (nextSharedDb.gdriveStateGet?.('last_connected_email', '') || '').trim().toLowerCase();
              if (destLastEmail && destLastEmail !== normalizedEmail) {
                this._clearDbAccountSyncData(nextSharedDb);
              }
              nextSharedDb.gdriveStateSet?.('last_connected_email', normalizedEmail);
            }
            nextSharedDb.gdriveStateSet?.('auth_disconnected', '0');
            reusedAuthEmail = rawEmail;
          }
        } catch (err) {
          nextSharedDb.close();
          throw err;
        }
      }
    }

    this._lifecycleGeneration = (this._lifecycleGeneration || 0) + 1;
    this.stopPolling();
    this._activeAbortController?.abort();
    this._pollAbortController?.abort();
    this._activeAbortController = null;
    this._retryController?.abort();
    if (this.db?.gdriveStateGet?.('cache_status') === 'indexing') {
      this.db.gdriveStateSet('cache_status', 'stale');
    }
    this._stopActiveWorkersAndClaims();
    this._folderIdCache?.clear();
    this._syncInProgress = false;
    this.scanPhase = null;
    this.scanInfo = null;
    this.currentSyncFile = null;
    this.currentSyncProgress = 0;
    this._currentSpeedBps = 0;
    this._syncPhase = null;
    this._downloadFraction = 0;
    this._uploadFraction = 0;
    this.totalCount = 0;
    this.lastSyncAt = null;

    if (nextSharedDb !== this._sharedDb) this._closeSharedDb();
    this._sharedDb = nextSharedDb;
    this._sharedDbChatId = effectiveChatId || null;
    this.db = nextSharedDb || accountDb;
    this.db?.gdriveSyncQueueReleaseAllRunning?.();
    this.vault = nextVault;
    this.auth?.setDb?.(this.db);
    this._refreshStateFromActiveDb();
    return { reusedAuthEmail };
  }

  _resumeTargetQueue() {
    if (this._disposed || !this.auth?.isConnected?.() || this.isPaused || !this.isAutoSyncEnabled()) return;
    if (this.db?.gdriveSyncQueueCount?.() > 0) this._startQueueWorker();
  }

  /**
   * @param {string|number|null|undefined} chatId empty/null = personal vault
   */
  setSyncTargetChatId(chatId) {
    const previous = this._targetSwitch || this._syncTargetReady;
    const operation = Promise.resolve(previous).then(() => this._setSyncTargetChatId(chatId));
    this._targetSwitch = operation.catch(() => {});
    return operation;
  }

  waitForSyncTarget() {
    return this._targetSwitch || this._syncTargetReady;
  }

  async _setSyncTargetChatId(chatId) {
    const accountDb = this._getAccountDb();
    const normalized = chatId == null || chatId === '' ? '' : String(chatId);
    let switchInfo = { reusedAuthEmail: null };
    try {
      if (this._disposed) throw new Error('Google Drive session closed');
      const next_vault = await this.resolveVault(normalized || null);
      if (this._disposed) throw new Error('Google Drive session closed');
      if (!next_vault) throw new Error('Vault target unavailable');
      switchInfo = this._switchActiveDb(normalized, next_vault, { inheritAuthFromCurrent: true }) || { reusedAuthEmail: null };
      accountDb?.gdriveStateSet?.('sync_target_chat_id', normalized);
      accountDb?.gdriveStateSet?.('sync_target_explicit', '1');
      this.lastError = null;
      if (this.rootUserDataPath) {
        this._resumeTargetQueue();
        void this.startPolling().catch((err) => console.warn('[GDriveSyncService] start polling failed:', err));
      }
    } catch (e) {
      this.lastError = String(e.message || e);
      if (typeof this.onChange === 'function') this.onChange();
      throw e;
    }
    if (typeof this.onChange === 'function') this.onChange();
    return {
      syncTargetChatId: this.getSyncTargetChatId(),
      connected: Boolean(this.auth?.isConnected?.()),
      reusedAuthEmail: switchInfo.reusedAuthEmail,
    };
  }

  /**
   * Copy an active Google Drive OAuth session from another accessible (personal or
   * writable shared) vault into the currently active target vault DB.
   * Serialized on `_targetSwitch` to prevent races with target switching or OAuth.
   *
   * @param {string | number | null | undefined} sourceChatId empty/null = personal vault
   * @returns {Promise<{ ok: boolean, email?: string, error?: string }>}
   */
  reuseAuthSessionFromVault(sourceChatId) {
    const previous = this._targetSwitch || this._syncTargetReady;
    const operation = Promise.resolve(previous).then(() => this._reuseAuthSessionFromVault(sourceChatId));
    this._targetSwitch = operation.catch(() => {});
    return operation;
  }

  async _reuseAuthSessionFromVault(sourceChatId) {
    if (this._disposed) return { ok: false, error: 'Google Drive session closed' };

    const currentTarget = this.getSyncTargetChatId();
    if (!this._isPersonalTarget(currentTarget) && !this._canWriteTarget(currentTarget)) {
      return { ok: false, error: 'Shared vault is read-only for this account' };
    }
    if (this.rootUserDataPath) {
      const expectedEffectiveChatId = this._resolveEffectiveVaultChatId(currentTarget) || null;
      if ((this._sharedDbChatId || null) !== expectedEffectiveChatId) {
        return { ok: false, error: 'Vault target unavailable' };
      }
    }

    const normalizedSource = sourceChatId == null || sourceChatId === '' ? '' : String(sourceChatId);
    if (!this._isPersonalTarget(normalizedSource) && !this._canWriteTarget(normalizedSource)) {
      return { ok: false, error: 'Shared vault is read-only for this account' };
    }

    const sourceEffectiveChatId = this.rootUserDataPath
      ? this._resolveEffectiveVaultChatId(normalizedSource)
      : null;

    if (!this.rootUserDataPath || !sourceEffectiveChatId) {
      if (this.auth?.isConnected?.()) {
        return { ok: true, email: this.auth.email || '' };
      }
      return { ok: false, error: 'No active Google Drive session found in source vault' };
    }

    if (sourceEffectiveChatId === this._sharedDbChatId) {
      if (this.auth?.isConnected?.()) {
        return { ok: true, email: this.auth.email || '' };
      }
      return { ok: false, error: 'No active Google Drive session found in source vault' };
    }

    const tokens = readVaultGDriveTokens(this.rootUserDataPath, sourceEffectiveChatId);
    if (!tokens || (!tokens.refresh_token && !tokens.access_token)) {
      return { ok: false, error: 'No active Google Drive session found in source vault' };
    }

    // Invalidate any in-flight OAuth flow or poll before writing reused tokens
    this._lifecycleGeneration = (this._lifecycleGeneration || 0) + 1;
    if (this.auth?._active_authorization && typeof this.auth.cancelAuthorization === 'function') {
      this.auth.cancelAuthorization('Áp dụng phiên Google Drive có sẵn');
    }

    const rawEmail = (tokens.email || '').trim();
    const newEmail = rawEmail.toLowerCase();
    const lastEmail = (this.db?.gdriveStateGet?.('last_connected_email', '') || '').trim().toLowerCase();

    writeTokensToDb(tokens, this.db);

    if (lastEmail && newEmail && lastEmail !== newEmail) {
      console.log(`[GDriveSyncService] Reused Google account switched from ${lastEmail} to ${newEmail}. Clearing subscriptions & manifest.`);
      this._clearDbAccountSyncData(this.db);
      this.totalCount = 0;
      this.lastSyncAt = null;
    }
    if (newEmail && typeof this.db?.gdriveStateSet === 'function') {
      this.db.gdriveStateSet('last_connected_email', newEmail);
    }
    this.db?.gdriveStateSet?.('auth_disconnected', '0');

    this.lastError = null;
    this._refreshStateFromActiveDb();
    this._resumeTargetQueue();
    if (typeof this.onChange === 'function') this.onChange();

    return { ok: true, email: rawEmail };
  }

  async _applySavedSyncTarget() {
    const accountDb = this._getAccountDb();
    let saved = this.getSyncTargetChatId();
    const legacyChatId = this._resolveEffectiveVaultChatId(saved);
    if (this.rootUserDataPath && legacyChatId && !accountDb.gdriveStateGet('legacy_gdrive_migration')) {
      // An existing per-Vault store is already authoritative, including after disconnect.
      const exists = fs.existsSync(getSharedGDriveDbPath(this.rootUserDataPath, legacyChatId));
      accountDb.gdriveStateSet('legacy_gdrive_migration', exists ? 'complete' : legacyChatId);
    }
    if (
      !saved &&
      this.rootUserDataPath &&
      accountDb?.gdriveStateGet?.('sync_target_explicit') !== '1' &&
      !hasSharedGDriveData(accountDb)
    ) {
      const writableIds = typeof this.listWritableSharedVaultIds === 'function'
        ? await this.listWritableSharedVaultIds()
        : [];
      if (this._disposed) return;
      const autoTarget = findActiveSharedGDriveVaultId(this.rootUserDataPath, writableIds);
      if (autoTarget != null && autoTarget !== '') {
        saved = String(autoTarget);
        accountDb?.gdriveStateSet?.('sync_target_chat_id', saved);
      }
    }
    if (!saved) {
      this._switchActiveDb('', this.getPersonalVault());
      return;
    }
    try {
      const next_vault = await this.resolveVault(saved);
      if (this._disposed) return;
      if (next_vault) {
        this._switchActiveDb(saved, next_vault);
      }
    } catch (e) {
      if (this._disposed) return;
      console.warn('[GDriveSyncService] saved sync target unavailable, using personal for this session:', e?.message || e);
      this._switchActiveDb('', this.getPersonalVault());
      this.lastError = String(e.message || e);
    }
  }

  clearLastError() {
    this.lastError = null;
    if (typeof this.onChange === 'function') this.onChange();
  }

  setPaused(paused) {
    if (this.isPaused === paused) return;
    this.isPaused = paused;
    this.db.gdriveStateSet('is_paused', paused ? '1' : '0');
    
    if (paused) {
      this.status = 'paused';
      this._queueWorkerRunning = false;
      this._activeWorkers = 0;
      for (const active_controller of this._workerControllers.values()) {
        active_controller.abort();
      }
      this._workerControllers.clear();
      this.db.gdriveSyncQueueReleaseAllRunning();
      this.stopPolling();
    } else {
      this.status = this.auth.isConnected() ? 'idle' : 'disconnected';
      if (this.auth.isConnected()) {
        this._startQueueWorker();
        this.startPolling().catch((err) => console.error('[GDriveSyncService] startPolling failed:', err?.message || err));
      }
    }
    if (typeof this.onChange === 'function') this.onChange();
  }

  getSnapshot() {
    return {
      isPaused: this.isPaused,
      status: this.status,
      connected: this.auth?.isConnected?.() || false,
      email: this.auth?.email || '',
      lastSyncAt: this.lastSyncAt,
      pendingCount: this.pendingCount,
      totalCount: Math.max(this.totalCount || 0, this.pendingCount + (this.syncedCount || 0)),
      syncedCount: this.syncedCount || 0,
      currentSyncFile: this.currentSyncFile || null,
      currentSyncProgress: this.currentSyncProgress,
      speedBps: this._currentSpeedBps || 0,
      syncPhase: this._syncPhase || null,
      downloadProgress: this._downloadFraction || 0,
      uploadProgress: this._uploadFraction || 0,
      activeTasks: Array.from(this._activeWorkersMap?.values?.() || []).map((t) => ({
        workerId: t.workerId,
        driveFileId: t.driveFileId,
        fileName: t.fileName,
        size: t.size,
        drivePath: t.drivePath,
        vaultPath: t.vaultPath,
        phase: t.phase,
        progress: t.progress,
        downloadProgress: t.downloadProgress !== undefined ? t.downloadProgress : (t.phase === 'download' ? t.progress : 1),
        uploadProgress: t.uploadProgress !== undefined ? t.uploadProgress : (t.phase === 'upload' ? t.progress : 0),
        speedBps: t.speedBps || 0,
        uploaderLabel: t.uploaderLabel || null,
        uploaderType: t.uploaderType || null,
        startedAt: t.startedAt,
      })),
      syncQueue: this.db?.gdriveSyncQueueGetAll?.() || [],
      scanPhase: this.scanPhase,
      scanInfo: this.scanInfo,
      recentSynced: this.db?.gdriveManifestRecent?.() || [],
      lastError: this.lastError,
      pollIntervalMs: this._pollIntervalMs,
      subscriptions: this.db?.gdriveSubscriptionsAll?.() || [],
      syncErrors: this.db?.gdriveSyncErrorsAll?.() || [],
      ignoredExtensions: this.db?.gdriveStateGet?.('ignored_extensions', '') || '',
      allowedExtensions: this.db?.gdriveStateGet?.('allowed_extensions', '') || '',
      tempDownloadDir: this.db?.gdriveStateGet?.('temp_download_dir', '') || '',
      conflictPolicy: this.db?.gdriveStateGet?.('conflict_policy', 'skip') || 'skip',
      autoSyncAfterScan: this.db?.gdriveStateGet?.('auto_sync_after_scan', '1') !== '0',
      syncTargetChatId: this.getSyncTargetChatId(),
      syncTargetChatIdNum: this.vault?.chatId ?? null,
      isSharedSyncStore: Boolean(this._sharedDb),
      telegramFloodWaitSec: typeof this._telegramFloodWaitSecRemaining === 'function' ? this._telegramFloodWaitSecRemaining() : 0,
      throttleInfo: {
        concurrency: this.throttleController?.getConcurrency?.() || 1,
        throttled: this.rateLimiter?.isThrottled?.() || false,
        stats: this.rateLimiter?.getStats?.() || null,
        currentConcurrency: this.throttleController?.getConcurrency?.() || 1,
        isThrottled: this.rateLimiter?.isThrottled?.() || false,
        apiStats: this.rateLimiter?.getStats?.() || null,
        syncStats: this.throttleController?.getStats?.() || null,
      },
      clientId: this.auth?.clientId || '',
      clientSecret: this.auth?.clientSecret || '',
      authUrl: this.auth?.currentAuthUrl || null,
    };
  }

  purgeIgnoredQueueItems() {
    if (typeof this.db?.gdriveSyncQueueGetAll !== 'function') return 0;
    const queued = this.db.gdriveSyncQueueGetAll();
    let removed = 0;
    for (const item of queued) {
      const fileName = item.fileName || (item.drivePath ? String(item.drivePath).split('/').pop() : '');
      if (typeof this._shouldSyncFile === 'function' && !this._shouldSyncFile(fileName, this.db.gdriveCacheNodesGet?.(item.driveFileId)?.drivePath || item.drivePath)) {
        this.db.gdriveSyncQueueRemove(item.driveFileId);
        removed += 1;
      }
    }
    if (removed > 0) {
      console.log(`[GDriveSyncService] Purged ${removed} ignored items from sync queue`);
      if (typeof this.db?.gdriveSyncQueueCount === 'function') {
        this.pendingCount = this.db.gdriveSyncQueueCount();
      }
      if (typeof this.onChange === 'function') this.onChange();
    }
    return removed;
  }

  saveCredentials(clientId, clientSecret) {
    if (this.auth && typeof this.auth.saveCredentials === 'function') {
      this.auth.saveCredentials(clientId, clientSecret);
    }
    if (typeof this.onChange === 'function') this.onChange();
    return { ok: true };
  }

  async connect(clientId, clientSecret, opts = {}) {
    await this._syncTargetReady;
    if (this._disposed) return { ok: false, error: 'cancelled' };
    const generation = this._lifecycleGeneration;
    this.auth.saveCredentials(clientId, clientSecret);
    const result = await this.auth.authorize({ force: opts.force !== false });
    if (generation !== this._lifecycleGeneration) return { ok: false, error: 'cancelled' };
    if (result.ok) {
      this.status = 'idle';
      this.db?.gdriveStateSet?.('auth_disconnected', '0');
      const lastEmail = (this.db?.gdriveStateGet?.('last_connected_email', '') || '').trim().toLowerCase();
      const newEmail = (result.email || this.auth?.email || '').trim().toLowerCase();

      // If user switched to a DIFFERENT Google account, wipe previous subscriptions and manifest
      if (lastEmail && newEmail && lastEmail !== newEmail) {
        console.log(`[GDriveSyncService] Switched Google accounts from ${lastEmail} to ${newEmail}. Clearing subscriptions & manifest.`);
        if (typeof this.db?.gdriveSubscriptionsAll === 'function') {
          for (const sub of this.db.gdriveSubscriptionsAll()) {
            this.db.gdriveSubscriptionRemove(sub.driveId);
          }
        }
        this.db?.gdriveManifestClear?.();
        if (typeof this.db?.gdriveCacheNodesClear === 'function') {
          this.db.gdriveCacheNodesClear();
        }
      }

      if (newEmail && typeof this.db?.gdriveStateSet === 'function') {
        this.db.gdriveStateSet('last_connected_email', newEmail);
      }

      try {
        const { newStartPageToken } = await this.api.getChanges(null);
        if (generation !== this._lifecycleGeneration) return { ok: false, error: 'cancelled' };
        if (newStartPageToken) {
          this.db.gdriveStateSet('changes_page_token', newStartPageToken);
        }
      } catch (err) {
        console.warn('[GDriveSyncService] Could not initialize changes_page_token on connect:', err?.message || err);
      }

      if (generation !== this._lifecycleGeneration) return { ok: false, error: 'cancelled' };
      if (!this.isPaused && this.isAutoSyncEnabled()) {
        this._startQueueWorker();
      }
      if (typeof this.onChange === 'function') this.onChange();
    }
    return result;
  }

  cancelConnect() {
    if (this.auth && typeof this.auth.cancelAuthorization === 'function') {
      this.auth.cancelAuthorization();
    }
    if (typeof this.onChange === 'function') this.onChange();
  }

  reconcileExistingVaultFiles() {
    const vaultEntries = this._vaultEntries();
    if (!vaultEntries || vaultEntries.length === 0) {
      return { ok: true, matchedCount: 0, totalChecked: 0 };
    }

    const vaultLookup = buildVaultLookupIndex(vaultEntries);
    const unlinkedNodes = typeof this.db?.gdriveCacheNodesUnlinkedFiles === 'function'
      ? this.db.gdriveCacheNodesUnlinkedFiles(100000)
      : [];

    if (unlinkedNodes.length === 0) {
      return { ok: true, matchedCount: 0, totalChecked: 0 };
    }

    const subs = typeof this.db?.gdriveSubscriptionsAll === 'function'
      ? this.db.gdriveSubscriptionsAll().filter((s) => s.enabled)
      : [];

    let matchedCount = 0;
    for (const node of unlinkedNodes) {
      let targetVaultPath = null;
      let relativePath = null;

      for (const sub of subs) {
        if (sub.isFolder) {
          const subDrivePath = sub.drivePath.endsWith('/') ? sub.drivePath : `${sub.drivePath}/`;
          if (node.drivePath && node.drivePath.startsWith(subDrivePath)) {
            relativePath = node.drivePath.slice(subDrivePath.length);
            targetVaultPath = `${sub.vaultPath}${relativePath}`.replace(/\/+/g, '/');
            break;
          }
        } else if (sub.driveId === node.id) {
          relativePath = node.name;
          targetVaultPath = sub.vaultPath;
          break;
        }
      }

      const match = vaultLookup.findMatch({
        targetPath: targetVaultPath,
        drivePath: node.drivePath,
        fileName: node.name,
        size: node.size,
      });

      if (match) {
        this.db.gdriveManifestUpsert({
          driveFileId: node.id,
          drivePath: relativePath || node.drivePath || node.name,
          vaultPath: match.path,
          md5: node.md5Checksum || null,
          sha256: match.sha256,
          size: Number(node.size),
          driveModifiedTime: node.modifiedTime || new Date().toISOString(),
        });
        this.db.gdriveSyncQueueRemove(node.id);
        this.db.gdriveSyncErrorRemove(node.id);
        matchedCount += 1;
      }
    }

    if (matchedCount > 0) {
      this.syncedCount = (this.syncedCount || 0) + matchedCount;
      this.pendingCount = Math.max(0, (this.pendingCount || 0) - matchedCount);
      if (typeof this.onChange === 'function') this.onChange();
    }

    return { ok: true, matchedCount, totalChecked: unlinkedNodes.length };
  }

  isSyncing() {
    return this._syncInProgress;
  }

  async checkConnection() {
    const start = Date.now();
    if (!this.auth?.clientId || !this.auth?.clientSecret) {
      return { ok: false, error: 'Chưa cấu hình Client ID và Client Secret' };
    }
    if (!this.auth?.refreshToken) {
      return { ok: false, error: 'Chưa đăng nhập Google Drive (thiếu Refresh Token)' };
    }

    try {
      const about = await this.api.getAbout();
      const latencyMs = Date.now() - start;
      const email = about?.user?.emailAddress || this.auth.email || '';
      const displayName = about?.user?.displayName || '';
      if (email && typeof this.db?.gdriveTokenSet === 'function') {
        this.db.gdriveTokenSet('email', email);
      }
      if (email && typeof this.db?.gdriveStateSet === 'function') {
        const normalizedEmail = email.trim().toLowerCase();
        const lastEmail = (this.db.gdriveStateGet?.('last_connected_email', '') || '').trim().toLowerCase();
        if (lastEmail && normalizedEmail && lastEmail !== normalizedEmail) {
          console.log(`[GDriveSyncService] Switched Google accounts detected in checkConnection (${lastEmail} -> ${normalizedEmail}). Clearing subscriptions & manifest.`);
          if (typeof this.db?.gdriveSubscriptionsAll === 'function') {
            for (const sub of this.db.gdriveSubscriptionsAll()) {
              this.db.gdriveSubscriptionRemove(sub.driveId);
            }
          }
          this.db?.gdriveManifestClear?.();
          if (typeof this.db?.gdriveCacheNodesClear === 'function') {
            this.db.gdriveCacheNodesClear();
          }
          this.db.gdriveStateSet('last_connected_email', normalizedEmail);
        } else if (!lastEmail && normalizedEmail) {
          this.db.gdriveStateSet('last_connected_email', normalizedEmail);
        }
      }
      this.lastError = null;
      if (this.status === 'error') {
        this.status = 'idle';
      }
      if (typeof this.onChange === 'function') this.onChange();
      return {
        ok: true,
        email,
        displayName,
        storageQuota: about?.storageQuota || null,
        latencyMs,
      };
    } catch (e) {
      const rawMsg = String(e.message || e);
      let error = rawMsg;
      if (isAuthError(e)) {
        error = FRIENDLY_AUTH_ERROR_MSG;
      }
      this.status = 'error';
      this.lastError = error;
      if (this.scanPhase) {
        this.scanPhase = null;
        this.scanInfo = null;
        this._syncInProgress = false;
      }
      if (typeof this._stopActiveWorkersAndClaims === 'function') {
        this._stopActiveWorkersAndClaims();
      }
      if (typeof this.onChange === 'function') this.onChange();
      return { ok: false, error, rawError: rawMsg };
    }
  }

  disconnect({ keepCredentials = true, clearSubscriptions = false } = {}) {
    this._lifecycleGeneration = (this._lifecycleGeneration || 0) + 1;
    this.stopPolling();
    this._activeAbortController?.abort();
    this._pollAbortController?.abort();
    this._queueWorkerRunning = false;
    this._activeWorkers = 0;
    if (this._workerControllers) {
      for (const active_controller of this._workerControllers.values()) {
        active_controller.abort();
      }
      this._workerControllers.clear();
    }
    this._retryController?.abort();
    this.auth?.disconnect?.({ keepCredentials });
    this.db?.gdriveStateSet?.('auth_disconnected', '1');
    if (clearSubscriptions) {
      if (typeof this.db?.gdriveSubscriptionsAll === 'function') {
        for (const sub of this.db.gdriveSubscriptionsAll()) {
          this.db.gdriveSubscriptionRemove(sub.driveId);
        }
      }
      this.db?.gdriveManifestClear?.();
      if (typeof this.db?.gdriveCacheNodesClear === 'function') {
        this.db.gdriveCacheNodesClear();
      }
      this.db?.gdriveStateSet?.('last_connected_email', '');
    }
    this.db?.gdriveSyncQueueClear?.();
    this.db?.gdriveSyncErrorsClear?.();
    this.db?.gdriveStateSet?.('changes_page_token', '');
    this.pendingCount = 0;
    this.currentSyncFile = null;
    this.currentSyncProgress = 0;
    this._syncInProgress = false;
    this.status = 'disconnected';
    this.lastError = null;
    if (typeof this.onChange === 'function') this.onChange();
  }

  dispose() {
    this._disposed = true;
    this._lifecycleGeneration = (this._lifecycleGeneration || 0) + 1;
    this.stopPolling?.();
    this._activeAbortController?.abort();
    this._pollAbortController?.abort();
    this._queueWorkerRunning = false;
    this._activeWorkers = 0;
    if (this._workerControllers) {
      for (const active_controller of this._workerControllers.values()) {
        active_controller.abort();
      }
      this._workerControllers.clear();
    }
    this._retryController?.abort();
    const accountDb = this._getAccountDb();
    this.db?.gdriveSyncQueueReleaseAllRunning?.();
    this._closeSharedDb();
    this.db = accountDb;
    if (this.auth?._active_authorization) this.auth.cancelAuthorization();
    this.auth?.setDb?.(accountDb);
  }
}

// Assign modular methods to GDriveSyncService prototype
Object.assign(
  GDriveSyncService.prototype,
  downloaderMethods,
  uploaderMethods,
  queueWorkerMethods,
  scannerMethods,
);

module.exports = { GDriveSyncService };
