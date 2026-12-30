const fs = require('fs');
const os = require('os');
const path = require('path');
const { isEncryptedEntry, entryDisplayName, entryName } = require('@televault/core');
const { readHeader, decryptToFile, zeroize } = require('../crypto/tvencFormat');
const { TvencWrongPassphraseError } = require('../crypto/tvencKeyService');

const VIDEO_EXTS = new Set(['.mp4', '.m4v', '.mkv', '.mov', '.webm', '.avi', '.flv', '.wmv', '.ts', '.mpg', '.mpeg']);

function isUnencryptedVideoName(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.tvenc')) return false;
  return VIDEO_EXTS.has(path.extname(lower));
}

function inspectUploadPaths(localPaths, walkFilesEntries) {
  let totalFiles = 0;
  let unencryptedCount = 0;
  let videoCount = 0;
  let totalBytes = 0;
  const sampleNames = [];

  const recordFile = (fullPath) => {
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) return;
      totalFiles += 1;
      totalBytes += stat.size;
      const base = path.basename(fullPath);
      if (sampleNames.length < 3) sampleNames.push(base);
      if (!base.toLowerCase().endsWith('.tvenc')) {
        unencryptedCount += 1;
        if (isUnencryptedVideoName(base)) videoCount += 1;
      }
    } catch {
      /* ignore inaccessible path */
    }
  };

  for (const localPath of localPaths || []) {
    if (!localPath || !fs.existsSync(localPath)) continue;
    const stat = fs.statSync(localPath);
    if (stat.isDirectory()) {
      for (const { full } of walkFilesEntries(localPath)) {
        recordFile(full);
      }
    } else if (stat.isFile()) {
      recordFile(localPath);
    }
  }

  return {
    ok: true,
    totalFiles,
    unencryptedCount,
    videoCount,
    totalBytes,
    sampleNames,
  };
}

const DECRYPTED_TEMP_DIR = path.join(os.tmpdir(), 'televault-tvenc-open');

function sanitizeTempFileName(name) {
  return path.basename(String(name || 'file')).replace(/[\\/]/g, '_') || 'file';
}

function clearDecryptedTempDir() {
  try {
    if (fs.existsSync(DECRYPTED_TEMP_DIR)) {
      fs.rmSync(DECRYPTED_TEMP_DIR, { recursive: true, force: true });
    }
  } catch {
    /* ignore cleanup errors */
  }
}

/**
 * If `entry` is encrypted (`TVENC1`), resolves its file key and decrypts it to
 * a temp file (or `targetDestPath` when provided).
 * Returns `{ ok: true, localPath, displayName, decryptedTemp }` or `{ ok: false, error, originChatId? }`.
 */
async function maybeDecryptEncryptedFile({
  entry,
  cachedLocalPath,
  tvencKeyService,
  targetDestPath = null,
  allowRawWhenLocked = false,
}) {
  const displayName = entryDisplayName(entry);
  if (!isEncryptedEntry(entry)) {
    return { ok: true, localPath: cachedLocalPath, displayName: entryName(entry), decryptedTemp: false, rawEncrypted: false };
  }
  if (allowRawWhenLocked && (!tvencKeyService || !tvencKeyService.isUnlocked())) {
    return { ok: true, localPath: cachedLocalPath, displayName: entryName(entry), decryptedTemp: false, rawEncrypted: true };
  }
  if (!tvencKeyService) {
    return { ok: false, error: 'tvenc_locked' };
  }

  const header = await readHeader(cachedLocalPath);
  const derived = await tvencKeyService.tryResolveFileKeyForHeader(header);
  if (!derived) {
    return { ok: false, error: 'tvenc_locked', originChatId: header.originChatId };
  }

  const safeName = sanitizeTempFileName(displayName);
  const outPath = targetDestPath || path.join(DECRYPTED_TEMP_DIR, `${entry.messageId}_${safeName}`);
  try {
    await decryptToFile({
      encryptedSourcePath: cachedLocalPath,
      plainDestPath: outPath,
      fileAesKey: derived.aesKeyBytes,
    });
    return {
      ok: true,
      localPath: outPath,
      displayName,
      decryptedTemp: !targetDestPath,
      rawEncrypted: false,
    };
  } finally {
    zeroize(derived.aesKeyBytes);
  }
}

function registerCryptoHandlers(ipcMain, ctx) {
  const getKeyService = () => ctx.getTvencKeyService?.() || null;

  ipcMain.handle('tvenc:getStatus', () => {
    const svc = getKeyService();
    if (!svc) {
      return { ok: true, unlocked: false, hasSavedPassphrase: false, policy: 'after_5m', safeStorageAvailable: false };
    }
    return { ok: true, ...svc.getStatus() };
  });

  ipcMain.handle('tvenc:savePassphrase', async (_evt, { passphrase, chatId } = {}) => {
    try {
      const svc = getKeyService();
      if (!svc) return { ok: false, error: 'not_ready' };
      const targetChatId = chatId ?? ctx.getActiveVaultChatId?.() ?? ctx.getVault?.()?.chatId;
      if (targetChatId == null || !Number.isFinite(Number(targetChatId))) {
        return { ok: false, error: 'vault_unavailable' };
      }
      await svc.savePassphrase(String(passphrase || ''), { primaryChatId: Number(targetChatId) });
      return { ok: true, status: svc.getStatus() };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  ipcMain.handle('tvenc:setAutoLockPolicy', (_evt, { policy } = {}) => {
    try {
      const svc = getKeyService();
      if (!svc) return { ok: false, error: 'not_ready' };
      svc.setAutoLockPolicy(policy);
      return { ok: true, status: svc.getStatus() };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  ipcMain.handle('tvenc:lockSession', () => {
    const svc = getKeyService();
    if (!svc) return { ok: false, error: 'not_ready' };
    svc.lockSession();
    return { ok: true, status: svc.getStatus() };
  });

  ipcMain.handle('tvenc:lockDevice', () => {
    const svc = getKeyService();
    if (!svc) return { ok: false, error: 'not_ready' };
    svc.lockDevice();
    return { ok: true, status: svc.getStatus() };
  });

  ipcMain.handle('tvenc:unlockFile', async (_evt, { messageId, chatId, passphrase, rememberInKeychain = true, policyOverride = null } = {}) => {
    try {
      const svc = getKeyService();
      if (!svc) return { ok: false, error: 'not_ready' };

      let entry = null;
      let targetVault = null;
      if (chatId != null && ctx.getSharedVaults) {
        const inst = ctx.getSharedVaults()?.getInstance?.(Number(chatId));
        entry = inst?.db?.getByMessageId?.(messageId) || null;
        targetVault = inst?.vaultService || null;
      } else {
        entry = ctx.getDb?.()?.getByMessageId?.(messageId) || null;
        targetVault = ctx.getVault?.() || null;
      }
      if (!entry) return { ok: false, error: 'not_found' };

      let localPath = entry.localPath;
      if (!localPath || !fs.existsSync(localPath)) {
        if (!targetVault) return { ok: false, error: 'not_cached' };
        const { done } = targetVault.enqueueDownload(entry);
        localPath = await done;
      }

      const header = await readHeader(localPath);
      const derived = await svc.unlockHeaderWithPassphrase(header, String(passphrase || ''), {
        rememberInKeychain: Boolean(rememberInKeychain),
        policyOverride: policyOverride || null,
      });
      zeroize(derived.aesKeyBytes);
      return { ok: true, status: svc.getStatus() };
    } catch (e) {
      if (e instanceof TvencWrongPassphraseError) {
        return { ok: false, error: 'wrong_passphrase' };
      }
      return { ok: false, error: String(e?.message || e) };
    }
  });
}

module.exports = {
  DECRYPTED_TEMP_DIR,
  sanitizeTempFileName,
  clearDecryptedTempDir,
  inspectUploadPaths,
  maybeDecryptEncryptedFile,
  registerCryptoHandlers,
};
