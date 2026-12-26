const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { createZipFromDirectoryAsync, extractZipToDirectory } = require('./zipStore');
const { getSharedGDriveDbPath } = require('../gdrive/sharedGDriveStore');
const { getSharedVaultIndexDbPath } = require('../vault/vaultIndexStore');

const MANIFEST_NAME = 'manifest.json';
const BACKUP_FORMAT = 'televault-backup-v1';

function normalizeVaultChatId(chatId) {
  const id = String(chatId ?? '');
  if (!/^-?[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
    throw new Error('backup_invalid_vault_chat_id');
  }
  return id;
}

function apiCredentialsFileName(accountId) {
  return `televault-tg-api-${accountId}.json`;
}

/**
 * Clear OAuth tokens from a DB file copy (safe backup).
 * @param {string} dbPath
 */
function sanitizeDbCopyForSafeBackup(dbPath) {
  const db = new Database(dbPath);
  try {
    db.pragma('secure_delete = ON');
    db.exec('DELETE FROM gdrive_tokens; VACUUM');
  } finally {
    db.close();
  }
}

/**
 * Copy live index.db to dest using SQLite backup API when possible.
 * @param {string} sourceDbPath
 * @param {string} destDbPath
 * @param {(ratio: number) => void} [onProgress]
 */
async function copyIndexDb(sourceDbPath, destDbPath, onProgress) {
  if (!fs.existsSync(sourceDbPath)) {
    throw new Error('index.db_not_found');
  }
  fs.mkdirSync(path.dirname(destDbPath), { recursive: true });
  const source = new Database(sourceDbPath, { readonly: true, fileMustExist: true });
  try {
    if (typeof onProgress === 'function') {
      await source.backup(destDbPath, {
        progress({ totalPages, remainingPages }) {
          if (totalPages > 0) {
            onProgress(Math.max(0, Math.min(1, (totalPages - remainingPages) / totalPages)));
          }
          return 50;
        },
      });
    } else {
      await source.backup(destDbPath);
    }
  } finally {
    source.close();
  }
}

function copyDirectoryRecursive(sourceDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  fs.cpSync(sourceDir, destDir, { recursive: true });
}

function collectFilesRecursive(rootDir, out = []) {
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const absPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(absPath, out);
    } else if (entry.isFile()) {
      out.push(absPath);
    }
  }
  return out;
}

async function copyDirectoryRecursiveAsync(sourceDir, destDir, onFileProgress, precollectedFiles = null) {
  const files = precollectedFiles ?? collectFilesRecursive(sourceDir);
  await fs.promises.mkdir(destDir, { recursive: true });
  for (let i = 0; i < files.length; i += 1) {
    const srcFile = files[i];
    const rel = path.relative(sourceDir, srcFile);
    const destFile = path.join(destDir, rel);
    await fs.promises.mkdir(path.dirname(destFile), { recursive: true });
    try {
      await fs.promises.copyFile(srcFile, destFile);
    } catch (err) {
      // TDLib actively creates/removes transient files while running.
      if (err?.code !== 'ENOENT') throw err;
      const sourceGone = await fs.promises.stat(srcFile).then(
        () => false,
        (statError) => statError.code === 'ENOENT',
      );
      if (!sourceGone) throw err;
    }
    onFileProgress?.({ completed: i + 1, total: files.length });
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * @param {{
 *   accountDir: string,
 *   userDataPath: string,
 *   accountId: string,
 *   zipPath: string,
 *   includeSessions?: boolean,
 *   appVersion?: string,
 *   gdriveVaultChatIds?: Array<string|number>,
 *   vaultIndexChatIds?: Array<string|number>,
 *   onProgress?: (event: { stage: string, percent: number, completed?: number, total?: number }) => void,
 * }} opts
 */
async function createAppBackupArchive(opts) {
  const include_sessions = Boolean(opts.includeSessions);
  const staging_dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-backup-stage-'));
  let lastPercent = 0;
  const emit = (stage, percent, extra = {}) => {
    const clamped = Math.max(lastPercent, Math.min(100, Math.round(percent)));
    lastPercent = clamped;
    opts.onProgress?.({ stage, percent: clamped, ...extra });
  };
  try {
    emit('copying_db', 10);
    const staged_db = path.join(staging_dir, 'index.db');
    await copyIndexDb(
      path.join(opts.accountDir, 'index.db'),
      staged_db,
      (ratio) => emit('copying_db', 10 + ratio * 25),
    );
    if (!include_sessions) {
      sanitizeDbCopyForSafeBackup(staged_db);
    }
    emit('copying_db', 40);

    const gdriveTargets = [];
    for (const chatId of new Set((opts.gdriveVaultChatIds || []).map(normalizeVaultChatId))) {
      const source = getSharedGDriveDbPath(opts.userDataPath, chatId);
      if (fs.existsSync(source)) {
        gdriveTargets.push({ chatId, source, staged: getSharedGDriveDbPath(staging_dir, chatId) });
      }
    }
    const vaultIndexTargets = [];
    for (const chatId of new Set((opts.vaultIndexChatIds || []).map(normalizeVaultChatId))) {
      const source = getSharedVaultIndexDbPath(opts.userDataPath, chatId);
      if (fs.existsSync(source)) {
        vaultIndexTargets.push({ chatId, source, staged: getSharedVaultIndexDbPath(staging_dir, chatId) });
      }
    }

    const totalVaultDbs = gdriveTargets.length + vaultIndexTargets.length;
    let copiedVaultDbs = 0;
    const gdriveVaultChatIds = [];
    for (const target of gdriveTargets) {
      await copyIndexDb(target.source, target.staged);
      if (!include_sessions) sanitizeDbCopyForSafeBackup(target.staged);
      gdriveVaultChatIds.push(target.chatId);
      copiedVaultDbs += 1;
      emit('copying_vaults', 40 + (copiedVaultDbs / totalVaultDbs) * 20, {
        completed: copiedVaultDbs,
        total: totalVaultDbs,
      });
    }

    const vaultIndexChatIds = [];
    for (const target of vaultIndexTargets) {
      await copyIndexDb(target.source, target.staged);
      vaultIndexChatIds.push(target.chatId);
      copiedVaultDbs += 1;
      emit('copying_vaults', 40 + (copiedVaultDbs / totalVaultDbs) * 20, {
        completed: copiedVaultDbs,
        total: totalVaultDbs,
      });
    }

    if (include_sessions) {
      const td_source = path.join(opts.accountDir, 'td');
      const api_source = path.join(opts.userDataPath, apiCredentialsFileName(opts.accountId));
      const hasTd = fs.existsSync(td_source);
      const hasApi = fs.existsSync(api_source);
      const tdFiles = hasTd ? collectFilesRecursive(td_source) : [];
      const totalSessionFiles = tdFiles.length + (hasApi ? 1 : 0);

      if (totalSessionFiles > 0) {
        emit('copying_sessions', 60, { completed: 0, total: totalSessionFiles });
      }
      if (hasTd) {
        await copyDirectoryRecursiveAsync(
          td_source,
          path.join(staging_dir, 'td'),
          ({ completed }) => {
            emit('copying_sessions', 60 + (completed / totalSessionFiles) * 15, {
              completed,
              total: totalSessionFiles,
            });
          },
          tdFiles,
        );
      }
      if (hasApi) {
        await fs.promises.copyFile(api_source, path.join(staging_dir, apiCredentialsFileName(opts.accountId)));
        emit('copying_sessions', 75, {
          completed: totalSessionFiles,
          total: totalSessionFiles,
        });
      }
    }

    const manifest = {
      format: BACKUP_FORMAT,
      appVersion: opts.appVersion || '0.0.0',
      accountId: opts.accountId,
      createdAt: new Date().toISOString(),
      includesSessions: include_sessions,
      ...(gdriveVaultChatIds.length > 0 ? { gdriveVaultChatIds } : {}),
      ...(vaultIndexChatIds.length > 0 ? { vaultIndexChatIds } : {}),
    };
    fs.writeFileSync(path.join(staging_dir, MANIFEST_NAME), JSON.stringify(manifest, null, 2), 'utf8');

    const packStart = include_sessions ? 75 : 60;
    await createZipFromDirectoryAsync(staging_dir, opts.zipPath, ({ completed, total }) => {
      const ratio = total > 0 ? completed / total : 1;
      emit('packing', packStart + ratio * (98 - packStart), { completed, total });
    });
    emit('done', 100);
    return { ok: true, includesSessions: include_sessions, zipPath: opts.zipPath };
  } finally {
    fs.rmSync(staging_dir, { recursive: true, force: true });
  }
}

/**
 * @param {{
 *   zipPath: string,
 *   accountDir: string,
 *   userDataPath: string,
 *   accountId: string,
 * }} opts
 */
async function restoreAppBackupArchive(opts) {
  const extract_dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-backup-extract-'));
  try {
    extractZipToDirectory(opts.zipPath, extract_dir);
    const manifest_path = path.join(extract_dir, MANIFEST_NAME);
    if (!fs.existsSync(manifest_path)) {
      throw new Error('backup_manifest_missing');
    }
    const manifest = JSON.parse(fs.readFileSync(manifest_path, 'utf8'));
    if (manifest.format !== BACKUP_FORMAT) {
      throw new Error('backup_format_unsupported');
    }
    const staged_db = path.join(extract_dir, 'index.db');
    if (!fs.existsSync(staged_db)) {
      throw new Error('backup_db_missing');
    }

    const vaultChatIds = manifest.gdriveVaultChatIds ?? [];
    if (!Array.isArray(vaultChatIds)) throw new Error('backup_invalid_vault_chat_ids');
    const stagedVaults = [...new Set(vaultChatIds.map(normalizeVaultChatId))].map((chatId) => ({
      source: getSharedGDriveDbPath(extract_dir, chatId),
      dest: getSharedGDriveDbPath(opts.userDataPath, chatId),
    }));

    const indexChatIds = manifest.vaultIndexChatIds ?? [];
    if (!Array.isArray(indexChatIds)) throw new Error('backup_invalid_vault_chat_ids');
    const stagedIndexes = [...new Set(indexChatIds.map(normalizeVaultChatId))].map((chatId) => ({
      source: getSharedVaultIndexDbPath(extract_dir, chatId),
      dest: getSharedVaultIndexDbPath(opts.userDataPath, chatId),
    }));

    for (const dbPath of [
      staged_db,
      ...stagedVaults.map(({ source }) => source),
      ...stagedIndexes.map(({ source }) => source),
    ]) {
      const db = new Database(dbPath, { readonly: true, fileMustExist: true });
      try {
        if (db.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('backup_db_invalid');
      } finally {
        db.close();
      }
    }

    fs.mkdirSync(opts.accountDir, { recursive: true });
    const dest_db = path.join(opts.accountDir, 'index.db');
    // Remove WAL/SHM leftovers so restored DB opens cleanly.
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const stale_path = `${dest_db}${suffix === '' ? '' : suffix}`;
      if (suffix === '') continue;
      if (fs.existsSync(stale_path)) fs.unlinkSync(stale_path);
    }
    fs.copyFileSync(staged_db, dest_db);

    for (const { source, dest } of [...stagedVaults, ...stagedIndexes]) {
      await copyIndexDb(source, dest);
    }

    const includes_sessions = Boolean(manifest.includesSessions);
    if (includes_sessions) {
      const td_source = path.join(extract_dir, 'td');
      const td_dest = path.join(opts.accountDir, 'td');
      if (fs.existsSync(td_dest)) {
        fs.rmSync(td_dest, { recursive: true, force: true });
      }
      if (fs.existsSync(td_source)) {
        copyDirectoryRecursive(td_source, td_dest);
      }
      const api_name = apiCredentialsFileName(opts.accountId);
      const api_source = path.join(extract_dir, api_name);
      if (fs.existsSync(api_source)) {
        fs.copyFileSync(api_source, path.join(opts.userDataPath, api_name));
      }
    }

    return {
      ok: true,
      includesSessions: includes_sessions,
      accountId: manifest.accountId || opts.accountId,
      appVersion: manifest.appVersion,
    };
  } finally {
    fs.rmSync(extract_dir, { recursive: true, force: true });
  }
}

module.exports = {
  BACKUP_FORMAT,
  sanitizeDbCopyForSafeBackup,
  copyIndexDb,
  copyDirectoryRecursiveAsync,
  createAppBackupArchive,
  restoreAppBackupArchive,
  apiCredentialsFileName,
};
