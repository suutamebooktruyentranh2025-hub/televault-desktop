const fs = require('fs');
const path = require('path');
const { UploadGate } = require('./uploadGate');
const { UploadHealthMonitor } = require('./uploadHealthMonitor');
const { bootstrapTelegram } = require('./bootstrap');
const { createInteractiveAuth } = require('./authService');
const { ChannelService } = require('./channelService');
const { resolveChatPhotoPath } = require('./chatPhoto');
const { wrapClientWithFloodRetry, FloodWaitError } = require('./floodRetry');
const { extractTelegramAccountInfo } = require('./telegramUserInfo');
const { openIndexDb } = require('../db/indexDb');
const { TransferQueue } = require('../transfer/transferQueue');
const { VaultService } = require('../vault/vaultService');
const { SharedVaultManager } = require('../vault/sharedVaultManager');
const {
  getSharedVaultIndexDbPath,
  hasSharedVaultIndexEntries,
  migratePrimaryVaultIndexToShared,
} = require('../vault/vaultIndexStore');

const {
  broadcastVaultChanged,
  broadcastTransfersChanged,
  broadcastSharedVaultsChanged,
  broadcastMoveProgress,
} = require('../ipc/vaultHandlers');

class TelegramCoordinator {
  /**
   * @param {{ 
   *   userDataPath: string, 
   *   onUploadDone?: (destPath: string) => void,
   *   onSyncReady?: () => void,
   *   onChange?: () => void,
   *   onAccountInfo?: (info: { name: string, phone: string, username: string, restrictionReason: string | null, isPremium: boolean }) => void,
   * }} opts
   */
  constructor(opts) {
    this.userDataPath = opts.userDataPath;
    this.rootUserDataPath = opts.rootUserDataPath || opts.userDataPath;
    this.onUploadDone = opts.onUploadDone || (() => {});
    this.onSyncReady = opts.onSyncReady || (() => {});
    this.onChange = opts.onChange || (() => {});
    this.onAccountInfo = opts.onAccountInfo || (() => {});
    this.onUploadSuccess = opts.onUploadSuccess || null;
    this.onThrottleDetected = opts.onThrottleDetected || null;
    this.onSharedVaultsDiscovered = opts.onSharedVaultsDiscovered || null;
    this.healthMonitor = opts.healthMonitor || new UploadHealthMonitor();
    this.botUploadPool = opts.botUploadPool || null;
    this.getMainAccountLabel = typeof opts.getMainAccountLabel === 'function' ? opts.getMainAccountLabel : null;

    /** @type {import('tdl').Client | null} */
    this.client = null;
    /** @type {ReturnType<import('../db/indexDb').openIndexDb> | null} */
    this.db = null;
    /** @type {ReturnType<import('../db/indexDb').openIndexDb> | null} */
    this.primaryVaultDb = null;
    /** @type {ReturnType<createInteractiveAuth> | null} */
    this.auth = null;
    /** @type {ChannelService | null} */
    this.channel = null;
    /** @type {VaultService | null} */
    this.vault = null;
    /** @type {TransferQueue | null} */
    this.queue = null;
    this.chatId = null;
    this.primaryChatId = null;
    this.primaryVaultTitle = null;
    this.primaryVaultPhotoPath = null;
    this.activeVaultChatId = null;
    this._activeOwnedVault = null;

    this.authState = 'starting';
    this.authError = null;
    this.authDetail = {};
    this.syncError = null;
    this.scannedCount = 0;
    this.entryCount = 0;
    this.bootError = null;
    /** Seconds remaining for Telegram flood wait; 0 when not waiting. */
    this.floodWaitSec = 0;
    this._booting = false;
    this._syncGen = 0;
    this._loginEpoch = 0;
    this.syncComplete = false;
    /** @type {SharedVaultManager | null} */
    this.sharedVaults = null;
    /** @type {Promise<void>} */
    this._lifecycle = Promise.resolve();
    this._floodInterval = null;
  }

  _initUploadGate(db) {
    const key = 'telegram_upload_wait_until';
    const until = Number(this.db.getSetting(key, '0')) || 0;
    this.uploadGate = new UploadGate({
      until,
      onWait: deadline => {
        if (this.db !== db) return;
        this.setFloodWait(Math.ceil((deadline - Date.now()) / 1000));
        try {
          db.setSetting(key, String(deadline));
        } catch (error) {
          console.warn('[TeleVault] Cannot save Telegram cooldown', error.message);
        }
      },
    });
    if (until > Date.now()) this.setFloodWait(Math.ceil((until - Date.now()) / 1000));
  }

  setFloodWait(waitSec) {
    if (waitSec < this.floodWaitSec) return;
    if (this._floodInterval) {
      clearInterval(this._floodInterval);
      this._floodInterval = null;
    }
    this.floodWaitSec = Math.max(0, waitSec);
    this.onChange();

    if (this.floodWaitSec > 0) {
      const deadline = Date.now() + waitSec * 1000;
      this._floodInterval = setInterval(() => {
        this.floodWaitSec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        this.onChange();
        if (this.floodWaitSec <= 0) {
          this.clearFloodWait();
          if (this.queue?.pausedForFlood) this.queue.resume();
        }
      }, 1000);
    }
  }

  clearFloodWait() {
    if (this._floodInterval) {
      clearInterval(this._floodInterval);
      this._floodInterval = null;
    }
    if (this.floodWaitSec !== 0) {
      this.floodWaitSec = 0;
      this.onChange();
    }
  }

  isActive() {
    return Boolean(this.client) || this._booting;
  }

  /** @param {() => Promise<void>} fn */
  _enqueue(fn) {
    const next = this._lifecycle.then(fn);
    this._lifecycle = next.catch(() => {});
    return next;
  }

  getSnapshot() {
    return {
      authState: this.authState,
      authError: this.authError,
      authDetail: this.authDetail,
      syncError: this.syncError,
      scannedCount: this.scannedCount,
      entryCount: this.entryCount,
      bootError: this.bootError,
      floodWaitSec: this.floodWaitSec,
      booting: this._booting,
      syncComplete: this.syncComplete,
      sharedVaults: this.sharedVaults?.getDiscoveredVaults() || [],
    };
  }

  async checkAccountStatus() {
    if (!this.client || this.authState !== 'ready') {
      return {
        connected: false,
        floodWaitSec: this.floodWaitSec,
        restrictionReason: null,
        isPremium: false,
        canPostMessages: false,
        status: 'disconnected',
      };
    }
    try {
      const me = await this.client.invoke({ _: 'getMe' });
      const restrictionReason = me.restriction_reason || null;
      const isPremium = Boolean(me.is_premium);
      let canPostMessages = true;
      if (this.chatId) {
        try {
          const member = await this.client.invoke({
            _: 'getChatMember',
            chat_id: this.chatId,
            member_id: { _: 'messageSenderUser', user_id: me.id },
          });
          const memberStatus = member?.status?._;
          if (memberStatus === 'chatMemberStatusBanned' || memberStatus === 'chatMemberStatusLeft') {
            canPostMessages = false;
          } else if (memberStatus === 'chatMemberStatusRestricted') {
            canPostMessages = Boolean(member.status.permissions?.can_send_basic_messages !== false);
          }
        } catch {
          // ignore chat member check errors if chat not resolved yet
        }
      }
      return {
        connected: true,
        floodWaitSec: this.floodWaitSec,
        restrictionReason,
        isPremium,
        canPostMessages,
        status: this.floodWaitSec > 0 ? 'flood_wait' : (restrictionReason || !canPostMessages) ? 'restricted' : 'ok',
      };
    } catch (err) {
      return {
        connected: false,
        floodWaitSec: this.floodWaitSec,
        restrictionReason: null,
        isPremium: false,
        canPostMessages: false,
        error: String(err?.message || err),
        status: 'error',
      };
    }
  }

  async shutdown() {
    return this._enqueue(() => this._shutdownInternal());
  }

  async _shutdownInternal() {
    this._loginEpoch += 1;
    this.authError = null;
    this._syncGen += 1;
    this.clearFloodWait();
    this.vault?.cancelJournalResume({ prune: false });
    this.channel?.dispose();
    this.channel = null;
    this.vault = null;
    this.queue = null;
    this.chatId = null;
    this.sharedVaults?.dispose();
    this.sharedVaults = null;
    this._closePrimaryVaultDb();
    const client = this.client;
    this.client = null;
    await this.auth?.close();
    this.auth = null;
    if (client) {
      try {
        await client.close();
      } catch {
        /* ignore */
      }
    }
    this.db?.close();
    this.db = null;
    this.authState = 'starting';
    this.authDetail = {};
    this.scannedCount = 0;
    this.entryCount = 0;
    this.floodWaitSec = 0;
    this.syncComplete = false;
    this.onChange();
  }

  /** @param {Promise<unknown>} loginPromise */
  _trackLoginPromise(loginPromise) {
    const epoch = ++this._loginEpoch;
    loginPromise.catch((e) => {
      if (epoch !== this._loginEpoch) return;
      this.authError = formatAuthError(e);
      this.onChange();
    });
  }

  /**
   * @param {{ apiId: number, apiHash: string }} creds
   */
  async start(creds) {
    return this._enqueue(() => this._bootInternal(creds));
  }

  /**
   * @param {{ apiId: number, apiHash: string }} creds
   */
  async _bootInternal(creds) {
    await this._shutdownInternal();
    this._booting = true;
    this.bootError = null;
    this.authError = null;
    this.syncError = null;
    this.authState = 'starting';
    this.onChange();

    try {
      const boot = await bootstrapTelegram({
        userDataPath: this.userDataPath,
        apiId: creds.apiId,
        apiHash: creds.apiHash,
      });
      this.db = boot.db;
      this._initUploadGate(boot.db);
      this.client = wrapClientWithFloodRetry(boot.client, { uploadGate: this.uploadGate });

      const loginClient = this.client;
      this.auth = createInteractiveAuth(boot.client, (state, detail) => {
        if (this.client !== loginClient) return;
        this.authState = state;
        this.authDetail = detail || this.auth?.authDetail || {};
        if (state === 'ready') {
          void this.client.invoke({
            _: 'setNetworkType',
            type: { _: 'networkTypeWiFi' },
          }).catch((err) => console.warn('[TelegramCoordinator] setNetworkType error:', err?.message || err));
          void this.client.invoke({ _: 'getMe' }).then((me) => {
            if (this.client === loginClient) this.onAccountInfo?.(extractTelegramAccountInfo(me));
          }).catch((err) => console.error('[TelegramCoordinator] getMe error', err));
          this._enqueue(() => this._runSync());
        } else if (state === 'waitPassword' || state.startsWith('wait')) {
          this.syncComplete = false;
        }
        if (state === 'loggedOut') {
          this.scannedCount = 0;
          this.entryCount = 0;
        }
        this.onChange();
      });

      this._booting = false;
      this.onChange();

      this._trackLoginPromise(this.auth.runLogin());
    } catch (e) {
      this._booting = false;
      this.bootError = formatAuthError(e);
      this.onChange();
      throw e;
    }
  }

  async _runSync() {
    const gen = ++this._syncGen;
    this.syncError = null;
    this.syncComplete = false;
    this.scannedCount = 0;
    this.onChange();

    try {
      if (!this.client || !this.db) return;
      console.log(`[TeleVault sync] start (gen=${gen})`);
      
      this.channel?.dispose();
      const resolveCh = new ChannelService(this.client, this.db, {
        hasLocalEntries: (cid) => (
          this.rootUserDataPath && this.rootUserDataPath !== this.userDataPath
            ? hasSharedVaultIndexEntries(this.rootUserDataPath, cid)
            : false
        ),
      });
      let chatId;
      try {
        chatId = await resolveCh.resolveVaultChatId();
        console.log(`[TeleVault sync] resolveVaultChatId -> ${chatId}`);
      } catch (e) {
        throw new Error(`resolveVaultChatId failed: ${e.message}`);
      }
      
      if (gen !== this._syncGen) return;

      // Single Source of Truth: store the primary vault's Telegram channel index in
      // shared-vaults/<chatId>/index.db so owners and shared admins share one index.
      this._closePrimaryVaultDb();
      let primaryDb = this.db;
      if (this.rootUserDataPath && this.rootUserDataPath !== this.userDataPath && chatId) {
        const sharedIndexPath = getSharedVaultIndexDbPath(this.rootUserDataPath, chatId);
        fs.mkdirSync(path.dirname(sharedIndexPath), { recursive: true });
        const sharedDb = openIndexDb(sharedIndexPath);
        try {
          migratePrimaryVaultIndexToShared(this.db, sharedDb, chatId);
        } catch (err) {
          sharedDb.close();
          throw err;
        }
        this.primaryVaultDb = sharedDb;
        primaryDb = sharedDb;
      } else {
        this.primaryVaultDb = this.db;
      }

      const ch = new ChannelService(this.client, primaryDb);
      this.channel = ch;
      await ch.sweepStuckSendingMessages(chatId);
      console.log('[TeleVault sync] sweepStuckSendingMessages done');
      if (gen !== this._syncGen) {
        ch.dispose();
        if (this.channel === ch) this.channel = null;
        this._closePrimaryVaultDb();
        return;
      }

      ch.listenUpdates(chatId);
      primaryDb.deleteTemporaryMessageIds();
      if (gen !== this._syncGen) {
        ch.dispose();
        if (this.channel === ch) this.channel = null;
        this._closePrimaryVaultDb();
        return;
      }

      try {
        const scanned = await ch.scanHistory(chatId, (n) => {
          if (gen !== this._syncGen) return;
          this.scannedCount = n;
          this.onChange();
        });
        console.log(`[TeleVault sync] scanHistory done (${scanned})`);
      } catch (e) {
        ch.dispose();
        if (this.channel === ch) this.channel = null;
        this._closePrimaryVaultDb();
        throw new Error(`scanHistory failed: ${e.message}`);
      }
      
      if (gen !== this._syncGen) {
        ch.dispose();
        if (this.channel === ch) this.channel = null;
        this._closePrimaryVaultDb();
        return;
      }

      this.chatId = chatId;
      this.primaryChatId = chatId;
      this.activeVaultChatId = chatId;
      this._activeOwnedVault = null;
      try {
        const primaryChat = await this.client.invoke({ _: 'getChat', chat_id: chatId });
        this.primaryVaultTitle = primaryChat?.title || 'TeleVault Storage';
        this.primaryVaultPhotoPath = await resolveChatPhotoPath(this.client, primaryChat);
      } catch {
        this.primaryVaultTitle = 'TeleVault Storage';
        this.primaryVaultPhotoPath = null;
      }
      this.queue = new TransferQueue({
        uploadGate: this.uploadGate,
        healthMonitor: this.healthMonitor,
        onUploadSuccess: (info) => this.onUploadSuccess?.(info),
        onThrottleDetected: (info) => this.onThrottleDetected?.(info),
        maxConcurrent: Number(this.db.getSetting('max_concurrent_transfers', '2')),
        onChange: () => {
          this.onChange();
          broadcastTransfersChanged();
        },
      });
      this.vault = new VaultService({
        client: this.client,
        db: primaryDb,
        settingsDb: this.db,
        channel: ch,
        queue: this.queue,
        chatId,
        botUploadPool: this.botUploadPool,
        getMainAccountLabel: this.getMainAccountLabel,
        onUploadDone: this.onUploadDone,
        onChange: () => {
          if (Number(this.activeVaultChatId) === Number(this.primaryChatId)) {
            this.entryCount = primaryDb.listVisibleFileCount();
            broadcastVaultChanged();
          }
          this.onChange();
        },
      });
      try {
        // Local-only: ~1600 remote caption edits would flood Telegram and freeze boot.
        await this.vault.resolveConflictsNow({ syncRemote: false });
        await this.vault.restorePendingTransfers({ autoStart: this.db.getAutoResumeTransfers() });
        console.log('[TeleVault sync] vault init done');
      } catch (e) {
        throw new Error(`vault initialization failed: ${e.message}`);
      }
      broadcastTransfersChanged();
      ch.onChange(() => {
        if (Number(this.activeVaultChatId) === Number(this.primaryChatId)) {
          this.entryCount = primaryDb.listVisibleFileCount();
          broadcastVaultChanged();
        }
        this.onChange();
      });
      ch.onMessageSendSucceeded((oldId, newId) => {
        void this.vault.handleMessageSendSucceeded(oldId, newId);
      });
      ch.onMessageSendFailed((oldId) => {
        this.vault.handleMessageSendFailed(oldId);
      });
      this.entryCount = primaryDb.listVisibleFileCount();

      // Discover shared vaults BEFORE setting syncComplete=true / emitting onChange
      // so GDriveSyncService never starts before shared vaults are known.
      // Bounded with a boot deadline so slow Telegram networks never hang startup.
      try {
        this.sharedVaults = new SharedVaultManager({
          client: this.client,
          ownChatId: chatId,
          userDataPath: this.userDataPath,
          sharedRootPath: this.rootUserDataPath,
          botUploadPool: this.botUploadPool,
          getMainAccountLabel: this.getMainAccountLabel,
          onChange: () => {
            if (gen !== this._syncGen) return;
            this.onSharedVaultsDiscovered?.(this.sharedVaults?.getDiscoveredVaults() || []);
            broadcastSharedVaultsChanged();
            this.onChange();
          },
        });
        let bootDiscoverTimer = null;
        const discoverPromise = this.sharedVaults.discover().catch((e) => {
          console.error('[TeleVault shared-vault discover]', e);
        });
        await Promise.race([
          discoverPromise,
          new Promise((resolve) => {
            bootDiscoverTimer = setTimeout(() => {
              console.warn('[TeleVault shared-vault discover] boot wait timed out; continuing in background');
              resolve();
            }, 12000);
          }),
        ]).finally(() => {
          if (bootDiscoverTimer) clearTimeout(bootDiscoverTimer);
        });
      } catch (e) {
        console.error('[TeleVault shared-vault discover]', e);
      }

      if (gen !== this._syncGen) return;

      this.syncComplete = true;
      console.log(`[TeleVault sync] syncComplete=true (entries=${this.entryCount})`);
      this.onChange();

      if (this.onSyncReady) this.onSyncReady();

      // Resume pending journal operations in background without blocking boot.
      void this._startBackgroundJournalResume(gen);
    } catch (e) {
      if (gen !== this._syncGen) return;
      this.syncError = formatAuthError(e);
      this.syncComplete = false;
      console.error('[TeleVault sync]', e);
      this.onChange();
    }
  }

  async _startBackgroundJournalResume(gen) {
    const journalDb = this.vault?.db || this.primaryVaultDb || this.db;
    if (!this.vault || !journalDb) return;
    const pending = journalDb.journalPending();
    if (!pending || pending.length === 0) return;

    console.log(`[TeleVault] Resuming ${pending.length} pending journal operations in background...`);

    broadcastMoveProgress({
      active: true,
      phase: 'resuming',
      current: 0,
      total: pending.length,
      name: '',
    });

    try {
      const result = await this.vault.resumePendingJournal((progress) => {
        if (gen !== this._syncGen) return;
        broadcastMoveProgress({
          ...progress,
          active: true,
          phase: 'resuming',
        });
      });

      if (gen !== this._syncGen) return;

      broadcastMoveProgress({
        active: false,
        phase: 'resuming',
        completed: Boolean(result?.ok),
        cancelled: Boolean(result?.cancelled),
        current: result?.completed || 0,
        total: result?.total || 0,
        error: result?.error,
        failedPath: result?.failedPath,
      });
      broadcastVaultChanged();
    } catch (e) {
      if (gen !== this._syncGen) return;
      if (e instanceof FloodWaitError || e.name === 'FloodWaitError' || e.code === 429) {
        const waitSec = e.waitSec || 60;
        this.setFloodWait(waitSec);
        console.warn(`[TeleVault] Background journal paused due to Telegram rate limit (FLOOD_WAIT_${waitSec})`);
        broadcastMoveProgress({
          active: false,
          paused: true,
          waitSec,
          phase: 'resuming',
          error: `Telegram tạm giới hạn tốc độ (chờ ${waitSec}s)`,
        });
        return;
      }
      console.warn('[TeleVault background journal resume warning]:', e.message);
      broadcastMoveProgress({
        active: false,
        phase: 'resuming',
        error: String(e.message || e),
      });
    }
  }

  submitPhone(phone) {
    try {
      this.authError = null;
      if (!this.auth) throw new Error('Telegram chưa khởi động xong — vui lòng đợi vài giây.');
      this.auth.submitPhone(phone);
      console.log('[TeleVault] auth.submitPhone successful');
    } catch (e) {
      console.error('[TeleVault] submitPhone error:', e);
      this.authError = formatAuthError(e);
      this.onChange();
    }
  }

  submitCode(code) {
    try {
      this.authError = null;
      if (!this.auth) throw new Error('Telegram chưa khởi động xong — vui lòng đợi vài giây.');
      this.auth.submitCode(code);
    } catch (e) {
      this.authError = formatAuthError(e);
      this.onChange();
    }
  }

  submitEmail(email) {
    try {
      this.authError = null;
      if (!this.auth) throw new Error('Telegram chưa khởi động xong — vui lòng đợi vài giây.');
      this.auth.submitEmail(email);
    } catch (e) {
      this.authError = formatAuthError(e);
      this.onChange();
    }
  }

  submitEmailCode(code) {
    try {
      this.authError = null;
      if (!this.auth) throw new Error('Telegram chưa khởi động xong — vui lòng đợi vài giây.');
      this.auth.submitEmailCode(code);
    } catch (e) {
      this.authError = formatAuthError(e);
      this.onChange();
    }
  }

  submitRegistration(firstName, lastName) {
    try {
      this.authError = null;
      if (!this.auth) throw new Error('Telegram chưa khởi động xong — vui lòng đợi vài giây.');
      this.auth.submitRegistration(firstName, lastName);
    } catch (e) {
      this.authError = formatAuthError(e);
      this.onChange();
    }
  }

  submitPassword(password) {
    try {
      this.authError = null;
      if (!this.auth) throw new Error('Telegram chưa khởi động xong — vui lòng đợi vài giây.');
      this.auth.submitPassword(password);
    } catch (e) {
      this.authError = formatAuthError(e);
      this.onChange();
    }
  }

  getActiveVault() {
    return this._activeOwnedVault?.vault || this.vault;
  }

  getActiveVaultDb() {
    return this._activeOwnedVault?.db || this.primaryVaultDb || this.db;
  }

  getActiveVaultChannel() {
    return this._activeOwnedVault?.channel || this.channel;
  }

  getActiveVaultChatId() {
    return this._activeOwnedVault?.chatId ?? this.chatId;
  }

  async refreshPrimaryVaultInfo() {
    if (!this.client || this.primaryChatId == null) return;
    try {
      const primaryChat = await this.client.invoke({ _: 'getChat', chat_id: this.primaryChatId });
      if (primaryChat?.title) {
        this.primaryVaultTitle = primaryChat.title;
      }
      this.primaryVaultPhotoPath = await resolveChatPhotoPath(this.client, primaryChat);
      broadcastVaultChanged();
      this.onChange();
    } catch {
      // Ignore transient TDLib errors during refresh.
    }
  }

  getSyncTargetChatId() {
    const raw = this.db?.gdriveStateGet?.('sync_target_chat_id', '') || '';
    const trimmed = String(raw).trim();
    if (trimmed) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) return parsed;
    }
    return this.primaryChatId ?? null;
  }

  listOwnedVaults() {
    if (this.primaryChatId == null) return [];
    const effectiveTargetId = this.getSyncTargetChatId();
    const isTarget = (chatId) =>
      effectiveTargetId != null
        ? Number(chatId) === Number(effectiveTargetId)
        : Number(chatId) === Number(this.primaryChatId);
    const primary = {
      chatId: this.primaryChatId,
      title: this.primaryVaultTitle || 'TeleVault Storage',
      photoPath: this.primaryVaultPhotoPath || null,
      isPrimary: isTarget(this.primaryChatId),
      isOwner: true,
      canWrite: true,
    };
    const secondary = (this.sharedVaults?.getDiscoveredVaults() || [])
      .filter((v) => v.isOwner === true && Number(v.chatId) !== Number(this.primaryChatId))
      .map((v) => ({ ...v, isPrimary: isTarget(v.chatId) }));
    return [primary, ...secondary];
  }

  async switchOwnedVault(targetChatId) {
    const id = Number(targetChatId);
    if (!Number.isFinite(id)) throw new Error('Invalid vault chat id');

    if (Number(id) === Number(this.primaryChatId)) {
      this._activeOwnedVault = null;
      this.activeVaultChatId = this.primaryChatId;
      this.entryCount = (this.primaryVaultDb || this.db)?.listVisibleFileCount?.() ?? 0;
      broadcastVaultChanged();
      this.onChange();
      return {
        chatId: this.primaryChatId,
        title: this.primaryVaultTitle || 'TeleVault Storage',
        isPrimary: true,
        isOwner: true,
        canWrite: true,
      };
    }

    if (!this.sharedVaults || !this.queue) throw new Error('not_ready');
    const owned = await this.sharedVaults.ensureOwnedVault(id, {
      queue: this.queue,
      onUploadDone: this.onUploadDone,
      onChange: () => {
        if (Number(this.activeVaultChatId) === id) {
          this.entryCount = owned.db.listVisibleFileCount();
          broadcastVaultChanged();
          this.onChange();
        }
      },
    });
    this._activeOwnedVault = owned;
    this.activeVaultChatId = owned.chatId;
    this.entryCount = owned.db.listVisibleFileCount();
    broadcastVaultChanged();
    this.onChange();
    return {
      chatId: owned.chatId,
      title: owned.title,
      isPrimary: false,
      isOwner: true,
      canWrite: true,
    };
  }

  async createOwnedVault(title) {
    if (!this.sharedVaults || !this.queue) throw new Error('not_ready');
    const created = await this.sharedVaults.createVault(title);
    await this.switchOwnedVault(created.chatId);
    return {
      vault: { ...created, isPrimary: false },
      vaults: this.listOwnedVaults(),
      activeChatId: this.getActiveVaultChatId(),
    };
  }

  _closePrimaryVaultDb() {
    if (this.primaryVaultDb && this.primaryVaultDb !== this.db) {
      try {
        this.primaryVaultDb.close();
      } catch {
        /* ignore */
      }
    }
    this.primaryVaultDb = null;
  }

  async _teardownSessionServices() {
    this._syncGen += 1;
    this.channel?.dispose();
    this.channel = null;
    this.vault = null;
    this.queue = null;
    this.chatId = null;
    this.primaryChatId = null;
    this.primaryVaultTitle = null;
    this.primaryVaultPhotoPath = null;
    this.activeVaultChatId = null;
    this._activeOwnedVault = null;
    this.sharedVaults?.dispose();
    this.sharedVaults = null;
    this._closePrimaryVaultDb();
    this.scannedCount = 0;
    this.entryCount = 0;
    this.syncComplete = false;
    this.syncError = null;
  }

  async _waitForAuthState(states, timeoutMs = 30000) {
    const targets = Array.isArray(states) ? states : [states];
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (targets.includes(this.authState)) return this.authState;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for auth state: ${targets.join(' | ')}`);
  }

  async logOutTelegram(creds) {
    return this._enqueue(async () => {
      this._loginEpoch += 1;
      this._teardownSessionServices();
      this.authError = null;
      this.authDetail = {};

      if (this.auth && this.client) {
        try {
          await this.auth.logOut();
          await this._waitForAuthState(['waitPhone', 'loggedOut']);
        } catch (e) {
          console.error('[TeleVault logout]', e);
        }
      }

      if (this.db) {
        try {
          this.db.close();
          const fs = require('fs');
          const path = require('path');
          const indexPath = path.join(this.userDataPath, 'index.db');
          for (const target of [indexPath, `${indexPath}-wal`, `${indexPath}-shm`]) {
            if (fs.existsSync(target)) fs.unlinkSync(target);
          }
        } catch (e) {
          console.error('[TeleVault] failed to delete index.db', e);
        }
        this.db = null;
      }

      if (creds?.apiId && creds?.apiHash) {
        await this._bootInternal(creds);
        return;
      }
      await this._shutdownInternal();
    });
  }
}

function formatAuthError(e) {
  const s = String(e?.message || e);
  if (s.includes('406') && s.toUpperCase().includes('UPDATE_APP')) {
    return 'TDLib quá cũ — Telegram không cho đăng nhập. Cập nhật prebuilt-tdlib hoặc cài tdlib mới qua Homebrew.';
  }
  return s;
}

module.exports = { TelegramCoordinator };
