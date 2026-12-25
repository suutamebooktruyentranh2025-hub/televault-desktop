const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

/**
 * Resolve the single-source-of-truth SQLite index path for any Telegram vault
 * channel (whether opened as personal primary vault, secondary owned vault, or
 * shared vault).
 *
 * @param {string} rootUserDataPath
 * @param {string | number} chatId
 * @returns {string}
 */
function getSharedVaultIndexDbPath(rootUserDataPath, chatId) {
  if (!rootUserDataPath || typeof rootUserDataPath !== 'string') {
    throw new Error('Invalid rootUserDataPath for vault index');
  }
  const str = String(chatId ?? '').trim();
  const num = Number(str);
  if (!str || !/^-?[1-9]\d*$/.test(str) || !Number.isSafeInteger(num) || num === 0) {
    throw new Error(`Invalid vault chatId: ${chatId}`);
  }
  return path.join(rootUserDataPath, 'shared-vaults', str, 'index.db');
}

/**
 * Check read-only whether a shared vault index DB exists on disk with >= 1 entry.
 * Used as timeout fallback during `isVaultChat()` when account-local `files` is empty.
 *
 * @param {string | null | undefined} rootUserDataPath
 * @param {string | number | null | undefined} chatId
 * @returns {boolean}
 */
function hasSharedVaultIndexEntries(rootUserDataPath, chatId) {
  if (!rootUserDataPath || chatId == null || chatId === '') return false;
  let dbPath;
  try {
    dbPath = getSharedVaultIndexDbPath(rootUserDataPath, chatId);
  } catch {
    return false;
  }
  if (!fs.existsSync(dbPath)) return false;
  let db = null;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const row = db.prepare('SELECT 1 FROM files LIMIT 1').get();
    return Boolean(row);
  } catch {
    return false;
  } finally {
    try {
      db?.close?.();
    } catch {}
  }
}

/**
 * Idempotently migrate/merge a primary personal vault's Telegram channel index
 * (files, file_tags, folder_tags, last_message_id, pending journal & transfers)
 * from `accounts/<id>/index.db` into `<rootUserDataPath>/shared-vaults/<chatId>/index.db`.
 *
 * Safe for both brand-new shared index DBs and existing shared index DBs:
 * - Preserves existing `sharedVaultDb` folder_tags even when upserting dir markers.
 * - Never resurrects deleted files (when shared DB is already populated with
 *   `last_message_id > 0`, skips account entries with `messageId <= sharedLast`).
 * - Clears migrated journal/transfer rows from `accountDb` after commit so they
 *   do not linger or re-trigger stale resume banners.
 * - Re-runs if `sharedVaultDb` is empty while `accountDb` has entries (e.g.,
 *   after restoring a legacy app backup onto a fresh machine).
 *
 * @param {ReturnType<import('../db/indexDb').openIndexDb>} accountDb
 * @param {ReturnType<import('../db/indexDb').openIndexDb>} sharedVaultDb
 * @param {string | number} chatId
 * @returns {{ migrated: boolean, entriesCopied: number }}
 */
function migratePrimaryVaultIndexToShared(accountDb, sharedVaultDb, chatId) {
  if (!accountDb || !sharedVaultDb || accountDb === sharedVaultDb) {
    return { migrated: false, entriesCopied: 0 };
  }
  const chatIdStr = String(chatId ?? '').trim();
  if (!chatIdStr) return { migrated: false, entriesCopied: 0 };

  const alreadyMigrated = accountDb.getSetting?.('primary_vault_index_migrated') === chatIdStr;
  const sharedCount = typeof sharedVaultDb.countEntries === 'function' ? sharedVaultDb.countEntries() : 0;
  const accountCount = typeof accountDb.countEntries === 'function' ? accountDb.countEntries() : 0;

  if (alreadyMigrated && (sharedCount > 0 || accountCount === 0)) {
    return { migrated: false, entriesCopied: 0 };
  }

  const accountEntries = typeof accountDb.getAll === 'function' ? accountDb.getAll() : [];
  const accountFolderTags = typeof accountDb.folderTagsIndex === 'function' ? accountDb.folderTagsIndex() : {};
  const accountLastMsgId = typeof accountDb.getLastMessageId === 'function' ? accountDb.getLastMessageId() : 0;
  const accountJournal = typeof accountDb.journalPending === 'function' ? accountDb.journalPending() : [];
  const accountTransfers = typeof accountDb.transfersPending === 'function' ? accountDb.transfersPending() : [];

  let entriesCopied = 0;
  let migratedJournalIds = [];
  let migratedTransferIds = [];

  const runMigration = () => {
    // Snapshot existing folder tags BEFORE upserting dir markers (which delete/replace folder_tags)
    const preExistingFolderTags =
      typeof sharedVaultDb.folderTagsIndex === 'function' ? sharedVaultDb.folderTagsIndex() : {};

    const sharedEntries = typeof sharedVaultDb.getAll === 'function' ? sharedVaultDb.getAll() : [];
    const existingIds = new Set(sharedEntries.map((e) => e.messageId));
    const maxIdByPath = new Map();
    for (const e of sharedEntries) {
      const prev = maxIdByPath.get(e.path) || 0;
      if (e.messageId > prev) maxIdByPath.set(e.path, e.messageId);
    }

    const sharedLast =
      typeof sharedVaultDb.getLastMessageId === 'function' ? (sharedVaultDb.getLastMessageId() || 0) : 0;
    const sharedIsPopulated = sharedCount > 0 && sharedLast > 0;

    for (const entry of accountEntries) {
      if (existingIds.has(entry.messageId)) continue;
      // Do not resurrect files already deleted on Telegram when shared DB has scanned past this message_id
      if (sharedIsPopulated && entry.messageId <= sharedLast) continue;
      const existingPathMaxId = maxIdByPath.get(entry.path) || 0;
      if (existingPathMaxId > entry.messageId) continue;

      sharedVaultDb.upsert?.(entry);
      maxIdByPath.set(entry.path, entry.messageId);
      entriesCopied += 1;
    }

    if (typeof sharedVaultDb.folderTagsIndex === 'function' && typeof sharedVaultDb.setFolderTags === 'function') {
      const postUpsertFolderTags = sharedVaultDb.folderTagsIndex();
      const allFolderPaths = new Set([
        ...Object.keys(preExistingFolderTags),
        ...Object.keys(postUpsertFolderTags),
        ...Object.keys(accountFolderTags),
      ]);
      for (const folderPath of allFolderPaths) {
        const pre = Array.isArray(preExistingFolderTags[folderPath]) ? preExistingFolderTags[folderPath] : [];
        const post = Array.isArray(postUpsertFolderTags[folderPath]) ? postUpsertFolderTags[folderPath] : [];
        const acc = Array.isArray(accountFolderTags[folderPath]) ? accountFolderTags[folderPath] : [];
        const merged = [...new Set([...pre, ...post, ...acc])];
        if (merged.length > 0 && (merged.length !== post.length || !merged.every((tag) => post.includes(tag)))) {
          sharedVaultDb.setFolderTags(folderPath, merged);
        }
      }
    }

    if (typeof sharedVaultDb.setLastMessageId === 'function' && accountLastMsgId > sharedLast) {
      sharedVaultDb.setLastMessageId(accountLastMsgId);
    }

    if (
      accountJournal.length > 0 &&
      typeof sharedVaultDb.journalPending === 'function' &&
      typeof sharedVaultDb.journalAdd === 'function' &&
      sharedVaultDb.journalPending().length === 0
    ) {
      for (const item of accountJournal) {
        sharedVaultDb.journalAdd(item.op, item.args);
        if (item.id != null) migratedJournalIds.push(item.id);
      }
    }

    if (
      accountTransfers.length > 0 &&
      typeof sharedVaultDb.transfersPending === 'function' &&
      typeof sharedVaultDb.transferAdd === 'function' &&
      sharedVaultDb.transfersPending().length === 0
    ) {
      for (const tr of accountTransfers) {
        sharedVaultDb.transferAdd({
          kind: tr.kind,
          label: tr.label,
          localPath: tr.localPath,
          destPath: tr.destPath,
          messageId: tr.messageId,
          size: tr.size || 0,
        });
        if (tr.id != null) migratedTransferIds.push(tr.id);
      }
    }
  };

  if (typeof sharedVaultDb.gdriveTransaction === 'function') {
    sharedVaultDb.gdriveTransaction(runMigration);
  } else {
    runMigration();
  }

  // Only after sharedVaultDb commits, remove migrated journal/transfers from accountDb
  for (const jId of migratedJournalIds) {
    accountDb.journalRemove?.(jId);
  }
  for (const tId of migratedTransferIds) {
    accountDb.transferRemove?.(tId);
  }

  accountDb.setSetting?.('primary_vault_index_migrated', chatIdStr);
  return { migrated: true, entriesCopied };
}

module.exports = {
  getSharedVaultIndexDbPath,
  hasSharedVaultIndexEntries,
  migratePrimaryVaultIndexToShared,
};
