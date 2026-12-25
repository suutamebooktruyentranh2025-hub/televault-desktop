const path = require('path');
const fs = require('fs');
const { ChannelService, VAULT_MARKER } = require('../telegram/channelService');
const { resolveChatPhotoPath } = require('../telegram/chatPhoto');
const { openIndexDb } = require('../db/indexDb');
const { VaultService } = require('./vaultService');
const {
  isWritableSupergroupStatus,
  isRemovedSupergroupStatus,
  isCreatorSupergroupStatus,
  isPermanentChatInaccessibleError,
} = require('./sharedVaultPermissions');
const { readListing, buildListing } = require('./listing');
const {
  entryName,
  isDir,
  effectiveTagsForPath,
} = require('@televault/core');

class SharedVaultManager {
  /**
   * @param {{ client: import('tdl').Client, ownChatId: number, userDataPath: string, onChange: () => void }} opts
   */
  constructor(opts) {
    this.client = opts.client;
    this.ownChatId = opts.ownChatId;
    this.userDataPath = opts.userDataPath;
    this.sharedRootPath = opts.sharedRootPath || opts.userDataPath;
    this.botUploadPool = opts.botUploadPool || null;
    this.getMainAccountLabel = typeof opts.getMainAccountLabel === 'function' ? opts.getMainAccountLabel : null;
    this.onChange = opts.onChange;
    /** @type {Array<{ chatId: number, title: string }>} */
    this._vaults = [];
    /** @type {Map<number, { db: ReturnType<typeof openIndexDb>, channel: ChannelService, scanned: boolean, vaultService?: import('./vaultService').VaultService }>} */
    this._instances = new Map();
    this._discoverPromise = null;
    this._disposed = false;
  }

  async discover() {
    if (this._disposed) return [];
    if (this._discoverPromise) return this._discoverPromise;
    this._discoverPromise = (async () => {
      try {
        const from_network = await ChannelService.findAllVaultChannels(this.client, this.ownChatId);
        if (this._disposed) return [];
        const by_id = new Map(from_network.map((vault_item) => [vault_item.chatId, vault_item]));

        const knownOnDisk = new Set(this._listKnownSharedChatIds());
        const candidate_ids = new Set([
          ...from_network.map((vault_item) => vault_item.chatId),
          ...this._vaults.map((vault_item) => vault_item.chatId),
          ...knownOnDisk,
        ]);
        candidate_ids.delete(this.ownChatId);

        for (const chat_id of candidate_ids) {
          if (this._disposed) return [];
          if (by_id.has(chat_id)) continue;
          const verified = await this._verifySharedVaultChat(chat_id);
          if (this._disposed) return [];
          if (verified) by_id.set(chat_id, verified);
        }

        if (this._disposed) return [];
        this._vaults = [...by_id.values()];
        this._saveKnownSharedChatIds(this._vaults.map((vault_item) => vault_item.chatId));
        // Clean up instances for vaults that are no longer discovered or accessible.
        for (const [chatId, inst] of this._instances) {
          if (!by_id.has(chatId)) {
            inst.channel.dispose();
            inst.db.close();
            this._instances.delete(chatId);
          }
        }
        this.onChange();
      } finally {
        this._discoverPromise = null;
      }
    })();
    return this._discoverPromise;
  }

  _knownVaultsManifestPath() {
    if (!this.userDataPath) return null;
    return path.join(this.userDataPath, 'known-shared-vaults.json');
  }

  /**
   * Chat ids previously known to THIS account (manifest + legacy per-account folder).
   * Intentionally never scans `sharedRootPath/shared-vaults/` so other accounts'
   * shared SQLite caches cannot leak into this account's "Shared with me" list.
   */
  _listKnownSharedChatIds() {
    const ids = new Set();
    const manifestPath = this._knownVaultsManifestPath();
    if (manifestPath && fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (Array.isArray(parsed)) {
          for (const raw of parsed) {
            const chatId = Number(raw);
            if (Number.isFinite(chatId) && chatId !== this.ownChatId) {
              ids.add(chatId);
            }
          }
          // Once the manifest exists, treat it as authoritative so pruned ghost vaults
          // are never resurrected from leftover legacy directories on disk.
          return [...ids];
        }
      } catch (err) {
        console.warn('[SharedVaultManager] failed to read known-shared-vaults.json:', err?.message || err);
      }
    }

    if (this.userDataPath) {
      const legacyRoot = path.join(this.userDataPath, 'shared-vaults');
      if (fs.existsSync(legacyRoot)) {
        for (const name of fs.readdirSync(legacyRoot)) {
          const chatId = Number(name);
          if (Number.isFinite(chatId) && chatId !== this.ownChatId) {
            ids.add(chatId);
          }
        }
      }
    }

    return [...ids];
  }

  _saveKnownSharedChatIds(chatIds) {
    const manifestPath = this._knownVaultsManifestPath();
    if (!manifestPath) return;
    try {
      const normalized = [...new Set(
        (Array.isArray(chatIds) ? chatIds : [])
          .map(Number)
          .filter((id) => Number.isFinite(id) && id !== this.ownChatId),
      )];
      fs.mkdirSync(this.userDataPath, { recursive: true });
      fs.writeFileSync(manifestPath, JSON.stringify(normalized, null, 2), 'utf8');
    } catch (err) {
      console.warn('[SharedVaultManager] failed to save known-shared-vaults.json:', err?.message || err);
    }
  }

  /**
   * Re-validate a known chat id (disk cache / prior discover) when getChats omitted it.
   * @param {number} chatId
   * @returns {Promise<{ chatId: number, title: string, canWrite?: boolean } | null>}
   */
  async _verifySharedVaultChat(chatId) {
    const previous = this._vaults.find((vault_item) => vault_item.chatId === chatId) || null;
    try {
      const chat = await this.client.invoke({ _: 'getChat', chat_id: chatId });
      const type = chat?.type;
      if (type?._ !== 'chatTypeSupergroup' || !type.is_channel) {
        return previous && { ...previous, canWrite: false };
      }
      const full = await this.client.invoke({
        _: 'getSupergroupFullInfo',
        supergroup_id: type.supergroup_id,
      });
      let canWrite = false;
      let isOwner = previous?.isOwner === true;
      try {
        const sg = await this.client.invoke({
          _: 'getSupergroup',
          supergroup_id: type.supergroup_id,
        });
        if (sg?.status) {
          if (isRemovedSupergroupStatus(sg.status)) {
            return null;
          }
          canWrite = isWritableSupergroupStatus(sg.status);
          isOwner = isCreatorSupergroupStatus(sg.status);
        }
      } catch {
        // Keep discovery available while write permissions are unknown.
      }
      const description = String(full?.description || '');
      const title = String(chat.title || '');
      const photoPath = (await resolveChatPhotoPath(this.client, chat)) ?? previous?.photoPath ?? null;
      const marker = '#televault-v1';
      if (description.includes(marker) || title.includes(marker)) {
        return { chatId, title: chat.title || previous?.title || `Vault ${chatId}`, canWrite, isOwner, photoPath };
      }
      // Still treat as shared vault if we already have a local index for it.
      if (previous || this._listKnownSharedChatIds().includes(chatId)) {
        return { chatId, title: chat.title || previous?.title || `Vault ${chatId}`, canWrite, isOwner, photoPath };
      }
      return null;
    } catch (err) {
      if (isPermanentChatInaccessibleError(err)) {
        return null;
      }
      if (previous) return { ...previous, canWrite: false, isOwner: previous.isOwner === true, photoPath: previous.photoPath ?? null };
      if (this._listKnownSharedChatIds().includes(chatId)) {
        return { chatId, title: `Vault ${chatId}`, canWrite: false, isOwner: false, photoPath: null };
      }
      return null;
    }
  }

  canWriteVault(chatId) {
    const id = Number(chatId);
    const match = this._vaults.find((v) => Number(v.chatId) === id);
    return match?.canWrite === true;
  }

  /**
   * Create a new Telegram channel marked with VAULT_MARKER and register it immediately.
   * @param {string} title
   * @returns {Promise<{ chatId: number, title: string, canWrite: boolean }>}
   */
  async createVault(title) {
    const trimmed = typeof title === 'string' ? title.trim() : '';
    if (!trimmed) {
      throw new Error('Vault name is required');
    }
    if (trimmed.length > 128) {
      throw new Error('Vault name must be 128 characters or fewer');
    }

    const chat = await this.client.invoke({
      _: 'createNewSupergroupChat',
      title: trimmed,
      is_channel: true,
      description: `Kho file TeleVault — không xoá kênh này. ${VAULT_MARKER}`,
    });

    const chatId = Number(chat?.id);
    if (!Number.isFinite(chatId)) {
      throw new Error('Telegram did not return a valid channel id');
    }

    const vault = { chatId, title: String(chat.title || trimmed), canWrite: true, isOwner: true, photoPath: null };
    const existingIdx = this._vaults.findIndex((v) => Number(v.chatId) === chatId);
    if (existingIdx >= 0) {
      this._vaults[existingIdx] = vault;
    } else {
      this._vaults.push(vault);
    }
    this._saveKnownSharedChatIds(this._vaults.map((v) => v.chatId));
    this.onChange();
    return vault;
  }

  getDiscoveredVaults() {
    return this._vaults.map((v) => ({ ...v }));
  }

  /** @param {number} chatId */
  _ensureInstance(chatId) {
    if (this.ownChatId != null && Number(chatId) === Number(this.ownChatId)) {
      throw new Error('Cannot open primary owned vault as a shared vault instance');
    }
    if (this._instances.has(chatId)) return this._instances.get(chatId);
    const dir = path.join(this.sharedRootPath, 'shared-vaults', String(chatId));
    fs.mkdirSync(dir, { recursive: true });
    const dbPath = path.join(dir, 'index.db');
    if (this.sharedRootPath !== this.userDataPath && !fs.existsSync(dbPath)) {
      const legacyDir = path.join(this.userDataPath, 'shared-vaults', String(chatId));
      const legacyDbPath = path.join(legacyDir, 'index.db');
      if (fs.existsSync(legacyDbPath)) {
        try {
          fs.copyFileSync(legacyDbPath, dbPath);
          for (const suffix of ['-wal', '-shm']) {
            if (fs.existsSync(legacyDbPath + suffix)) {
              fs.copyFileSync(legacyDbPath + suffix, dbPath + suffix);
            }
          }
        } catch (err) {
          console.warn('[SharedVaultManager] legacy index migration warning:', err?.message || err);
        }
      }
    }
    const db = openIndexDb(dbPath);
    const channel = new ChannelService(this.client, db);
    const inst = { db, channel, scanned: false };
    this._instances.set(chatId, inst);
    return inst;
  }

  /** @param {number} chatId */
  async scanVault(chatId) {
    const inst = this._ensureInstance(chatId);
    if (inst.scanned) return;
    inst.channel.listenUpdates(chatId);
    await inst.channel.scanHistory(chatId);
    inst.scanned = true;
    inst.channel.onChange(() => this.onChange());
    this.onChange();
  }

  /**
   * Force a full Telegram history rescan into the shared vault index
   * (ignores session scanned flag and incremental last_message_id shortcut).
   * @param {number} chatId
   * @param {(n: number) => void} [onProgress]
   * @returns {Promise<number>} messages scanned
   */
  async forceRescanVault(chatId, onProgress, opts = {}) {
    const inst = this._ensureInstance(chatId);
    inst.scanned = false;
    inst.channel.listenUpdates(chatId);
    const scanned = await inst.channel.scanHistory(chatId, onProgress, { forceFull: true, ...opts });
    inst.scanned = true;
    inst.channel.onChange(() => this.onChange());
    this.onChange();
    return scanned;
  }

  /**
   * @param {number} chatId
   * @param {string} folder
   * @param {string} sortField
   * @param {string} sortDirection
   */
  getFiles(chatId, folderPath) {
    const inst = this._instances.get(chatId) || this._ensureInstance(chatId);
    if (!inst) return [];
    const { filesInVaultFolder } = require('./fileExport');
    return filesInVaultFolder(inst.db.getAll(), folderPath);
  }

  getListing(chatId, folder = '/', sortField = 'name', sortDirection = 'asc', version, page, resolveCachedCover) {
    const inst = this.getInstance(chatId);
    if (!inst) return { ok: false, error: 'not_found', folders: [], files: [] };
    const options = { chatId, folder, sortField, sortDirection, version, page, resolveCachedCover };
    return readListing(inst.db, 'folders', options, () => buildListing(inst.db, options));
  }

  /**
   * @param {number} chatId
   * @param {string} query
   */
  async search(chatId, query, { cursor, ignoredFormats, isCancelled } = {}) {
    const inst = this._instances.get(chatId) || this._ensureInstance(chatId);
    if (!inst) return { ok: false, files: [] };
    const folderTags = inst.db.folderTagsIndex();
    const result = await inst.db.searchPage({ query, cursor, ignoredFormats, folderTags, isCancelled });
    if (result.cancelled || isCancelled?.()) return { ok: false, cancelled: true, files: [] };
    const files = result.files.map((e) => ({
      messageId: e.messageId,
      path: e.path,
      name: entryName(e),
      size: e.size,
      sha256: e.sha256,
      mtime: e.mtime.toISOString(),
      tags: effectiveTagsForPath(e.path, folderTags),
      localPath: null,
      isDir: isDir(e),
    }));
    return { ok: true, files, nextCursor: result.nextCursor };
  }

  /** @param {number} chatId */
  getStats(chatId) {
    const inst = this._instances.get(chatId) || this._ensureInstance(chatId);
    if (!inst) return { ok: false, count: 0 };
    return { ok: true, count: inst.db.listVisibleFileCount() };
  }

  getInstance(chatId) {
    const numeric_id = Number(chatId);
    if (!Number.isFinite(numeric_id)) return null;
    return this._instances.get(numeric_id) || this._ensureInstance(numeric_id);
  }

  /**
   * Build (or reuse) a VaultService that uploads into a shared vault channel.
   * Used by GDrive sync when the user selects a non-personal sync target.
   * @param {number|string} chatId
   * @param {{ queue: import('../transfer/transferQueue').TransferQueue, onChange?: () => void }} deps
   */
  async ensureUploadVault(chatId, deps) {
    const numeric_id = typeof chatId === 'number' ? chatId : Number(chatId);
    if (!Number.isFinite(numeric_id)) throw new Error('Invalid shared vault chat id');

    if (!this._vaults.some((vault_item) => vault_item.chatId === numeric_id)) {
      await this.discover();
    }
    if (!this._vaults.some((vault_item) => vault_item.chatId === numeric_id)) {
      // Direct verification attempt: The chat might exist in Telegram but was not in the first 200 getChats
      const direct = await this._verifySharedVaultChat(numeric_id);
      if (direct) {
        if (!this._vaults.some((v) => v.chatId === direct.chatId)) {
          this._vaults.push(direct);
          this._saveKnownSharedChatIds(this._vaults.map((v) => v.chatId));
        }
        this.onChange();
      }
    }
    if (!this._vaults.some((vault_item) => vault_item.chatId === numeric_id)) {
      throw new Error('Shared vault not found or inaccessible');
    }
    const verified = await this._verifySharedVaultChat(numeric_id);
    if (verified?.canWrite !== true) {
      throw new Error('Shared vault write permission could not be confirmed');
    }
    this._vaults = this._vaults.map((vault) => vault.chatId === numeric_id ? verified : vault);
    if (!deps?.queue) throw new Error('Transfer queue required for shared vault upload');

    await this.scanVault(numeric_id);
    const inst = this._instances.get(numeric_id);
    if (!inst) throw new Error('Shared vault instance missing');

    if (!inst.vaultService) {
      inst.vaultService = new VaultService({
        client: this.client,
        db: inst.db,
        channel: inst.channel,
        queue: deps.queue,
        chatId: numeric_id,
        botUploadPool: this.botUploadPool,
        getMainAccountLabel: this.getMainAccountLabel,
        isSharedVault: true,
        onChange: deps.onChange || this.onChange,
      });
    } else {
      inst.vaultService.queue = deps.queue;
      inst.vaultService.botUploadPool = this.botUploadPool;
      inst.vaultService.getMainAccountLabel = this.getMainAccountLabel;
      inst.vaultService.isSharedVault = true;
      if (deps.onChange) inst.vaultService.onChange = deps.onChange;
    }
    return inst.vaultService;
  }

  /**
   * Build (or reuse) a full read/write VaultService for a vault owned by this account.
   * @param {number|string} chatId
   * @param {{ queue: import('../transfer/transferQueue').TransferQueue, onChange?: () => void, onUploadDone?: Function }} deps
   */
  async ensureOwnedVault(chatId, deps) {
    const numeric_id = typeof chatId === 'number' ? chatId : Number(chatId);
    if (!Number.isFinite(numeric_id)) throw new Error('Invalid owned vault chat id');

    let match = this._vaults.find((v) => Number(v.chatId) === numeric_id) || null;
    if (!match) {
      await this.discover();
      match = this._vaults.find((v) => Number(v.chatId) === numeric_id) || null;
    }
    if (!match) {
      const direct = await this._verifySharedVaultChat(numeric_id);
      if (direct) {
        const idx = this._vaults.findIndex((v) => Number(v.chatId) === numeric_id);
        if (idx >= 0) this._vaults[idx] = direct;
        else this._vaults.push(direct);
        this._saveKnownSharedChatIds(this._vaults.map((v) => v.chatId));
        this.onChange();
        match = direct;
      }
    }
    if (!match || match.isOwner !== true) {
      throw new Error('Owned vault not found or not owned by this account');
    }
    if (!deps?.queue) throw new Error('Transfer queue required for owned vault');

    await this.scanVault(numeric_id);
    const inst = this._instances.get(numeric_id);
    if (!inst) throw new Error('Owned vault instance missing');

    if (!inst.vaultService) {
      inst.vaultService = new VaultService({
        client: this.client,
        db: inst.db,
        channel: inst.channel,
        queue: deps.queue,
        chatId: numeric_id,
        botUploadPool: this.botUploadPool,
        getMainAccountLabel: this.getMainAccountLabel,
        isSharedVault: false,
        onUploadDone: deps.onUploadDone,
        onChange: deps.onChange || this.onChange,
      });
    } else {
      inst.vaultService.queue = deps.queue;
      inst.vaultService.botUploadPool = this.botUploadPool;
      inst.vaultService.getMainAccountLabel = this.getMainAccountLabel;
      inst.vaultService.isSharedVault = false;
      if (deps.onUploadDone) inst.vaultService.onUploadDone = deps.onUploadDone;
      if (deps.onChange) inst.vaultService.onChange = deps.onChange;
    }

    inst.channel.onMessageSendSucceeded((oldId, newId) => {
      void inst.vaultService.handleMessageSendSucceeded(oldId, newId);
    });
    inst.channel.onMessageSendFailed((oldId) => {
      inst.vaultService.handleMessageSendFailed(oldId);
    });

    return {
      chatId: numeric_id,
      title: match.title,
      db: inst.db,
      channel: inst.channel,
      vault: inst.vaultService,
    };
  }

  /** @param {number} chatId */
  getVaultTitle(chatId) {
    const hit = this._vaults.find((vault_item) => vault_item.chatId === Number(chatId));
    return hit?.title || null;
  }

  /**
   * Returns the entry info so the caller can download via TDLib directly.
   * @param {number} chatId
   * @param {number} messageId
   */
  getDownloadInfo(chatId, messageId) {
    const inst = this._instances.get(chatId);
    if (!inst) return null;
    const entry = inst.db.getByMessageId(messageId);
    if (!entry) return null;
    return { entry, chatId };
  }

  dispose() {
    this._disposed = true;
    for (const [, inst] of this._instances) {
      inst.channel.dispose();
      inst.db.close();
    }
    this._instances.clear();
    this._vaults = [];
  }
}

module.exports = { SharedVaultManager, isWritableSupergroupStatus, isRemovedSupergroupStatus };
