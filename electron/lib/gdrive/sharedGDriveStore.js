const fs = require('fs');
const path = require('path');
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

function copyTokensIfMissing(accountDb, sharedDb) {
  if (!accountDb || !sharedDb) return;
  const sharedHasAuth = Boolean(
    sharedDb.gdriveTokenGet?.('refresh_token') || sharedDb.gdriveTokenGet?.('access_token'),
  );
  if (sharedHasAuth) return;
  const accountHasAuth = Boolean(
    accountDb.gdriveTokenGet?.('refresh_token') || accountDb.gdriveTokenGet?.('access_token'),
  );
  if (!accountHasAuth) return;
  for (const key of TOKEN_KEYS) {
    const val = accountDb.gdriveTokenGet?.(key);
    if (val != null && val !== '') {
      sharedDb.gdriveTokenSet?.(key, val);
    }
  }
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

  copyTokensIfMissing(accountDb, sharedDb);

  if (hasSharedGDriveData(sharedDb) || !hasSharedGDriveData(accountDb)) {
    return;
  }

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
  hasSharedGDriveData,
  migrateAccountGDriveToSharedDb,
  findActiveSharedGDriveVaultId,
};
