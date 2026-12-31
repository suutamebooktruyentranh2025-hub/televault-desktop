const { withReadDeadline } = require('../readDeadline');
const { parseFloodWaitSeconds } = require('../telegram/floodRetry');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { encryptFile, DEFAULT_CHUNK_SIZE: TVENC_DEFAULT_CHUNK_SIZE, zeroize } = require('../crypto/tvencFormat');
const {
  encodeCaption,
  encodePartCaption,
  decodeCaption,
  dirMarker,
  copyEntry,
  isDir,
  K_TRASH_FOLDER,
  isTrashFolder,
  isInTrash,
  pathInTrash,
  pathFromTrash,
  uniqueVaultPath,
  planFolderRename,
  planFolderDelete,
  planTagRename,
  planTagDelete,
  resolvePathConflicts,
  normalizeFolderTags,
  entryName,
} = require('@televault/core');
const { inputMessageDocument, shouldDisableContentTypeDetection } = require('../telegram/tdApiBuilders');
const { TransferTask } = require('../transfer/transferQueue');
const { sha256Stream } = require('./streamHash');
const { withHashLock } = require('./hashSemaphore');
const { needsSplit } = require('./splitPlanner');
const { runMultiPartUpload } = require('./multiPartUpload');
const { runMultiPartDownload } = require('./multiPartDownload');
const { evictCacheIfNeeded } = require('./cacheEvictor');

function validateUploadPath(destPath) {
  if (/\uFFFD|[\uD800-\uDFFF]/u.test(destPath)) {
    throw new Error('Tên tệp hoặc thư mục bị lỗi Unicode. Hãy sửa tên trước khi tải lên.');
  }
}

function normalizeTvencDestPath(destVirtualPath) {
  const normalized = String(destVirtualPath || '').replace(/\\/g, '/');
  const withoutSuffix = normalized.toLowerCase().endsWith('.tvenc')
    ? normalized.slice(0, normalized.length - '.tvenc'.length)
    : normalized;
  const origName = withoutSuffix.slice(withoutSuffix.lastIndexOf('/') + 1);
  const dot = origName.lastIndexOf('.');
  const origExt = dot > 0 && dot < origName.length - 1
    ? origName.slice(dot + 1).toLowerCase()
    : '';
  return {
    vaultPath: `${withoutSuffix}.tvenc`,
    origExt,
    origName,
  };
}

function mimeTypeForExtension(ext) {
  switch (String(ext || '').toLowerCase()) {
    case 'mp4':
    case 'm4v':
      return 'video/mp4';
    case 'mkv':
      return 'video/x-matroska';
    case 'mov':
      return 'video/quicktime';
    case 'webm':
      return 'video/webm';
    case 'avi':
      return 'video/x-msvideo';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'flac':
      return 'audio/flac';
    case 'ogg':
      return 'audio/ogg';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'pdf':
      return 'application/pdf';
    case 'epub':
      return 'application/epub+zip';
    case 'cbz':
      return 'application/vnd.comicbook+zip';
    case 'zip':
      return 'application/zip';
    case 'txt':
      return 'text/plain';
    case 'md':
      return 'text/markdown';
    case 'json':
      return 'application/json';
    default:
      return 'application/octet-stream';
  }
}

/** Stall timeout ported from TeleVault-elpideus upload.py */
const STALL_TIMEOUT_MS = 120 * 1000;

class FolderMoveException extends Error {
  /** @param {'intoDescendant'} reason */
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

function isMessageNotFoundError(e) {
  if (!e) return false;
  const code = e?.code;
  const msg = String(e?.message || e || '').toLowerCase();
  return (
    code === 404 ||
    (code === 400 && (msg.includes('not found') || msg.includes('message_id_invalid') || msg.includes('message_deleted'))) ||
    msg.includes('message not found') ||
    msg.includes('message_id_invalid') ||
    msg.includes('message deleted') ||
    msg.includes('message_deleted')
  );
}

function isLegacyGDriveTempUpload(p) {
  if (!p || p.kind !== 'upload' || !p.localPath) return false;
  const normalized = String(p.localPath).replaceAll('\\', '/');
  if (normalized.includes('/gdrive-sync/')) return true;
  const localBase = path.basename(String(p.localPath));
  const destBase = path.basename(String(p.destPath || ''));
  if (!destBase) return false;
  return /^[A-Za-z0-9_-]{20,}_/.test(localBase) && localBase.endsWith(`_${destBase}`);
}

function isBotAccessError(e) {
  if (!e) return false;
  const code = Number(e?.code);
  const msg = String(e?.message || e || '').toLowerCase();
  return (
    code === 403 ||
    msg.includes('chat_write_forbidden') ||
    msg.includes('not enough rights') ||
    msg.includes('have enough rights') ||
    msg.includes('chat not found') ||
    msg.includes('channel_invalid') ||
    msg.includes('forbidden')
  );
}

class VaultService {
  /**
   * @param {{ client: import('tdl').Client, db: import('../db/indexDb').ReturnType<import('../db/indexDb').openIndexDb>, channel: import('../telegram/channelService').ChannelService, queue: import('../transfer/transferQueue').TransferQueue, chatId: number, onChange?: () => void, botUploadPool?: import('../telegram/botUploadPool').BotUploadPool | null, isSharedVault?: boolean }} opts
   */
  constructor({ client, db, settingsDb = null, channel, queue, chatId, onChange, onUploadDone, editPacingMs, botUploadPool = null, isSharedVault = false, getMainAccountLabel = null }) {
    this.client = client;
    this.db = db;
    this.settingsDb = settingsDb || db;
    this.channel = channel;
    this.queue = queue;
    this.chatId = chatId;
    this.botUploadPool = botUploadPool;
    this.isSharedVault = Boolean(isSharedVault);
    this.getMainAccountLabel = typeof getMainAccountLabel === 'function' ? getMainAccountLabel : null;
    this.onChange = onChange || (() => {});
    this.onUploadDone = onUploadDone || null;
    const handleStatus = (task) => {
      if (task?.metadata?.targetChatId != null && Number(task.metadata.targetChatId) !== Number(this.chatId)) {
        return;
      }
      this._onTransferStatusChange(task);
      if (
        task.kind === 'upload' &&
        task.status === 'done' &&
        task.destPath &&
        typeof this.onUploadDone === 'function'
      ) {
        void this.onUploadDone(task.destPath);
      }
    };
    if (typeof this.queue?.addStatusListener === 'function') {
      if (this._unsubQueueStatus) this._unsubQueueStatus();
      this._unsubQueueStatus = this.queue.addStatusListener(handleStatus);
    } else if (this.queue) {
      this.queue.onStatusChange = handleStatus;
    }
    /** @type {Set<number>} */
    this._pendingTrashTempIds = new Set();
    /** @type {AbortController | null} */
    this._activeJournalController = null;
    this._ephemeralTaskSeq = 0;
    this.editPacingMs = editPacingMs !== undefined
      ? editPacingMs
      : (process.env.NODE_ENV === 'test' ? 0 : 2500);
    this._lastEditTime = 0;
  }

  async handleMessageSendSucceeded(oldId, newId) {
    if (!this._pendingTrashTempIds.has(oldId)) return;
    this._pendingTrashTempIds.delete(oldId);
    if (newId > 0) await this.trashEntries([newId]);
  }

  handleMessageSendFailed(oldId) {
    this._pendingTrashTempIds.delete(oldId);
  }

  _onTransferStatusChange(task) {
    const pid = task.persistId;
    if (pid == null) return;
    if (task.status === 'done' || task.status === 'cancelled') this.db.transferRemove(pid);
    else if (task.status === 'failed') {
      this.db.transferUpdate(pid, {
        status: task.status,
        error: task.error ? String(task.error.message || task.error) : null,
      });
    } else if (task.status === 'running') {
      this.db.transferUpdate(pid, { status: 'running' });
    }
  }

  _tdId(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string') return Number.parseInt(v, 10) || -1;
    return -1;
  }

  async _paceEdit(signal) {
    if (!this.editPacingMs || this.editPacingMs <= 0) return;
    const now = Date.now();
    const elapsed = now - this._lastEditTime;
    if (elapsed < this.editPacingMs && this._lastEditTime > 0) {
      const waitMs = this.editPacingMs - elapsed;
      await new Promise((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', finish);
          resolve();
        };
        const timer = setTimeout(finish, waitMs);
        signal?.addEventListener('abort', finish, { once: true });
      });
    }
    this._lastEditTime = Date.now();
  }

  async _editCaption(messageId, caption, signal) {
    if (!messageId || messageId <= 0) return;
    await this._paceEdit(signal);
    if (signal?.aborted) return false;
    await this.client.invoke({
      _: 'editMessageCaption',
      chat_id: this.chatId,
      message_id: messageId,
      caption: { _: 'formattedText', text: caption },
    });
  }

  async _editMessageText(messageId, text, signal) {
    if (!messageId || messageId <= 0) return;
    await this._paceEdit(signal);
    if (signal?.aborted) return false;
    await this.client.invoke({
      _: 'editMessageText',
      chat_id: this.chatId,
      message_id: messageId,
      input_message_content: {
        _: 'inputMessageText',
        text: { _: 'formattedText', text },
      },
    });
  }

  async _editWithRecovery(messageId, edit, signal) {
    try {
      return await edit();
    } catch (error) {
      if (!isMessageNotFoundError(error)) throw error;
    }

    if (signal?.aborted) return false;
    const target = { chat_id: this.chatId, message_id: messageId };
    const read = method => {
      const invoke = () => this.client.invoke({ _: method, ...target });
      return signal ? withReadDeadline(invoke, signal) : invoke();
    };
    let message;
    try {
      message = await read('getMessage');
    } catch (error) {
      if (isMessageNotFoundError(error)) {
        throw Object.assign(new Error('move_telegram_message_missing'), { code: 404 });
      }
      throw error;
    }

    if (message?.id !== messageId || message?.chat_id !== this.chatId) {
      throw Object.assign(new Error('move_telegram_message_missing'), { code: 404 });
    }
    if (signal?.aborted) return false;
    const properties = await read('getMessageProperties');
    if (signal?.aborted) return false;
    if (properties?.can_be_edited === false) {
      throw Object.assign(new Error('move_telegram_not_editable'), { code: 403 });
    }
    if (properties?.can_be_edited !== true) {
      throw Object.assign(new Error('move_telegram_edit_unavailable'), { code: 400 });
    }
    try {
      return await edit();
    } catch (error) {
      if (isMessageNotFoundError(error)) {
        throw Object.assign(new Error('move_telegram_edit_unavailable'), { code: 400 });
      }
      throw error;
    }
  }

  /** @param {import('@televault/core').VaultEntry} entry */
  async _syncEntryMetadata(entry, signal) {
    if (!entry || !entry.messageId || entry.messageId <= 0) return;
    const payload = encodeCaption(entry);
    return isDir(entry)
      ? this._editMessageText(entry.messageId, payload, signal)
      : this._editCaption(entry.messageId, payload, signal);
  }

  async verifyVersion(entry, signal) {
    const message = await this.client.invoke({ _: 'getMessage', chat_id: this.chatId, message_id: entry.messageId });
    const remote = this.channel.entryFromMessage(message);
    if (!remote || encodeCaption(remote) !== encodeCaption(entry)) throw new Error('rename_source_changed');
    // The first message only describes the remaining parts. Verify their
    // attachment and ownership before displacing a live file or deleting IDs.
    for (const [index, part] of (entry.parts || []).entries()) {
      signal?.throwIfAborted();
      const piece = index === 0 ? message : await this.client.invoke({
        _: 'getMessage', chat_id: this.chatId, message_id: part.messageId,
      });
      const content = piece?.content;
      if (content?._ !== 'messageDocument' || Number(content.document?.document?.size) !== part.size
          || (index === 0 ? part.messageId !== entry.messageId
            : content.caption?.text !== encodePartCaption(entry.messageId, index))) {
        throw new Error('archive_upload_incomplete');
      }
    }
  }

  async renameFile(messageId, newPath, expected = null) {
    const entries = expected && this.db.getEntriesByPath
      ? [...this.db.getEntriesByPath(expected.vaultPath), ...this.db.getEntriesByPath(newPath)]
      : this.db.getAll();
    const entry = entries.find((e) => e.messageId === messageId);
    if (!entry || (expected && (entry.path !== expected.vaultPath || entry.sha256 !== expected.sha256))) {
      throw new Error('rename_source_missing');
    }
    if (entry.path === newPath) return false;
    if (entries.some((other) => other.path === newPath)) throw new Error('rename_target_exists');
    if (expected?.signal) {
      await withReadDeadline(signal => this.verifyVersion(entry, signal), expected.signal);
      expected.signal.throwIfAborted();
    } else if (expected) {
      await this.verifyVersion(entry);
    }
    if (this.db.getEntriesByPath?.(newPath).length) throw new Error('rename_target_exists');
    const updated = copyEntry(entry, { path: newPath });
    const signal = expected?.signal;
    const edited = await this._editWithRecovery(messageId, () => this._syncEntryMetadata(updated, signal), signal);
    if (edited === false) {
      signal?.throwIfAborted();
      return false;
    }
    this.db.upsert(updated);
    this.onChange();
    return true;
  }

  async ensureFolderMarker(folderPath, tags) {
    const existing = this.db.getAll().find((e) => isDir(e) && e.path === folderPath);
    if (existing) return existing;
    const normalized = normalizeFolderTags(tags);
    if (normalized.length === 0) return null;
    const marker = dirMarker({ messageId: 0, path: folderPath, tags: normalized });
    await this.client.invoke({
      _: 'sendMessage',
      chat_id: this.chatId,
      input_message_content: {
        _: 'inputMessageText',
        text: { _: 'formattedText', text: encodeCaption(marker) },
      },
    });
    return null;
  }

  async setFolderTags(folderPath, tags) {
    const normalized = normalizeFolderTags(tags);
    this.db.setFolderTags(folderPath, normalized);
    const marker = this.db.getAll().find((e) => isDir(e) && e.path === folderPath);
    if (marker) {
      const updated = copyEntry(marker, { tags: normalized });
      await this._syncEntryMetadata(updated);
      this.db.upsert(updated);
    } else if (normalized.length > 0) {
      await this.ensureFolderMarker(folderPath, normalized);
    }
    this.onChange();
  }

  _telegramIdsForEntry(entry) {
    const ids = [entry.messageId];
    if (Array.isArray(entry.parts)) {
      for (const part of entry.parts) {
        if (part?.messageId > 0 && !ids.includes(part.messageId)) {
          ids.push(part.messageId);
        }
      }
    }
    return ids;
  }

  async deleteEntries(messageIds, onProgress) {
    if (!messageIds || messageIds.length === 0) {
      return { ok: true, deletedCount: 0, failedCount: 0, deletedIds: [], failedIds: [], error: null };
    }

    const all = this.db.getByMessageId ? [] : this.db.getAll();
    const entryMap = new Map();
    for (const e of all) {
      entryMap.set(e.messageId, e);
    }

    // Map each messageId to its required Telegram IDs (including multipart pieces)
    const items = messageIds.map((id) => {
      const entry = entryMap.get(id) || this.db.getByMessageId?.(id);
      const tgIds = entry ? this._telegramIdsForEntry(entry) : [id];
      return { entryId: id, telegramIds: tgIds };
    });

    // Chunk into batches with at most CHUNK_SIZE Telegram IDs (staying well under Telegram's 100 limit)
    const CHUNK_SIZE = 50;
    /** @type {Array<{ entryIds: number[], telegramIds: number[] }>} */
    const chunks = [];
    let curEntryIds = [];
    let curTgIds = [];

    for (const item of items) {
      if (curTgIds.length + item.telegramIds.length > CHUNK_SIZE && curTgIds.length > 0) {
        chunks.push({ entryIds: curEntryIds, telegramIds: [...new Set(curTgIds)] });
        curEntryIds = [];
        curTgIds = [];
      }
      curEntryIds.push(item.entryId);
      curTgIds.push(...item.telegramIds);
    }
    if (curEntryIds.length > 0) {
      chunks.push({ entryIds: curEntryIds, telegramIds: [...new Set(curTgIds)] });
    }

    const total = messageIds.length;
    const deletedIds = [];
    const failedIds = [];
    const errors = [];

    onProgress?.({
      done: 0,
      total,
      percent: 0,
    });

    for (const chunk of chunks) {
      const journalId = this.db.journalAdd('deleteBatch', {
        messageIds: chunk.entryIds,
        telegramIds: chunk.telegramIds,
      });

      try {
        if (chunk.telegramIds.length > 0) {
          await this.client.invoke({
            _: 'deleteMessages',
            chat_id: this.chatId,
            message_ids: chunk.telegramIds,
            revoke: true,
          });
        }
        for (const id of chunk.entryIds) {
          this.db.delete(id);
          deletedIds.push(id);
        }
        this.db.journalRemove(journalId);
      } catch (err) {
        this.db.journalRemove(journalId);
        const errMsg = String(err?.message || err || 'Delete error');
        errors.push(errMsg);
        failedIds.push(...chunk.entryIds);
      }

      onProgress?.({
        done: deletedIds.length,
        total,
        percent: total > 0 ? Math.round((deletedIds.length / total) * 100) : 100,
      });
    }

    if (deletedIds.length > 0) {
      this.onChange();
    }

    return {
      ok: failedIds.length === 0,
      deletedCount: deletedIds.length,
      failedCount: failedIds.length,
      deletedIds,
      failedIds,
      error: errors.length > 0 ? errors.join('; ') : null,
    };
  }

  async ensureTrashFolder() {
    const all = this.db.getAll();
    if (all.some((e) => isDir(e) && e.path === K_TRASH_FOLDER)) return;
    await this.createFolder(K_TRASH_FOLDER);
  }

  async trashEntries(messageIds, onProgress) {
    if (messageIds.length === 0) return;
    await this.ensureTrashFolder();
    const all = this.db.getAll();
    const paths = all.map((e) => e.path);
    const total = messageIds.length;
    let done = 0;
    onProgress?.({ done: 0, total, percent: 0 });
    for (const id of messageIds) {
      const entry = all.find((e) => e.messageId === id);
      if (!entry || isTrashFolder(entry.path)) throw new Error('move_source_missing');
      if (isInTrash(entry.path)) {
        done += 1;
        onProgress?.({ done, total, percent: total > 0 ? Math.round((done / total) * 100) : 100 });
        continue;
      }
      if (id < 0) {
        this._pendingTrashTempIds.add(id);
        done += 1;
        onProgress?.({ done, total, percent: total > 0 ? Math.round((done / total) * 100) : 100 });
        continue;
      }
      const dest = uniqueVaultPath(pathInTrash(entry.path), paths);
      paths.push(dest);
      await this.renameFile(id, dest);
      done += 1;
      onProgress?.({ done, total, percent: total > 0 ? Math.round((done / total) * 100) : 100 });
    }
  }

  async emptyTrash(onProgress) {
    const all = this.db.getAll();
    const trashEntries = all.filter((e) => isInTrash(e.path));
    if (trashEntries.length === 0) {
      return { ok: true, deletedCount: 0, failedCount: 0, deletedIds: [], failedIds: [], error: null };
    }
    const messageIds = trashEntries.map((e) => e.messageId);
    return await this.deleteEntries(messageIds, onProgress);
  }

  async trashFolder(folder) {
    if (folder === '/' || !folder.endsWith('/') || isTrashFolder(folder) || isInTrash(folder)) {
      throw new Error('move_source_missing');
    }
    await this.ensureTrashFolder();
    await this._moveTrashFolder(folder, pathInTrash(folder));
  }

  async _moveTrashFolder(folder, destination) {
    const parent = destination.slice(0, destination.lastIndexOf('/', destination.length - 2) + 1);
    const result = await this.moveFolder(folder, parent);
    if (!result.ok) throw Object.assign(new Error(result.error || 'move_source_missing'), { result });
  }

  async deleteFolderPermanently(folder) {
    const steps = planFolderDelete(this.db.getAll(), folder);
    await this._runJournaled(steps.map((s) => ['delete', { messageId: s.messageId }]));
  }

  async restoreEntries(messageIds) {
    if (messageIds.length === 0) return;
    const all = this.db.getAll();
    const paths = all.map((e) => e.path);
    for (const id of messageIds) {
      const entry = all.find((e) => e.messageId === id);
      if (!entry || !isInTrash(entry.path) || isDir(entry)) continue;
      const dest = uniqueVaultPath(pathFromTrash(entry.path), paths);
      paths.push(dest);
      await this.renameFile(id, dest);
    }
  }

  async restoreFolder(folder) {
    await this._moveTrashFolder(folder, pathFromTrash(folder));
  }

  async createFolder(folderPath) {
    const marker = dirMarker({ messageId: 0, path: folderPath });
    await this.client.invoke({
      _: 'sendMessage',
      chat_id: this.chatId,
      input_message_content: {
        _: 'inputMessageText',
        text: { _: 'formattedText', text: encodeCaption(marker) },
      },
    });
  }

  checkDuplicate(sha256) {
    return this.db.findBySha(sha256);
  }

  async _runJournaled(steps, onProgress, signal) {
    const total = steps.length;
    const ids = steps.map(([op, args]) => this.db.journalAdd(op, args));
    let completed = 0;
    let cancelled = false;
    let failure;

    for (let i = 0; i < steps.length; i += 1) {
      if (signal?.aborted) {
        cancelled = true;
        for (let j = i; j < ids.length; j += 1) {
          this.db.journalRemove(ids[j]);
        }
        break;
      }

      const [op, args] = steps[i];
      let itemName = '';
      if (args.caption) {
        const decoded = decodeCaption(args.messageId, args.caption);
        if (decoded) itemName = entryName(decoded);
      }

      onProgress?.({
        current: completed + 1,
        total,
        name: itemName,
        phase: 'moving',
      });

      try {
        if (await this._applyJournalStep(op, args, signal) === false) {
          cancelled = true;
          for (const id of ids.slice(i)) this.db.journalRemove(id);
          break;
        }
      } catch (e) {
        if (op === 'moveEntry') {
          failure = { error: String(e?.message || e), failedPath: args.sourcePath };
          for (const id of ids.slice(i)) this.db.journalRemove(id);
          break;
        }
        if (isMessageNotFoundError(e)) {
          console.warn('[VaultService _runJournaled] Message not found on Telegram, pruning local record:', args);
          if (args?.messageId) {
            this.db.delete(args.messageId);
          }
        } else {
          throw e;
        }
      }
      this.db.journalRemove(ids[i]);
      completed += 1;
    }

    this.onChange();
    return { ok: !cancelled && !failure, cancelled, completed, total, ...failure };
  }

  async _applyJournalStep(op, args, signal) {
    switch (op) {
      case 'moveEntry':
      case 'editCaption': {
        const messageId = args.messageId;
        const caption = args.caption;
        const decoded = decodeCaption(messageId, caption);
        if (messageId > 0) {
          const isDirectory = decoded && isDir(decoded);
          const edit = () => isDirectory
            ? this._editMessageText(messageId, caption, signal)
            : this._editCaption(messageId, caption, signal);
          try {
            const edited = op === 'moveEntry' ? await this._editWithRecovery(messageId, edit, signal) : await edit();
            if (edited === false) return false;
          } catch (err) {
            if (isMessageNotFoundError(err)) throw err;
            const msg = String(err?.message || '').toLowerCase();
            const wrongContentType = msg.includes('content_type') || (isDirectory
              ? msg.includes('caption')
              : msg.includes('text') || msg.includes('message is not'));
            if (!wrongContentType) throw err;
            const edited = isDirectory
              ? await this._editCaption(messageId, caption, signal)
              : await this._editMessageText(messageId, caption, signal);
            if (edited === false) return false;
          }
        }
        if (decoded) this.db.upsert(decoded);
        break;
      }
      case 'delete': {
        const entry = this.db.getAll().find((e) => e.messageId === args.messageId);
        const ids = entry ? this._telegramIdsForEntry(entry) : [args.messageId];
        try {
          await this.client.invoke({
            _: 'deleteMessages',
            chat_id: this.chatId,
            message_ids: ids,
            revoke: true,
          });
        } catch (e) {
          if (!isMessageNotFoundError(e)) {
            const code = e?.code;
            if (code !== 404 && code !== 400) throw e;
          }
        }
        this.db.delete(args.messageId);
        break;
      }
      case 'deleteBatch': {
        const telegramIds = args.telegramIds || [];
        if (telegramIds.length > 0) {
          try {
            await this.client.invoke({
              _: 'deleteMessages',
              chat_id: this.chatId,
              message_ids: telegramIds,
              revoke: true,
            });
          } catch (e) {
            if (!isMessageNotFoundError(e)) {
              const code = e?.code;
              if (code !== 404 && code !== 400) throw e;
            }
          }
        }
        for (const mid of (args.messageIds || [])) {
          this.db.delete(mid);
        }
        break;
      }
      default:
        break;
    }
  }

  cancelJournalResume({ prune = false } = {}) {
    if (this._activeJournalController) {
      if (prune) this._activeJournalController.pruneOnAbort = true;
      this._activeJournalController.abort();
      this._activeJournalController = null;
      return true;
    }
    return false;
  }

  async resumePendingJournal(onProgress, signal) {
    const internalController = signal ? null : new AbortController();
    if (internalController) this._activeJournalController = internalController;
    const activeSignal = signal || internalController?.signal;

    const items = this.db.journalPending();
    const total = items.length;
    let completed = 0;
    let cancelled = false;
    let failure;

    for (const item of items) {
      if (activeSignal?.aborted) {
        cancelled = true;
        if (activeSignal.pruneOnAbort || internalController?.pruneOnAbort) {
          for (const remaining of this.db.journalPending()) {
            this.db.journalRemove(remaining.id);
          }
        }
        break;
      }
      try {
        let name = '';
        if (item.args?.caption) {
          const decoded = decodeCaption(item.args.messageId, item.args.caption);
          if (decoded) name = entryName(decoded);
        }
        onProgress?.({ current: completed + 1, total, name, phase: 'resuming' });
        if (await this._applyJournalStep(item.op, item.args, activeSignal) === false) {
          cancelled = true;
          if (activeSignal?.pruneOnAbort) {
            for (const remaining of this.db.journalPending()) this.db.journalRemove(remaining.id);
          }
          break;
        }
        this.db.journalRemove(item.id);
        completed += 1;
      } catch (e) {
        if (item.op === 'moveEntry' || item.op === 'editCaption') {
          if (isMessageNotFoundError(e) || [400, 403].includes(e?.code)) {
            this.db.journalRemove(item.id);
            failure ??= { error: String(e?.message || e), failedPath: item.args.sourcePath };
            continue;
          }
          throw e;
        }
        if (isMessageNotFoundError(e)) {
          console.warn('[VaultService resumePendingJournal] Message not found, pruning journal item and local entry:', item);
          this.db.journalRemove(item.id);
          if (item.args?.messageId) this.db.delete(item.args.messageId);
          completed += 1;
        } else {
          const code = e?.code;
          if (code === 404 || code === 400) this.db.journalRemove(item.id);
          else throw e;
        }
      }
    }
    if (this._activeJournalController === internalController) {
      this._activeJournalController = null;
    }
    if (completed > 0) this.onChange();
    return { ok: !cancelled && !failure, cancelled, completed, total, ...failure };
  }

  async renameFolder(from, to, onProgress, signal) {
    const all = this.db.getAll();
    const steps = planFolderRename(all, from, to);
    const byId = Object.fromEntries(all.map((e) => [e.messageId, e]));
    this.db.renameFolderTagsPath(from, to);
    const journalSteps = [];
    for (const s of steps) {
      const entry = byId[s.messageId];
      if (!entry) continue;
      const updated = copyEntry(entry, { path: s.newPath });
      if (s.messageId <= 0) {
        this.db.upsert(updated);
      } else {
        journalSteps.push([
          'editCaption',
          {
            messageId: s.messageId,
            caption: encodeCaption(updated),
          },
        ]);
      }
    }
    if (journalSteps.length === 0) {
      this.onChange();
      return { ok: true, completed: 0, total: 0 };
    }
    return await this._runJournaled(journalSteps, onProgress, signal);
  }

  async moveFolder(folder, destParent, onProgress, signal) {
    return await this.moveEntries([], [folder], destParent, onProgress, signal);
  }

  async moveFile(messageId, destFolder, onProgress, signal) {
    return await this.moveEntries([messageId], [], destFolder, onProgress, signal);
  }

  async moveEntries(messageIds = [], folders = [], destFolder, onProgress, signal) {
    const all = this.db.getAll();
    const paths = all.map((e) => e.path);
    const byId = Object.fromEntries(all.map((e) => [e.messageId, e]));
    const normalizedDest = destFolder.endsWith('/') ? destFolder : `${destFolder}/`;
    const steps = [];
    const localUpdates = [];
    const folderUpdates = [];

    const planMove = (entry, dest) => {
      const updated = copyEntry(entry, { path: dest });
      if (entry.messageId <= 0) {
        localUpdates.push(updated);
      } else {
        steps.push(['moveEntry', {
          messageId: entry.messageId,
          sourcePath: entry.path,
          caption: encodeCaption(updated),
        }]);
      }
    };

    for (const messageId of messageIds) {
      const entry = byId[messageId];
      if (!entry || isDir(entry)) return { ok: false, completed: 0, error: 'move_source_missing' };
      const name = entry.path.slice(entry.path.lastIndexOf('/') + 1);
      let dest = `${normalizedDest}${name}`;
      if (dest === entry.path) continue;
      if (paths.includes(dest)) dest = uniqueVaultPath(dest, paths);
      paths.push(dest);
      planMove(entry, dest);
    }

    for (const folder of folders) {
      const name = folder.slice(0, -1).split('/').pop();
      let to = `${normalizedDest}${name}/`;
      if (to === folder) continue;
      if (to.startsWith(folder)) throw new FolderMoveException('intoDescendant');
      // A folder may exist only as a prefix, without a Telegram marker.
      const occupied = new Set(paths.map((path) => path.normalize('NFC')));
      const restoring = isInTrash(folder) && pathFromTrash(folder) === to;
      const conflict = restoring
        ? planFolderRename(all, folder, to).some(({ newPath }) => occupied.has(newPath.normalize('NFC')))
        : paths.some((path) => path.normalize('NFC').startsWith(to.normalize('NFC')));
      if (conflict) {
        const desired = to.slice(0, -1);
        let suffix = 1;
        do {
          to = `${desired} (${suffix++})/`;
        } while (paths.some((path) => path.normalize('NFC').startsWith(to.normalize('NFC'))));
      }
      paths.push(to);
      const localStart = localUpdates.length;
      const folderSteps = planFolderRename(all, folder, to);
      if (folderSteps.length === 0) {
        return { ok: false, completed: 0, error: 'move_source_missing', failedPath: folder };
      }
      for (const step of folderSteps) planMove(byId[step.messageId], step.newPath);
      folderUpdates.push({ from: folder, to, after: steps.length, entries: localUpdates.splice(localStart) });
    }

    if (signal?.aborted) return { ok: false, cancelled: true, completed: 0, total: steps.length };
    const result = steps.length > 0
      ? await this._runJournaled(steps, onProgress, signal)
      : { ok: true, completed: 0, total: 0 };

    const completedFolders = folderUpdates.filter(({ after }) => after <= result.completed);
    const confirmedLocalEntries = completedFolders.flatMap(({ entries }) => entries);
    if (result.ok) confirmedLocalEntries.push(...localUpdates);
    for (const entry of confirmedLocalEntries) this.db.upsert(entry);
    for (const { from, to } of completedFolders) this.db.renameFolderTagsPath(from, to);
    if (confirmedLocalEntries.length > 0 || completedFolders.length > 0) {
      this.onChange();
    }
    return {
      ...result,
      completed: result.completed + confirmedLocalEntries.length,
      total: result.total + localUpdates.length + folderUpdates.reduce((count, folder) => count + folder.entries.length, 0),
    };
  }

  async renameTag(from, to) {
    const all = this.db.getAll();
    const steps = planTagRename(all, from, to);
    const byId = Object.fromEntries(all.map((e) => [e.messageId, e]));
    this.db.renameTagName(from, to);
    await this._runJournaled(
      steps.map((s) => [
        'editCaption',
        {
          messageId: s.messageId,
          caption: encodeCaption(copyEntry(byId[s.messageId], { tags: s.newTags })),
        },
      ]),
    );
  }

  async deleteTag(tag) {
    this.db.deleteTagName(tag);
    const all = this.db.getAll();
    const steps = planTagDelete(all, tag);
    const byId = Object.fromEntries(all.map((e) => [e.messageId, e]));
    await this._runJournaled(
      steps.map((s) => [
        'editCaption',
        {
          messageId: s.messageId,
          caption: encodeCaption(copyEntry(byId[s.messageId], { tags: s.newTags })),
        },
      ]),
    );
  }

  /**
   * Streaming SHA-256 with optional progress (hashing phase = first 5% of bar).
   * @param {string} filePath
   * @param {(f: number) => void} [report]
   * @param {AbortSignal} [signal]
   */
  async _sha256OfAsync(filePath, report, signal) {
    return withHashLock(() =>
      sha256Stream(filePath, {
        onProgress: (fraction) => report?.(fraction * 0.05),
        signal,
      }),
    );
  }

  async _isUploadAlreadyOnVault(p) {
    const { localPath, destPath } = p;
    if (!localPath || !destPath || !fs.existsSync(localPath)) return false;
    const entry = typeof this.db.getEntriesByPath === 'function'
      ? this.db.getEntriesByPath(destPath).find((e) => !isInTrash(e.path))
      : this.db.getAll().find((e) => e.path === destPath && !isInTrash(e.path));
    if (!entry) return false;
    const size = fs.statSync(localPath).size;
    if (entry.size !== size) return false;
    const sha = await this._sha256OfAsync(localPath);
    return entry.sha256 === sha;
  }

  async _isDownloadAlreadyComplete(entry) {
    if (!entry.localPath || !fs.existsSync(entry.localPath)) return false;
    const actual = await this._sha256OfAsync(entry.localPath);
    return actual === entry.sha256;
  }

  /**
   * @param {string} localPath
   * @param {string} destPath
   * @param {{ metadata?: Record<string, unknown> }} [options]
   */
  async enqueueUpload(localPath, destPath, options = {}) {
    validateUploadPath(destPath);
    if (!fs.existsSync(localPath)) {
      throw new Error(`File không tồn tại — thử chọn lại: ${localPath}`);
    }
    const size = fs.statSync(localPath).size;
    const existingEntries = typeof this.db.getEntriesByPath === 'function'
      ? this.db.getEntriesByPath(destPath).filter((e) => !isInTrash(e.path))
      : this.db.getAll().filter((e) => e.path === destPath && !isInTrash(e.path));
    const existingEntry = existingEntries[0] || null;
    const knownSha = options.sha256 || options.metadata?.sha256 || null;
    if (existingEntry && existingEntry.size === size && existingEntry.sha256) {
      const sha = knownSha || (await this._sha256OfAsync(localPath));
      if (sha === existingEntry.sha256) {
        return { skipped: true, reason: 'duplicate', task: null, done: Promise.resolve() };
      }
    }

    const activeTask = this.queue?.tasks?.find(
      (t) =>
        t.kind === 'upload' &&
        t.destPath === destPath &&
        (t.metadata?.targetChatId == null || this.chatId == null || Number(t.metadata.targetChatId) === Number(this.chatId)) &&
        (t.status === 'queued' || t.status === 'running' || t.status === 'paused'),
    );
    if (activeTask) {
      return {
        skipped: true,
        reason: 'already_queued',
        task: activeTask,
        done: activeTask._donePromise || Promise.resolve(),
      };
    }

    const label = path.basename(destPath);
    const shouldPersist = options.persist !== false && options.metadata?.source !== 'gdrive';
    const persistId = shouldPersist
      ? this.db.transferAdd({
        kind: 'upload',
        label,
        localPath,
        destPath,
        size,
      })
      : null;
    const taskId = persistId != null
      ? (this.isSharedVault ? `up:shared:${this.chatId}:${persistId}` : `up:${persistId}`)
      : (this.isSharedVault ? `up:shared:${this.chatId}:ephemeral:${++this._ephemeralTaskSeq}` : `up:ephemeral:${++this._ephemeralTaskSeq}`);
    const callerMeta = options.metadata || {};
    const task = new TransferTask({
      id: taskId,
      kind: 'upload',
      label,
      localPath,
      destPath,
      totalBytes: size,
      persistId,
      metadata: {
        vaultPath: destPath,
        sha256: knownSha,
        preferBotPool: Boolean(this.botUploadPool?.isEnabled?.()),
        ...callerMeta,
        targetChatId: callerMeta.targetChatId ?? this.chatId,
        isSharedVault: callerMeta.isSharedVault ?? this.isSharedVault,
      },
      run: async (report, signal) => this._runUpload(localPath, destPath, report, signal, task),
    });
    const done = this.queue.add(task);
    done.catch(() => {});
    task._donePromise = done;
    return { skipped: false, task, done };
  }

  /**
   * Encrypts `localPath` into a self-describing `TVENC1` staging file and uploads it.
   * @param {string} localPath
   * @param {string} destPath
   * @param {{ masterSecret: Buffer|Uint8Array, chunkPlaintextSize?: number, stagingDir?: string, metadata?: Record<string, unknown> }} options
   */
  async enqueueEncryptedUpload(localPath, destPath, options = {}) {
    if (!fs.existsSync(localPath)) {
      throw new Error(`File không tồn tại — thử chọn lại: ${localPath}`);
    }
    const { masterSecret, chunkPlaintextSize = TVENC_DEFAULT_CHUNK_SIZE, stagingDir, metadata: callerMeta = {} } = options;
    if (!masterSecret || masterSecret.length !== 32) {
      throw new Error('TVENC1 masterSecret must be 32 bytes');
    }

    const normalized = normalizeTvencDestPath(destPath);
    validateUploadPath(normalized.vaultPath);

    const activeTask = this.queue?.tasks?.find(
      (t) =>
        t.kind === 'upload' &&
        t.destPath === normalized.vaultPath &&
        (t.metadata?.targetChatId == null || this.chatId == null || Number(t.metadata.targetChatId) === Number(this.chatId)) &&
        (t.status === 'queued' || t.status === 'running' || t.status === 'paused'),
    );
    if (activeTask) {
      return {
        skipped: true,
        reason: 'already_queued',
        task: activeTask,
        done: activeTask._donePromise || Promise.resolve(),
      };
    }

    const sourceSize = fs.statSync(localPath).size;
    const masterCopy = Buffer.from(masterSecret);
    const taskId = this.isSharedVault
      ? `upenc:shared:${this.chatId}:ephemeral:${++this._ephemeralTaskSeq}`
      : `upenc:ephemeral:${++this._ephemeralTaskSeq}`;

    const task = new TransferTask({
      id: taskId,
      kind: 'upload',
      label: normalized.origName,
      localPath,
      destPath: normalized.vaultPath,
      totalBytes: sourceSize,
      persistId: null,
      metadata: {
        vaultPath: normalized.vaultPath,
        encrypted: true,
        origExt: normalized.origExt,
        preferBotPool: Boolean(this.botUploadPool?.isEnabled?.()),
        ...callerMeta,
        targetChatId: callerMeta.targetChatId ?? this.chatId,
        isSharedVault: callerMeta.isSharedVault ?? this.isSharedVault,
      },
      run: async (report, signal) =>
        this._runEncryptedUpload({
          localPath,
          normalized,
          masterCopy,
          chunkPlaintextSize,
          stagingDir,
          report,
          signal,
          task,
        }),
    });
    const done = this.queue.add(task);
    done.finally(() => zeroize(masterCopy)).catch(() => {});
    task._donePromise = done;
    return { skipped: false, task, done };
  }

  async _runEncryptedUpload({
    localPath,
    normalized,
    masterCopy,
    chunkPlaintextSize,
    stagingDir,
    report,
    signal,
    task,
  }) {
    if (!fs.existsSync(localPath)) {
      throw new Error(`File không tồn tại — thử chọn lại: ${localPath}`);
    }
    const baseStagingDir = stagingDir || path.join(os.tmpdir(), 'televault-tvenc-staging');
    fs.mkdirSync(baseStagingDir, { recursive: true });
    const token = crypto.randomBytes(8).toString('hex');
    const stagingPath = path.join(baseStagingDir, `payload_${token}.tvenc`);
    const encMeta = { v: 1, origExt: normalized.origExt };
    const destVaultPath = normalized.vaultPath;
    const attemptMasterCopy = Buffer.from(masterCopy);

    try {
      if (signal?.aborted) throw new Error('Người dùng đã hủy quá trình tải lên');
      if (task) task.phase = 'encrypting';
      await encryptFile({
        sourcePath: localPath,
        destPath: stagingPath,
        originChatId: this.chatId,
        masterSecret: attemptMasterCopy,
        meta: {
          originalName: normalized.origName,
          mimeType: mimeTypeForExtension(normalized.origExt),
        },
        chunkPlaintextSize,
        signal,
        onProgress: (processed, total) => {
          if (total > 0) {
            report(Math.min(1, processed / total) * 0.25);
          }
        },
      });
      zeroize(attemptMasterCopy);

      if (signal?.aborted) throw new Error('Người dùng đã hủy quá trình tải lên');
      if (task) task.phase = 'hashing';
      const sha = await this._sha256OfAsync(stagingPath, (f) => report(0.25 + f * 0.05), signal);
      const stat = fs.statSync(stagingPath);
      const uploadReport = (f) => report(0.30 + Math.min(1, Math.max(0, f)) * 0.70);

      if (task) task.phase = 'uploading';
      if (needsSplit(stat.size)) {
        if (this.botUploadPool?.isEnabled?.()) {
          const lease = await this.botUploadPool.acquireBot(this.chatId);
          if (lease) {
            const botUploadStartMs = Date.now();
            try {
              if (task) {
                task.metadata = {
                  ...(task.metadata || {}),
                  uploaderLabel: lease.uploaderLabel || null,
                  uploaderType: 'bot',
                };
                this.queue.onChange?.();
              }
              await runMultiPartUpload({
                client: lease.client,
                chatId: this.chatId,
                channel: this.channel,
                db: this.db,
                localPath: stagingPath,
                destPath: destVaultPath,
                sha256: sha,
                size: stat.size,
                enc: encMeta,
                forceDisableContentTypeDetection: true,
                report: uploadReport,
                signal,
                task,
                awaitUploadComplete: (tempId, progressFn, uploadFileId, abortSignal) =>
                  this._awaitUploadComplete(tempId, progressFn, uploadFileId, abortSignal, undefined, lease.client),
                editCaption: async (messageId, caption) => {
                  try {
                    await lease.client.invoke({
                      _: 'editMessageCaption',
                      chat_id: this.chatId,
                      message_id: messageId,
                      caption: { _: 'formattedText', text: caption, entities: [] },
                    });
                  } catch {
                    await this._editCaption(messageId, caption);
                  }
                },
                tdId: (v) => this._tdId(v),
                onChange: () => this.onChange(),
              });
              const elapsedSec = Math.max(0.05, (Date.now() - botUploadStartMs) / 1000);
              lease.reportSuccess(stat.size, stat.size / elapsedSec);
              return;
            } catch (botErr) {
              if (signal?.aborted) throw botErr;
              const floodSec = parseFloodWaitSeconds(botErr);
              if (floodSec != null) lease.reportFlood(floodSec);
              else if (isBotAccessError(botErr)) lease.reportInaccessible(this.chatId, botErr?.message);
              console.warn('[VaultService] Bot encrypted multipart upload failed, falling back:', botErr?.message || botErr);
            } finally {
              lease.release();
            }
          }
        }
        await runMultiPartUpload({
          client: this.client,
          chatId: this.chatId,
          channel: this.channel,
          db: this.db,
          localPath: stagingPath,
          destPath: destVaultPath,
          sha256: sha,
          size: stat.size,
          enc: encMeta,
          forceDisableContentTypeDetection: true,
          report: uploadReport,
          signal,
          task,
          awaitUploadComplete: (tempId, progressFn, uploadFileId, abortSignal) =>
            this._awaitUploadComplete(tempId, progressFn, uploadFileId, abortSignal),
          editCaption: (messageId, caption) => this._editCaption(messageId, caption),
          tdId: (v) => this._tdId(v),
          onChange: () => this.onChange(),
        });
        return;
      }

      const entry = {
        messageId: 0,
        path: destVaultPath,
        size: stat.size,
        sha256: sha,
        mtime: new Date(),
        tags: [],
        enc: encMeta,
      };

      if (this.botUploadPool?.isEnabled?.()) {
        const triedBots = new Set();
        for (let botAttempt = 0; botAttempt < 5; botAttempt += 1) {
          if (signal?.aborted) break;
          const lease = await this.botUploadPool.acquireBot(this.chatId, { excludeBotIds: triedBots });
          if (!lease) break;
          triedBots.add(lease.botId);
          const botUploadStartMs = Date.now();
          try {
            if (task) {
              task.metadata = {
                ...(task.metadata || {}),
                uploaderLabel: lease.uploaderLabel || null,
                uploaderType: 'bot',
              };
              this.queue.onChange?.();
            }
            await this._sendSingleUploadOnClient(lease.client, {
              entry,
              localPath: stagingPath,
              destPath: destVaultPath,
              report: uploadReport,
              signal,
              task,
              forceDisableContentTypeDetection: true,
            });
            const elapsedSec = Math.max(0.05, (Date.now() - botUploadStartMs) / 1000);
            lease.reportSuccess(stat.size, stat.size / elapsedSec);
            return;
          } catch (botErr) {
            if (signal?.aborted) throw botErr;
            const floodSec = parseFloodWaitSeconds(botErr);
            if (floodSec != null) lease.reportFlood(floodSec);
            else if (isBotAccessError(botErr)) lease.reportInaccessible(this.chatId, botErr?.message);
            console.warn('[VaultService] Bot encrypted upload failed, trying fallback:', botErr?.message || botErr);
          } finally {
            lease.release();
          }
        }
      }

      if (task) {
        task.metadata = {
          ...(task.metadata || {}),
          uploaderLabel: this.getMainAccountLabel?.() || null,
          uploaderType: 'account',
        };
        this.queue.onChange?.();
      }
      await this._sendSingleUploadOnClient(this.client, {
        entry,
        localPath: stagingPath,
        destPath: destVaultPath,
        report: uploadReport,
        signal,
        task,
        forceDisableContentTypeDetection: true,
      });
    } finally {
      zeroize(attemptMasterCopy);
      try {
        if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath);
      } catch {
        /* ignore */
      }
    }
  }

  async _runUpload(localPath, destPath, report, signal, task) {
    validateUploadPath(destPath);
    if (!fs.existsSync(localPath)) {
      throw new Error(`File không tồn tại — thử chọn lại: ${localPath}`);
    }
    const knownSha = task?.metadata?.sha256 || null;
    if (task && !knownSha) task.phase = 'hashing';
    const sha = knownSha || (await this._sha256OfAsync(localPath, report, signal));
    const stat = fs.statSync(localPath);

    const existingEntry = typeof this.db.getEntriesByPath === 'function'
      ? this.db.getEntriesByPath(destPath).find((e) => !isInTrash(e.path))
      : this.db.getAll().find((e) => e.path === destPath && !isInTrash(e.path));
    if (existingEntry && existingEntry.sha256 === sha && existingEntry.size === stat.size) {
      if (task) {
        task.phase = 'done';
        task.metadata = { ...(task.metadata || {}), duplicate: true };
      }
      report(1);
      return;
    }

    if (needsSplit(stat.size)) {
      if (this.botUploadPool?.isEnabled?.()) {
        const lease = await this.botUploadPool.acquireBot(this.chatId);
        if (lease) {
          const botUploadStartMs = Date.now();
          try {
            if (task) {
              task.metadata = {
                ...(task.metadata || {}),
                uploaderLabel: lease.uploaderLabel || null,
                uploaderType: 'bot',
              };
              this.queue.onChange?.();
            }
            await runMultiPartUpload({
              client: lease.client,
              chatId: this.chatId,
              channel: this.channel,
              db: this.db,
              localPath,
              destPath,
              sha256: sha,
              size: stat.size,
              report,
              signal,
              task,
              awaitUploadComplete: (tempId, progressFn, uploadFileId, abortSignal) =>
                this._awaitUploadComplete(tempId, progressFn, uploadFileId, abortSignal, undefined, lease.client),
              editCaption: async (messageId, caption) => {
                try {
                  await lease.client.invoke({
                    _: 'editMessageCaption',
                    chat_id: this.chatId,
                    message_id: messageId,
                    caption: { _: 'formattedText', text: caption, entities: [] },
                  });
                } catch {
                  await this._editCaption(messageId, caption);
                }
              },
              tdId: (v) => this._tdId(v),
              onChange: () => this.onChange(),
            });
            const elapsedSec = Math.max(0.05, (Date.now() - botUploadStartMs) / 1000);
            lease.reportSuccess(stat.size, stat.size / elapsedSec);
            return;
          } catch (botErr) {
            if (signal?.aborted) throw botErr;
            const floodSec = parseFloodWaitSeconds(botErr);
            if (floodSec != null) lease.reportFlood(floodSec);
            else if (isBotAccessError(botErr)) lease.reportInaccessible(this.chatId, botErr?.message);
            console.warn('[VaultService] Bot multipart upload failed, falling back to main client:', botErr?.message || botErr);
          } finally {
            lease.release();
          }
        }
      }
      if (task) {
        task.metadata = {
          ...(task.metadata || {}),
          uploaderLabel: this.getMainAccountLabel?.() || null,
          uploaderType: 'account',
        };
        this.queue.onChange?.();
      }
      await runMultiPartUpload({
        client: this.client,
        chatId: this.chatId,
        channel: this.channel,
        db: this.db,
        localPath,
        destPath,
        sha256: sha,
        size: stat.size,
        report,
        signal,
        task,
        awaitUploadComplete: (tempId, progressFn, uploadFileId, abortSignal) =>
          this._awaitUploadComplete(tempId, progressFn, uploadFileId, abortSignal),
        editCaption: (messageId, caption) => this._editCaption(messageId, caption),
        tdId: (v) => this._tdId(v),
        onChange: () => this.onChange(),
      });
      return;
    }

    const entry = {
      messageId: 0,
      path: destPath,
      size: stat.size,
      sha256: sha,
      mtime: new Date(),
      tags: [],
    };
    if (task) task.phase = 'uploading';

    if (this.botUploadPool?.isEnabled?.()) {
      const triedBots = new Set();
      for (let botAttempt = 0; botAttempt < 5; botAttempt += 1) {
        if (signal?.aborted) break;
        const lease = await this.botUploadPool.acquireBot(this.chatId, { excludeBotIds: triedBots });
        if (!lease) break;
        triedBots.add(lease.botId);
        const botUploadStartMs = Date.now();
        try {
          if (task) {
            task.metadata = {
              ...(task.metadata || {}),
              uploaderLabel: lease.uploaderLabel || null,
              uploaderType: 'bot',
            };
            this.queue.onChange?.();
          }
          await this._sendSingleUploadOnClient(lease.client, { entry, localPath, destPath, report, signal, task });
          const elapsedSec = Math.max(0.05, (Date.now() - botUploadStartMs) / 1000);
          lease.reportSuccess(stat.size, stat.size / elapsedSec);
          return;
        } catch (botErr) {
          if (signal?.aborted) throw botErr;
          const floodSec = parseFloodWaitSeconds(botErr);
          if (floodSec != null) lease.reportFlood(floodSec);
          else if (isBotAccessError(botErr)) lease.reportInaccessible(this.chatId, botErr?.message);
          console.warn('[VaultService] Bot upload failed, trying fallback:', botErr?.message || botErr);
        } finally {
          lease.release();
        }
      }
    }

    if (task) {
      task.metadata = {
        ...(task.metadata || {}),
        uploaderLabel: this.getMainAccountLabel?.() || null,
        uploaderType: 'account',
      };
      this.queue.onChange?.();
    }
    await this._sendSingleUploadOnClient(this.client, { entry, localPath, destPath, report, signal, task });
  }

  async _sendSingleUploadOnClient(targetClient, { entry, localPath, destPath, report, signal, task, forceDisableContentTypeDetection = false }) {
    this.channel.markUploadPath(destPath);
    let messageId = null;
    let tempId = null;
    try {
      const sent = await targetClient.invoke({
        _: 'sendMessage',
        chat_id: this.chatId,
        input_message_content: inputMessageDocument({
          filePath: localPath,
          captionText: encodeCaption(entry),
          disableContentTypeDetection: forceDisableContentTypeDetection || shouldDisableContentTypeDetection(localPath),
        }),
      }, signal);
      tempId = this._tdId(sent.id ?? sent.message?.id);
      if (tempId < 0) throw new Error('sendMessage không trả message id');
      this.channel.markUploadPending(tempId);
      const uploadFileId = this.channel.tdFileIdFromMessage(
        /** @type {Record<string, unknown>} */ (sent.message ?? sent),
      );
      if (uploadFileId != null && uploadFileId > 0) {
        void targetClient.invoke({
          _: 'setFilePriority',
          file_id: uploadFileId,
          priority: 32,
        }).catch(() => {});
      }
      let confirmedMessage;
      messageId = await this._awaitUploadComplete(
        tempId,
        (f) => report(0.05 + 0.95 * f),
        uploadFileId,
        signal,
        (msg) => { confirmedMessage = msg; },
        targetClient,
      );
      // The success update already contains the message. A second getMessage
      // could cause the queue to resend a confirmed upload on a read failure.
      const indexed = confirmedMessage && this.channel.entryFromMessage(confirmedMessage);
      this.db.upsert(indexed || { ...entry, messageId });
      this.onChange();
      if (task) task.phase = 'done';
    } catch (err) {
      if (tempId != null && messageId == null) {
        void targetClient
          .invoke({
            _: 'deleteMessages',
            chat_id: this.chatId,
            message_ids: [tempId],
            revoke: true,
          })
          .catch(() => {});
      }
      throw err;
    } finally {
      this.channel.clearUploadPath(destPath);
      if (tempId != null) this.channel.clearUploadPending(tempId, messageId);
    }
  }

  /**
   * @param {number} tempMessageId
   * @param {(f: number) => void} report
   * @param {number | null} uploadFileId
   * @param {AbortSignal} [signal]
   * @returns {Promise<number>}
   */
  _awaitUploadComplete(tempMessageId, report, uploadFileId = null, signal = undefined, onConfirmed = undefined, clientOverride = null) {
    const targetClient = clientOverride || this.client;
    return new Promise((resolve, reject) => {
      let realMessageId = null;
      let uploadComplete = false;
      let lastProgressAt = Date.now();
      let settled = false;

      const cleanup = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearInterval(stallTimer);
        targetClient.off('update', handler);
        if (signal) signal.removeEventListener('abort', onAbort);
      };

      const fail = (err) => {
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      const onAbort = () => fail(new Error('Người dùng đã hủy quá trình tải lên'));

      const timeout = setTimeout(() => {
        fail(new Error('Upload timeout — kiểm tra kết nối mạng'));
      }, 30 * 60 * 1000);

      const stallTimer = setInterval(() => {
        if (Date.now() - lastProgressAt > STALL_TIMEOUT_MS) {
          const stallErr = new Error('Upload stalled — no progress for 120s');
          stallErr.isUploadStall = true;
          fail(stallErr);
        }
      }, 5000);

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort);
      }

      const tryFinish = () => {
        if (realMessageId != null && realMessageId > 0 && uploadComplete) {
          cleanup();
          report(1);
          resolve(realMessageId);
        }
      };

      /** @param {Record<string, unknown>} u */
      const handler = (u) => {
        switch (u._) {
          case 'updateFile': {
            const file = /** @type {Record<string, unknown>} */ (u.file);
            if (uploadFileId != null && this._tdId(file.id) !== uploadFileId) break;
            const remote = /** @type {Record<string, unknown>} */ (file.remote || {});
            const size = Number(file.size) || Number(file.expected_size) || 0;
            const up = Number(remote.uploaded_size) || 0;
            if (size > 0) {
              lastProgressAt = Date.now();
              report(Math.min(1, up / size));
            }
            if (remote.is_uploading_completed) {
              uploadComplete = true;
              tryFinish();
            }
            break;
          }
          case 'updateMessageSendSucceeded': {
            if (this._tdId(u.old_message_id) === tempMessageId) {
              const msg = /** @type {Record<string, unknown>} */ (u.message || {});
              realMessageId = this._tdId(msg.id);
              onConfirmed?.(msg);
              uploadComplete = true;
              lastProgressAt = Date.now();
              tryFinish();
            }
            break;
          }
          case 'updateMessageSendFailed':
            if (this._tdId(u.old_message_id) === tempMessageId) {
              const err = /** @type {Record<string, unknown>} */ (u.error || {});
              const failure = Object.assign(new Error(String(err.message || u.error_message || 'Gửi Telegram thất bại')), {
                code: err.code ?? u.error_code,
                retry_after: err.retry_after ?? err.parameters?.retry_after ?? u.message?.sending_state?.retry_after,
              });
              const wait = parseFloodWaitSeconds(failure);
              if (wait != null && !clientOverride) this.queue.uploadGate?.defer(wait);
              fail(failure);
            }
            break;
          default:
            break;
        }
      };
      targetClient.on('update', handler);
    });
  }

  /** @deprecated use _awaitUploadComplete */
  _awaitSendSucceeded(tempMessageId, report, uploadFileId = null) {
    return this._awaitUploadComplete(tempMessageId, report, uploadFileId);
  }

  enqueueDownload(entry) {
    /** @type {(v: string) => void} */
    let resolvePath;
    /** @type {(e: Error) => void} */
    let rejectPath;
    const pathPromise = new Promise((resolve, reject) => {
      resolvePath = resolve;
      rejectPath = reject;
    });
    const label = entry.path.slice(entry.path.lastIndexOf('/') + 1);
    const persistId = this.db.transferAdd({
      kind: 'download',
      label,
      messageId: entry.messageId,
      size: entry.size,
    });
    const task = new TransferTask({
      id: `down:${persistId}`,
      kind: 'download',
      label,
      messageId: entry.messageId,
      totalBytes: entry.size,
      persistId,
      metadata: { vaultPath: entry.path },
      run: async (report, signal) =>
        this._runDownload(entry, report, resolvePath, rejectPath, signal, task),
    });
    task._rejectOnCancel = () => rejectPath(new Error('Transfer cancelled'));
    const done = this.queue.add(task);
    done.catch((err) => {
      if (task.status !== 'paused') {
        rejectPath(err instanceof Error ? err : new Error(String(err)));
      }
    });
    return { task, done: pathPromise };
  }

  _evictCacheAfterDownload() {
    try {
      const activeLocalPaths = new Set(
        this.queue.tasks
          .filter((t) => t.status === 'running' || t.status === 'queued')
          .map((t) => t.localPath)
          .filter(Boolean),
      );
      evictCacheIfNeeded({ db: this.db, settingsDb: this.settingsDb, activeLocalPaths });
    } catch (e) {
      console.warn('[VaultService] cache eviction failed:', e);
    }
  }

  async _runDownload(entry, report, resolvePath, rejectPath, signal, task) {
    try {
      if (Array.isArray(entry.parts) && entry.parts.length > 1) {
        const localPath = await runMultiPartDownload({
          client: this.client,
          chatId: this.chatId,
          channel: this.channel,
          entry,
          report,
          signal,
          task,
          tdId: (v) => this._tdId(v),
          sha256OfAsync: (filePath, progressFn, abortSignal) =>
            this._sha256OfAsync(filePath, progressFn, abortSignal),
          stallTimeoutMs: STALL_TIMEOUT_MS,
        });
        this.db.setLocalPath(entry.messageId, localPath);
        this.db.touchLastUsed?.(entry.messageId);
        this._evictCacheAfterDownload();
        resolvePath(localPath);
        return;
      }

      if (task) task.phase = 'downloading';
      const msg = await this.client.invoke({
        _: 'getMessage',
        chat_id: this.chatId,
        message_id: entry.messageId,
      });
      const fileId = this.channel.tdFileIdFromMessage(msg);
      if (fileId == null || fileId < 0) {
        throw new Error('Tin nhắn không có file đính kèm');
      }
      this.db.setTdFileId(entry.messageId, fileId);

      const fileInfo = await this.client.invoke({ _: 'getFile', file_id: fileId });
      const cached = fileInfo.local || {};
      if (cached.is_downloading_completed && cached.path && fs.existsSync(cached.path)) {
        if (task) task.phase = 'verifying';
        const actual = await this._sha256OfAsync(cached.path, report, signal);
        if (actual !== entry.sha256) {
          throw new Error(`SHA256 không khớp — file có thể bị hỏng`);
        }
        this.db.setLocalPath(entry.messageId, cached.path);
        this.db.touchLastUsed?.(entry.messageId);
        if (task) task.phase = 'done';
        report(1);
        this._evictCacheAfterDownload();
        resolvePath(cached.path);
        return;
      }

      const localPath = await new Promise((resolve, reject) => {
        let aborted = false;
        let lastProgressAt = Date.now();
        let settled = false;

        const cleanup = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          clearInterval(stallTimer);
          this.client.off('update', handler);
          if (signal) signal.removeEventListener('abort', onAbort);
        };

        const fail = (err) => {
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        };

        const timeout = setTimeout(() => {
          fail(new Error('Download timeout — kiểm tra kết nối mạng'));
        }, 30 * 60 * 1000);

        const stallTimer = setInterval(() => {
          if (!aborted && Date.now() - lastProgressAt > STALL_TIMEOUT_MS) {
            void this.client.invoke({ _: 'cancelDownloadFile', file_id: fileId }).catch(() => {});
            fail(new Error('Download stalled — no progress for 120s'));
          }
        }, 5000);

        const onAbort = () => {
          aborted = true;
          void this.client.invoke({ _: 'cancelDownloadFile', file_id: fileId }).catch(() => {});
          fail(new Error('Người dùng đã hủy quá trình tải'));
        };
        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort);
        }

        /** @param {Record<string, unknown>} u */
        const handler = (u) => {
          if (u._ !== 'updateFile') return;
          const file = /** @type {Record<string, unknown>} */ (u.file);
          if (this._tdId(file.id) !== fileId) return;
          const local = /** @type {Record<string, unknown>} */ (file.local || {});
          const size = Number(file.size) || 0;
          const got = Number(local.downloaded_size) || 0;
          if (size > 0 && !aborted) {
            lastProgressAt = Date.now();
            report(Math.min(0.95, (got / size) * 0.95));
          }
          if (local.is_downloading_completed && local.path && !aborted) {
            cleanup();
            resolve(String(local.path));
          }
        };
        this.client.on('update', handler);
        void this.client.invoke({
          _: 'downloadFile',
          file_id: fileId,
          priority: 32,
          synchronous: false,
        });
      });

      if (!fs.existsSync(localPath)) {
        throw new Error(`TDLib cache không tồn tại: ${localPath}`);
      }
      if (task) task.phase = 'verifying';
      const actual = await this._sha256OfAsync(localPath, (f) => report(0.95 + 0.05 * f), signal);
      if (actual !== entry.sha256) {
        throw new Error(`SHA256 không khớp — file có thể bị hỏng`);
      }
      this.db.setLocalPath(entry.messageId, localPath);
      this.db.touchLastUsed?.(entry.messageId);
      if (task) task.phase = 'done';
      report(1);
      this._evictCacheAfterDownload();
      resolvePath(localPath);
    } catch (e) {
      if (task?.status !== 'paused') {
        rejectPath(e instanceof Error ? e : new Error(String(e)));
      }
      throw e;
    }
  }

  async restorePendingTransfers({ autoStart }) {
    for (const p of this.db.transfersPending()) {
      if (p.status === 'cancelled') {
        this.db.transferRemove(p.id);
        continue;
      }
      if (p.status === 'running') this.db.transferUpdate(p.id, { status: 'queued' });

      if (p.kind === 'upload') {
        if (!p.localPath || !p.destPath) {
          this.db.transferRemove(p.id);
          continue;
        }
        if (isLegacyGDriveTempUpload(p)) {
          this.db.transferRemove(p.id);
          continue;
        }
        // Failed rows: restore UI only — never re-hash large files during boot.
        if (p.status === 'failed') {
          this.queue.restorePaused(this._taskFromPending(p, 'failed'));
          continue;
        }
        if (!fs.existsSync(p.localPath)) {
          this.db.transferUpdate(p.id, { status: 'failed', error: 'File không tồn tại — thử chọn lại' });
          this.queue.restorePaused(this._taskFromPending(p, 'failed'));
          continue;
        }
        if (await this._isUploadAlreadyOnVault(p)) {
          this.db.transferRemove(p.id);
          continue;
        }
        const task = this._taskFromPending(
          p,
          'paused',
        );
        this.queue.restorePaused(task);
        if (autoStart) {
          this.db.transferUpdate(p.id, { status: 'queued' });
          void this.queue.startTask(task).catch(() => {});
        }
        continue;
      }

      if (p.kind === 'download' && p.messageId != null) {
        const entry = this.db.getByMessageId?.(p.messageId) ?? this.db.getAll().find((e) => e.messageId === p.messageId);
        if (!entry) {
          this.db.transferRemove(p.id);
          continue;
        }
        if (await this._isDownloadAlreadyComplete(entry)) {
          this.db.transferRemove(p.id);
          continue;
        }
        const task = this._taskFromPending(
          p,
          p.status === 'failed' ? 'failed' : 'paused',
          entry,
        );
        this.queue.restorePaused(task);
        if (autoStart && p.status !== 'failed') {
          this.db.transferUpdate(p.id, { status: 'queued' });
          void this.queue.startTask(task).catch(() => {});
        }
      }
    }
    const needsPanel = this.queue.tasks.some(
      (t) =>
        t.status === 'queued' ||
        t.status === 'running' ||
        t.status === 'paused' ||
        t.status === 'failed',
    );
    if (!needsPanel) this.queue.clearFinished();
  }

  _taskFromPending(p, status, entry) {
    const task = new TransferTask({
      id: p.kind === 'upload' ? `up:${p.id}` : `down:${p.id}`,
      kind: p.kind,
      label: p.label,
      localPath: p.localPath,
      destPath: p.destPath,
      messageId: p.messageId,
      totalBytes: p.size,
      persistId: p.id,
      run: async () => {},
    });
    task.status = status;
    if (p.error) task.error = new Error(p.error);
    if (p.kind === 'upload' && p.localPath && p.destPath) {
      task.run = (report, signal) => this._runUpload(p.localPath, p.destPath, report, signal, task);
    } else if (entry) {
      let resolvePath;
      let rejectPath;
      const pathPromise = new Promise((res, rej) => {
        resolvePath = res;
        rejectPath = rej;
      });
      task.run = (report, signal) =>
        this._runDownload(entry, report, resolvePath, rejectPath, signal, task);
    }
    return task;
  }

  retryTransfer(task) {
    this.queue.removeTask(task.id);
    if (task.persistId != null) this.db.transferRemove(task.persistId);
    if (task.kind === 'upload' && task.localPath && task.destPath) {
      void this.enqueueUpload(task.localPath, task.destPath)
        .then(({ done }) => done)
        .catch(() => {});
    } else if (task.kind === 'download' && task.messageId != null) {
      const entry = this.db.getByMessageId?.(task.messageId) ?? this.db.getAll().find((e) => e.messageId === task.messageId);
      if (entry) {
        const { done } = this.enqueueDownload(entry);
        void Promise.resolve(done).catch(() => {});
      }
    }
  }

  pauseTransfer(task) {
    if (this.queue.pauseTask(task.id) && task.persistId != null) {
      this.db.transferUpdate(task.persistId, { status: 'paused' });
    }
  }

  resumeTransfer(task) {
    if (task.persistId != null) this.db.transferUpdate(task.persistId, { status: 'queued' });
    void this.queue.startTask(task).catch(() => {});
  }

  clearFinishedTransfers() {
    for (const t of this.queue.tasks) {
      if ((t.status === 'failed' || t.status === 'done') && t.persistId != null) {
        if (t.metadata?.targetChatId == null || Number(t.metadata.targetChatId) === Number(this.chatId)) {
          this.db.transferRemove(t.persistId);
        }
      }
    }
    this.queue.clearFinished();
  }

  /**
   * Rename duplicate vault paths.
   * @param {{ syncRemote?: boolean }} [opts] syncRemote=false keeps boot offline-fast
   *   (local DB only). Remote caption edits are expensive and flood Telegram on large vaults.
   */
  async resolveConflictsNow({ syncRemote = false } = {}) {
    const fixes = resolvePathConflicts(this.db.getAll());
    for (const fix of fixes) {
      try {
        const updated = copyEntry(fix.entry, { path: fix.newPath });
        if (syncRemote) {
          await this._editCaption(fix.entry.messageId, encodeCaption(updated));
        }
        this.db.upsert(updated);
      } catch (e) {
        const code = e?.code;
        if (code === 404 || code === 400) this.db.delete(fix.entry.messageId);
        else throw e;
      }
    }
    this.onChange();
  }
}

module.exports = { VaultService, FolderMoveException, isLegacyGDriveTempUpload };
