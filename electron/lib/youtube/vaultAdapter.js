const { isInTrash, entryDisplayName } = require('@televault/core');
const { zeroize } = require('../crypto/tvencFormat');

function createAdapterError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function parentDirOf(vaultPath) {
  const raw = String(vaultPath || '');
  const idx = raw.lastIndexOf('/');
  if (idx < 0) return '/';
  return raw.slice(0, idx + 1);
}

function baseNameOf(vaultPath) {
  const raw = String(vaultPath || '');
  const idx = raw.lastIndexOf('/');
  return idx < 0 ? raw : raw.slice(idx + 1);
}

function getLogicalName(entry) {
  if (entry?.enc?.origName) return String(entry.enc.origName);
  try {
    const display = entryDisplayName(entry);
    if (display) return String(display);
  } catch {
    // fallback below
  }
  return baseNameOf(entry?.path);
}

function getFolderEntriesFromDb(vaultDb, folder) {
  if (!vaultDb) return null;
  const all = typeof vaultDb.getAll === 'function' ? vaultDb.getAll() : null;
  if (!Array.isArray(all)) return null;
  return all.filter((entry) => {
    if (!entry?.path || String(entry.path).endsWith('/')) return false;
    if (isInTrash(entry.path)) return false;
    return parentDirOf(entry.path) === folder;
  });
}

function getVaultEntriesFromDb(vaultDb) {
  if (!vaultDb) return null;
  const all = typeof vaultDb.getAll === 'function' ? vaultDb.getAll() : null;
  if (!Array.isArray(all)) return null;
  return all.filter((entry) => {
    if (!entry?.path || String(entry.path).endsWith('/')) return false;
    return !isInTrash(entry.path);
  });
}

/**
 * Creates an adapter that checks Vault permissions/encryption, verifies existing YouTube video IDs
 * in the exact target folder (including TVENC files from mobile/desktop), and hands off uploads
 * to `VaultService` without persisting duplicate recovery rows.
 *
 * @param {{
 *   resolveVault: (chatId: string | number) => Promise<object | null>,
 *   guardUpload?: (destPath: string) => Promise<boolean>,
 *   getTvencKeyService?: () => { tryResolveMasterSecretForChat?: (chatId: string | number) => Promise<Buffer | Uint8Array | null> } | null,
 * }} deps
 */
function createVaultAdapter({ resolveVault, guardUpload, getTvencKeyService }) {
  let sourceModPromise = null;
  async function loadSource() {
    if (!sourceModPromise) sourceModPromise = import('./source.mjs');
    return sourceModPromise;
  }

  function parseChatId(rawChatId) {
    const s = String(rawChatId ?? '').trim();
    if (!/^-?\d+$/.test(s)) {
      throw createAdapterError('INVALID_CHAT_ID', 'Invalid target vault chatId');
    }
    const num = Number(s);
    if (!Number.isSafeInteger(num)) {
      throw createAdapterError('INVALID_CHAT_ID', 'Target vault chatId out of safe integer range');
    }
    return num;
  }

  async function requireWritableVault(config) {
    const chatId = parseChatId(config?.chatId);
    const vault = await resolveVault(chatId);
    if (!vault) {
      throw createAdapterError('VAULT_UNAVAILABLE', 'Target vault is unavailable');
    }
    if (vault.canWrite === false) {
      throw createAdapterError('VAULT_READ_ONLY', 'Target vault is read-only');
    }
    return { vault, chatId };
  }

  async function check(config) {
    const { normalizeFolder } = await loadSource();
    const folder = normalizeFolder(config?.folder);
    const { vault, chatId } = await requireWritableVault(config);

    if (typeof guardUpload === 'function') {
      const allowed = await guardUpload(folder);
      if (!allowed) {
        throw createAdapterError('UPLOAD_FORBIDDEN', 'Upload is not permitted for target folder');
      }
    }

    if (config?.encrypt) {
      const keyService = getTvencKeyService?.();
      const secret = keyService?.tryResolveMasterSecretForChat
        ? await keyService.tryResolveMasterSecretForChat(vault.chatId ?? chatId)
        : null;
      if (!secret || secret.length !== 32) {
        if (secret) zeroize(secret);
        throw createAdapterError('TVENC_LOCKED', 'Vault encryption key is locked');
      }
      zeroize(secret);
    }
  }

  async function has(config, videoId, { acrossVault = false } = {}) {
    const { normalizeFolder, extractVideoIdFromName } = await loadSource();
    const folder = normalizeFolder(config?.folder);
    const targetId = String(videoId || '').trim();
    if (!targetId) return false;

    const chatId = parseChatId(config?.chatId);
    const vault = await resolveVault(chatId);
    if (!vault || !vault.db) return false;

    const entries = acrossVault ? getVaultEntriesFromDb(vault.db) : getFolderEntriesFromDb(vault.db, folder);
    if (!entries) return false;

    for (const entry of entries) {
      const id = extractVideoIdFromName(getLogicalName(entry));
      if (id === targetId) return true;
    }
    return false;
  }

  async function existingIds(config, { acrossVault = false } = {}) {
    const { normalizeFolder, extractVideoIdFromName } = await loadSource();
    const folder = normalizeFolder(config?.folder);
    const out = new Set();

    let chatId;
    try {
      chatId = parseChatId(config?.chatId);
    } catch {
      return out;
    }
    const vault = await resolveVault(chatId);
    if (!vault || !vault.db) return out;

    const entries = acrossVault ? getVaultEntriesFromDb(vault.db) : getFolderEntriesFromDb(vault.db, folder);
    if (!entries) return out;

    for (const entry of entries) {
      const id = extractVideoIdFromName(getLogicalName(entry));
      if (id) out.add(id);
    }
    return out;
  }

  function hasActiveTransfer(vault, destPath, chatId) {
    const tasks = vault?.queue?.tasks;
    if (!Array.isArray(tasks)) return null;
    return tasks.find(
      (t) =>
        t.kind === 'upload' &&
        (t.destPath === destPath || t.destPath === `${destPath}.tvenc`) &&
        (t.metadata?.targetChatId == null || Number(t.metadata.targetChatId) === Number(chatId)) &&
        (t.status === 'queued' || t.status === 'running' || t.status === 'paused'),
    ) || null;
  }

  async function upload({ config, video, localPath, signal, onProgress }) {
    const { normalizeFolder, fileName } = await loadSource();
    const folder = normalizeFolder(config?.folder);
    const logicalFileName = fileName(video?.title || 'YouTube Video', video?.id);
    const destPath = `${folder}${logicalFileName}`.replace(/\/+/g, '/');

    if (signal?.aborted) {
      throw createAdapterError('CANCELLED', 'Cancelled');
    }

    const { vault, chatId } = await requireWritableVault(config);

    if (typeof guardUpload === 'function') {
      const allowed = await guardUpload(destPath);
      if (!allowed) {
        throw createAdapterError('UPLOAD_FORBIDDEN', 'Upload is not permitted');
      }
    }

    // Re-check immediately before enqueueing so mobile/concurrent syncs are respected.
    if (await has(config, video?.id)) {
      return { outcome: 'skipped', destPath };
    }

    // Refuse to overwrite a conflicting file already occupying destPath with another ID.
    const db = vault.db;
    if (db && typeof db.getEntriesByPath === 'function') {
      const occupying = db.getEntriesByPath(destPath).filter((e) => !isInTrash(e.path));
      if (occupying.length > 0) {
        throw createAdapterError('DEST_CONFLICT', 'Destination path already occupied');
      }
    }

    let masterSecret = null;
    let unsubscribe = null;
    let onAbort = null;
    try {
      if (config?.encrypt) {
        const keyService = getTvencKeyService?.();
        masterSecret = keyService?.tryResolveMasterSecretForChat
          ? await keyService.tryResolveMasterSecretForChat(vault.chatId ?? chatId)
          : null;
        if (!masterSecret || masterSecret.length !== 32) {
          throw createAdapterError('TVENC_LOCKED', 'Vault encryption key is locked');
        }
      }

      const result = config?.encrypt
        ? await vault.enqueueEncryptedUpload(localPath, destPath, {
          masterSecret,
          metadata: { source: 'youtube', videoId: video?.id },
        })
        : await vault.enqueueUpload(localPath, destPath, {
          persist: false,
          metadata: { source: 'youtube', videoId: video?.id },
        });

      if (result?.skipped && result.reason === 'already_queued') {
        if (result.done) await result.done.catch(() => {});
        if (await has(config, video?.id)) {
          return { outcome: 'skipped', destPath };
        }
        throw createAdapterError('VERIFY_PENDING', 'Transfer still pending verification');
      }

      if (result?.skipped && result.reason === 'duplicate') {
        if (await has(config, video?.id)) {
          return { outcome: 'skipped', destPath };
        }
        throw createAdapterError('VERIFY_PENDING', 'Duplicate reported without index entry');
      }

      const task = result?.task;
      if (task) {
        onAbort = () => {
          if (task.id != null) {
            vault.queue?.cancel?.(task.id);
          }
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted) onAbort();

        const emitUploadProgress = (fraction) => {
          onProgress?.({
            videoId: video?.id,
            stage: 'upload',
            fraction: Number(fraction) || 0,
            speedBps: Number(task.speedBps) || 0,
            uploaderLabel: task.metadata?.uploaderLabel || null,
            uploaderType: task.metadata?.uploaderType || null,
          });
        };

        if (task.metadata?.uploaderLabel || task.metadata?.uploaderType) {
          emitUploadProgress(0);
        }

        if (typeof task.onProgress === 'function') {
          unsubscribe = task.onProgress((fraction) => {
            emitUploadProgress(fraction);
          });
        }

        await result.done;

        if (task.status === 'cancelled' || signal?.aborted) {
          throw createAdapterError('CANCELLED', 'Upload cancelled');
        }
        if (task.status === 'failed') {
          throw createAdapterError('UPLOAD_FAILED', 'UPLOAD_FAILED: transfer failed');
        }
      }

      if (!(await has(config, video?.id))) {
        throw createAdapterError('VERIFY_PENDING', 'Upload finished but entry not yet indexed');
      }

      return { outcome: 'saved', destPath: config?.encrypt ? `${destPath}.tvenc` : destPath };
    } finally {
      if (onAbort) {
        signal?.removeEventListener('abort', onAbort);
      }
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
      if (masterSecret) {
        zeroize(masterSecret);
      }
    }
  }

  return {
    check,
    has,
    existingIds,
    upload,
    hasActiveTransfer: async (config, destPath) => {
      try {
        const chatId = parseChatId(config?.chatId);
        const vault = await resolveVault(chatId);
        return Boolean(hasActiveTransfer(vault, destPath, chatId));
      } catch {
        return false;
      }
    },
  };
}

module.exports = { createVaultAdapter };
