const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { openIndexDb } = require('../db/indexDb');

const TOKEN_KEYS = [
  'client_id',
  'client_secret',
  'access_token',
  'refresh_token',
  'expiry',
  'email',
];

const STATE_KEYS = [
  'ignored_extensions',
  'allowed_extensions',
  'temp_download_dir',
  'conflict_policy',
  'propagate_deletes',
  'poll_interval_ms',
  'auto_sync_after_scan',
  'is_paused',
  'last_connected_email',
  'changes_page_token',
  'last_scan_at',
  'cache_ready',
  'cache_status',
  'cache_last_sync_at',
];

/**
 * Return the path to the shared GDrive sync SQLite database for a Shared Vault.
 *
 * @param {string} rootUserDataPath
 * @param {string | number} vaultChatId
 * @returns {string}
 */
function getSharedGDriveDbPath(rootUserDataPath, vaultChatId) {
  return path.join(rootUserDataPath, 'shared-vaults', String(vaultChatId), 'gdrive-sync.db');
}

function readVaultIgnoredFormats(rootUserDataPath, vaultChatId) {
  const id = Number(vaultChatId);
  if (!Number.isSafeInteger(id) || id === 0) return undefined;
  const dbPath = getSharedGDriveDbPath(rootUserDataPath, id);
  if (!fs.existsSync(dbPath)) return undefined;
  try {
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      return db.prepare("SELECT value FROM gdrive_state WHERE key = 'ignored_extensions'").get()?.value;
    } finally {
      db.close();
    }
  } catch (error) {
    console.warn('[GDrive] Could not read Vault search filters:', error.message);
    return undefined;
  }
}

/**
 * Check whether an indexDb instance contains any GDrive sync progress or configuration.
 *
 * @param {ReturnType<typeof openIndexDb> | null | undefined} db
 * @returns {boolean}
 */
function hasSharedGDriveData(db) {
  if (!db) return false;
  if ((db.gdriveManifestAll?.() || []).length > 0) return true;
  if ((db.gdriveSyncQueueGetAll?.() || []).length > 0) return true;
  if ((db.gdriveSubscriptionsAll?.() || []).length > 0) return true;
  if ((db.gdriveCacheNodesCount?.() || 0) > 0) return true;
  return false;
}

function hasGDriveAuthTokens(db) {
  if (!db || typeof db.gdriveTokenGet !== 'function') return false;
  return Boolean(db.gdriveTokenGet('refresh_token') || db.gdriveTokenGet('access_token'));
}

function readTokensFromDb(sourceDb) {
  if (!sourceDb || typeof sourceDb.gdriveTokenGet !== 'function') return null;
  const tokens = {};
  let hasAny = false;
  for (const key of TOKEN_KEYS) {
    const val = sourceDb.gdriveTokenGet(key);
    if (val != null && val !== '') {
      tokens[key] = String(val);
      hasAny = true;
    }
  }
  return hasAny ? tokens : null;
}

function writeTokensToDb(tokens, targetDb) {
  if (!tokens || !targetDb) return;
  const apply = () => {
    for (const key of TOKEN_KEYS) {
      const val = tokens[key];
      if (val != null && val !== '') {
        targetDb.gdriveTokenSet?.(key, String(val));
      } else if (typeof targetDb.gdriveTokenDelete === 'function') {
        targetDb.gdriveTokenDelete(key);
      }
    }
  };
  if (typeof targetDb.gdriveTransaction === 'function') {
    targetDb.gdriveTransaction(apply);
  } else {
    apply();
  }
}

function copyTokens(accountDb, sharedDb) {
  const tokens = readTokensFromDb(accountDb);
  if (tokens) {
    writeTokensToDb(tokens, sharedDb);
  }
}

function readVaultGDriveTokens(rootUserDataPath, vaultChatId) {
  if (!rootUserDataPath || vaultChatId == null || vaultChatId === '') return null;
  const id = Number(vaultChatId);
  if (!Number.isSafeInteger(id) || id === 0) return null;
  const dbPath = getSharedGDriveDbPath(rootUserDataPath, id);
  if (!fs.existsSync(dbPath)) return null;
  let db = null;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const rows = db.prepare('SELECT key, value FROM gdrive_tokens').all();
    const allowed = new Set(TOKEN_KEYS);
    const tokens = {};
    let hasAny = false;
    for (const row of rows) {
      if (row && allowed.has(row.key) && row.value != null && row.value !== '') {
        tokens[row.key] = String(row.value);
        hasAny = true;
      }
    }
    return hasAny ? tokens : null;
  } catch (error) {
    console.warn('[GDrive] Could not read vault GDrive tokens:', error.message);
    return null;
  } finally {
    try {
      db?.close?.();
    } catch {}
  }
}

function readVaultGDriveAuthSummary(rootUserDataPath, vaultChatId) {
  const tokens = readVaultGDriveTokens(rootUserDataPath, vaultChatId);
  if (!tokens) return { connected: false, email: '' };
  const connected = Boolean(tokens.refresh_token || tokens.access_token);
  return {
    connected,
    email: connected ? (tokens.email || '') : '',
  };
}

/**
 * One-time migration of account-local GDrive sync progress, cache, tokens, and
 * settings into the Shared Vault's `gdrive-sync.db` when the shared store is empty.
 *
 * @param {ReturnType<typeof openIndexDb>} accountDb
 * @param {ReturnType<typeof openIndexDb>} sharedDb
 */
function migrateAccountGDriveToSharedDb(accountDb, sharedDb) {
  if (!accountDb || !sharedDb || accountDb === sharedDb) return;

  sharedDb.gdriveTransaction(() => {
    if (sharedDb.gdriveStateGet('account_migration_complete') === '1') return;
    if (!hasSharedGDriveData(sharedDb) && !sharedDb.gdriveTokenGet('refresh_token')
      && !sharedDb.gdriveTokenGet('access_token')) {
      copyAccountGDriveData(accountDb, sharedDb);
    }
    sharedDb.gdriveStateSet('account_migration_complete', '1');
  });
}

function copyAccountGDriveData(accountDb, sharedDb) {
  copyTokens(accountDb, sharedDb);
  for (const sub of accountDb.gdriveSubscriptionsAll?.() || []) {
    sharedDb.gdriveSubscriptionAdd?.({
      driveId: sub.driveId,
      drivePath: sub.drivePath,
      vaultPath: sub.vaultPath,
      isFolder: Boolean(sub.isFolder),
    });
    if (sub.enabled === false) {
      sharedDb.gdriveSubscriptionSetEnabled?.(sub.driveId, false);
    }
  }

  for (const row of accountDb.gdriveManifestAll?.() || []) {
    sharedDb.gdriveManifestUpsert?.({
      driveFileId: row.driveFileId,
      drivePath: row.drivePath,
      vaultPath: row.vaultPath,
      md5: row.md5 || null,
      sha256: row.sha256,
      size: row.size,
      driveModifiedTime: row.driveModifiedTime,
    });
  }

  for (const key of STATE_KEYS) {
    const val = accountDb.gdriveStateGet?.(key);
    if (val != null) {
      sharedDb.gdriveStateSet?.(key, String(val));
    }
  }

  for (const err of accountDb.gdriveSyncErrorsAll?.() || []) {
    sharedDb.gdriveSyncErrorAdd?.({
      driveFileId: err.driveFileId,
      fileName: err.fileName,
      drivePath: err.drivePath,
      vaultPath: err.vaultPath,
      size: err.size,
      modifiedTime: err.modifiedTime,
      errorMessage: err.errorMessage,
    });
  }

  const queueItems = accountDb.gdriveSyncQueueGetAll?.() || [];
  if (queueItems.length > 0 && typeof sharedDb.gdriveSyncQueueAddBatch === 'function') {
    sharedDb.gdriveSyncQueueAddBatch(
      queueItems.map((item) => ({
        driveFileId: item.driveFileId,
        fileName: item.fileName,
        drivePath: item.drivePath,
        vaultPath: item.vaultPath,
        size: item.size,
        modifiedTime: item.modifiedTime,
        md5Checksum: item.md5Checksum || null,
        retryCount: item.retryCount || 0,
      })),
    );
  }

  const cacheNodes = accountDb.gdriveCacheNodesQuerySubtree?.('/') || [];
  if (cacheNodes.length > 0) {
    sharedDb.gdriveCacheNodesUpsertBatch?.(cacheNodes);
  }
}

/**
 * Scan writable Shared Vault ids on disk to find one that already has an active
 * GDrive sync store (`gdrive-sync.db`), preferring vaults with pending queue items.
 *
 * @param {string} rootUserDataPath
 * @param {Array<string | number>} writableChatIds
 * @returns {number | string | null}
 */
function findActiveSharedGDriveVaultId(rootUserDataPath, writableChatIds = []) {
  if (!rootUserDataPath || !Array.isArray(writableChatIds) || writableChatIds.length === 0) {
    return null;
  }

  let fallbackId = null;
  for (const chatId of writableChatIds) {
    const dbPath = getSharedGDriveDbPath(rootUserDataPath, chatId);
    if (!fs.existsSync(dbPath)) continue;
    let db = null;
    try {
      db = openIndexDb(dbPath);
      const queueCount = db.gdriveSyncQueueCount?.() || 0;
      if (queueCount > 0) {
        return chatId;
      }
      if (fallbackId == null && hasSharedGDriveData(db)) {
        fallbackId = chatId;
      }
    } catch {
      // Ignore unreadable/corrupt candidate db
    } finally {
      try {
        db?.close?.();
      } catch {}
    }
  }
  return fallbackId;
}

module.exports = {
  getSharedGDriveDbPath,
  readVaultIgnoredFormats,
  hasSharedGDriveData,
  hasGDriveAuthTokens,
  readTokensFromDb,
  writeTokensToDb,
  copyTokens,
  readVaultGDriveTokens,
  readVaultGDriveAuthSummary,
  migrateAccountGDriveToSharedDb,
  findActiveSharedGDriveVaultId,
};
