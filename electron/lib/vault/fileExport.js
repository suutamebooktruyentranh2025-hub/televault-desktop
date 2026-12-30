const fs = require('fs');
const path = require('path');
const { dialog, BrowserWindow } = require('electron');
const { isDir, isEncryptedEntry } = require('@televault/core');
const { maybeDecryptEncryptedFile } = require('../ipc/cryptoHandlers');

function uniqueDestPath(dir, name) {
  let dest = path.join(dir, name);
  if (!fs.existsSync(dest)) return dest;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 1; i < 1000; i += 1) {
    dest = path.join(dir, `${stem} (${i})${ext}`);
    if (!fs.existsSync(dest)) return dest;
  }
  return path.join(dir, `${stem}_${Date.now()}${ext}`);
}

/**
 * @param {import('../db/indexDb').ReturnType<import('../db/indexDb').openIndexDb>} db
 * @param {{ title?: string }} [opts]
 */
async function resolveSaveAsDirectory(db, opts = {}) {
  const saved = db.getSaveAsDirectory();
  if (saved && fs.existsSync(saved)) return saved;

  const win = BrowserWindow.getFocusedWindow();
  const result = await dialog.showOpenDialog(win, {
    title: opts.title || 'Chọn thư mục tải xuống',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const dir = result.filePaths[0];
  db.setSaveAsDirectory(dir);
  return dir;
}

/**
 * @param {string} localPath
 * @param {string} saveDir
 * @param {string} fileName
 */
function copyToSaveDirectory(localPath, saveDir, fileName) {
  fs.mkdirSync(saveDir, { recursive: true });
  const dest = uniqueDestPath(saveDir, fileName);
  fs.copyFileSync(localPath, dest);
  return dest;
}

/** @param {import('@televault/core').VaultEntry[]} all @param {string} folderPrefix */
function filesInVaultFolder(all, folderPrefix) {
  if (!folderPrefix.endsWith('/')) throw new Error('folderPrefix must end with /');
  return all
    .filter((e) => !isDir(e) && e.path.startsWith(folderPrefix))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** @param {string} folderPrefix */
function folderExportName(folderPrefix) {
  const trimmed = folderPrefix.slice(0, -1);
  if (!trimmed || trimmed === '/') return 'Kho';
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

/**
 * @param {ReturnType<import('../vault/vaultService').VaultService>} vault
 * @param {import('@televault/core').VaultEntry} entry
 */
async function ensureLocalPath(vault, entry) {
  let localPath = entry.localPath;
  if (!localPath || !fs.existsSync(localPath)) {
    const { done } = vault.enqueueDownload(entry);
    localPath = await done;
  }
  if (!localPath || !fs.existsSync(localPath)) {
    throw new Error(`Không tải được ${entry.path.split('/').pop()}`);
  }
  return localPath;
}

/**
 * @param {{ db: import('../db/indexDb').ReturnType<import('../db/indexDb').openIndexDb>, vault: import('../vault/vaultService').VaultService, folderPrefix: string, onProgress?: (current: number, total: number, name: string) => void }} opts
 */
async function exportVaultFolder({ db, settingsDb = db, vault, folderPrefix, tvencKeyService = null, onProgress }) {
  const files = filesInVaultFolder(db.getAll(), folderPrefix);
  if (files.length === 0) {
    throw new Error('Thư mục không có file để lưu');
  }

  const saveDir = await resolveSaveAsDirectory(settingsDb);
  if (!saveDir) return null;

  const rootName = folderExportName(folderPrefix);
  const destRoot = path.join(saveDir, rootName);
  let saved = 0;
  let failed = 0;
  let cancelledCount = 0;
  let completed = 0;

  // Enqueue all uncached files upfront so the Transfer queue & UI show the full folder batch immediately
  const jobs = files.map((entry) => {
    const fileName = entry.path.split('/').pop() || '';
    const hasCached = Boolean(entry.localPath && fs.existsSync(entry.localPath));
    const queued = hasCached ? null : vault.enqueueDownload(entry);
    return { entry, fileName, hasCached, queued };
  });

  onProgress?.(0, files.length, jobs[0]?.fileName || '');

  await Promise.all(
    jobs.map(async ({ entry, fileName, hasCached, queued }) => {
      try {
        const localPath = hasCached ? entry.localPath : await queued.done;
        if (!localPath || !fs.existsSync(localPath)) {
          throw new Error(`Không tải được ${fileName}`);
        }
        const relUnderFolder = entry.path.slice(folderPrefix.length);
        const relativePath = path.join(rootName, relUnderFolder);
        const destDir =
          path.dirname(relativePath) === '.'
            ? saveDir
            : path.join(saveDir, path.dirname(relativePath));
        fs.mkdirSync(destDir, { recursive: true });
        let sourcePath = localPath;
        let outName = path.basename(relativePath);
        let tempDecrypted = false;
        if (isEncryptedEntry(entry)) {
          const decResult = await maybeDecryptEncryptedFile({
            entry,
            cachedLocalPath: localPath,
            tvencKeyService,
            allowRawWhenLocked: true,
          });
          if (!decResult.ok) throw new Error(decResult.error || 'tvenc_locked');
          sourcePath = decResult.localPath;
          outName = decResult.displayName || outName;
          tempDecrypted = Boolean(decResult.decryptedTemp);
        }
        const dest = uniqueDestPath(destDir, outName);
        fs.copyFileSync(sourcePath, dest);
        if (tempDecrypted) {
          try { fs.unlinkSync(sourcePath); } catch { /* ignore */ }
        }
        if (queued?.task) {
          queued.task.metadata = { ...(queued.task.metadata || {}), localPath: dest };
          vault.queue?.onChange?.();
        }
        saved += 1;
      } catch {
        if (queued?.task?.status === 'cancelled') {
          cancelledCount += 1;
        } else {
          failed += 1;
        }
      } finally {
        completed += 1;
        onProgress?.(completed, files.length, fileName);
      }
    }),
  );

  return {
    saved,
    failed,
    cancelledCount,
    cancelled: saved === 0 && failed === 0 && cancelledCount > 0,
    destRoot,
    total: files.length,
  };
}

module.exports = {
  uniqueDestPath,
  resolveSaveAsDirectory,
  copyToSaveDirectory,
  filesInVaultFolder,
  folderExportName,
  exportVaultFolder,
};
