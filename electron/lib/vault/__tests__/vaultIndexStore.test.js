const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openIndexDb } = require('../../db/indexDb');
const {
  getSharedVaultIndexDbPath,
  migratePrimaryVaultIndexToShared,
} = require('../vaultIndexStore');

describe('vaultIndexStore', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-index-store-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('getSharedVaultIndexDbPath resolves valid chatId and rejects invalid or traversal inputs', () => {
    assert.equal(
      getSharedVaultIndexDbPath(tmpDir, -1004310533766),
      path.join(tmpDir, 'shared-vaults', '-1004310533766', 'index.db'),
    );
    assert.equal(
      getSharedVaultIndexDbPath(tmpDir, '-1004310533766'),
      path.join(tmpDir, 'shared-vaults', '-1004310533766', 'index.db'),
    );
    assert.throws(() => getSharedVaultIndexDbPath(tmpDir, '../evil'), /invalid/i);
    assert.throws(() => getSharedVaultIndexDbPath(tmpDir, 0), /invalid/i);
    assert.throws(() => getSharedVaultIndexDbPath(tmpDir, 'NaN'), /invalid/i);
  });

  test('migratePrimaryVaultIndexToShared copies files, tags, folder_tags, journal, transfers, and last_message_id into empty shared DB', () => {
    const accountDb = openIndexDb(path.join(tmpDir, 'account.db'));
    const sharedDb = openIndexDb(path.join(tmpDir, 'shared.db'));

    try {
      accountDb.upsert({
        messageId: 100,
        path: '/Comics/Vol1.cbz',
        size: 1234,
        sha256: 'sha-100',
        mtime: new Date('2026-12-20T00:00:00Z'),
        tags: ['manga', 'fav'],
      });
      accountDb.setFolderTags('/Comics/', ['manga']);
      accountDb.setLastMessageId(100);
      accountDb.journalAdd('renameFile', { messageId: 100, newPath: '/Comics/Vol1.cbz' });
      accountDb.transferAdd({
        kind: 'download',
        label: 'Vol1.cbz',
        localPath: '/tmp/v1.cbz',
        destPath: '/Comics/Vol1.cbz',
        messageId: 100,
        size: 1234,
      });

      const res = migratePrimaryVaultIndexToShared(accountDb, sharedDb, -1004310533766);
      assert.equal(res.migrated, true);
      assert.equal(res.entriesCopied, 1);

      const all = sharedDb.getAll();
      assert.equal(all.length, 1);
      assert.equal(all[0].messageId, 100);
      assert.deepEqual(all[0].tags.sort(), ['fav', 'manga']);
      assert.deepEqual(sharedDb.folderTagsIndex(), { '/Comics/': ['manga'] });
      assert.equal(sharedDb.getLastMessageId(), 100);
      assert.equal(sharedDb.journalPending().length, 1);
      assert.equal(sharedDb.transfersPending().length, 1);
      // Migrated journal & transfer rows must be cleared from accountDb after commit
      assert.equal(accountDb.journalPending().length, 0);
      assert.equal(accountDb.transfersPending().length, 0);
      assert.equal(accountDb.getSetting('primary_vault_index_migrated'), '-1004310533766');

      // Second call is a no-op when already migrated and sharedDb is populated
      const res2 = migratePrimaryVaultIndexToShared(accountDb, sharedDb, -1004310533766);
      assert.equal(res2.migrated, false);
    } finally {
      accountDb.close();
      sharedDb.close();
    }
  });

  test('migratePrimaryVaultIndexToShared merges non-destructively into existing shared DB and re-migrates if shared DB is empty', () => {
    const accountDb = openIndexDb(path.join(tmpDir, 'account2.db'));
    const sharedDb = openIndexDb(path.join(tmpDir, 'shared2.db'));

    try {
      accountDb.upsert({
        messageId: 200,
        path: '/A.cbz',
        size: 500,
        sha256: 'sha-a-old',
        mtime: new Date('2026-12-20T00:00:00Z'),
        tags: [],
      });
      accountDb.upsert({
        messageId: 300,
        path: '/B.cbz',
        size: 600,
        sha256: 'sha-b',
        mtime: new Date('2026-12-21T00:00:00Z'),
        tags: [],
      });
      accountDb.setFolderTags('/Comics/', ['action']);
      accountDb.setLastMessageId(300);

      // Existing shared DB already has a newer version of /A.cbz (messageId 250) and a different tag
      sharedDb.upsert({
        messageId: 250,
        path: '/A.cbz',
        size: 550,
        sha256: 'sha-a-new',
        mtime: new Date('2026-12-22T00:00:00Z'),
        tags: [],
      });
      sharedDb.setFolderTags('/Comics/', ['comedy']);
      sharedDb.setLastMessageId(250);

      // Account also has a folder marker for /Comics/ (messageId 260) and a deleted old file (messageId 150 <= sharedLast 250)
      accountDb.upsert({
        messageId: 150,
        path: '/DeletedOnTelegram.cbz',
        size: 100,
        sha256: 'sha-del',
        mtime: new Date('2026-12-19T00:00:00Z'),
        tags: [],
      });
      accountDb.upsert({
        messageId: 260,
        path: '/Comics/',
        size: 0,
        sha256: '',
        mtime: new Date('2026-12-23T00:00:00Z'),
        tags: ['action'],
      });

      const res = migratePrimaryVaultIndexToShared(accountDb, sharedDb, -100999);
      assert.equal(res.migrated, true);

      const byPath = new Map(sharedDb.getAll().map((e) => [e.path, e]));
      assert.equal(byPath.get('/A.cbz').messageId, 250);
      assert.equal(byPath.get('/A.cbz').sha256, 'sha-a-new');
      assert.equal(byPath.get('/B.cbz').messageId, 300);
      // Deleted file with messageId <= sharedLast (250) must NOT be resurrected
      assert.equal(byPath.has('/DeletedOnTelegram.cbz'), false);
      // Existing 'comedy' folder tag must survive folder-marker upsert!
      assert.deepEqual(sharedDb.folderTagsIndex()['/Comics/'].sort(), ['action', 'comedy']);
      assert.equal(sharedDb.getLastMessageId(), 300);

      // Simulate restoring accountDb onto a fresh machine where shared DB is empty even though flag was set
      const freshShared = openIndexDb(path.join(tmpDir, 'shared-fresh.db'));
      try {
        const resFresh = migratePrimaryVaultIndexToShared(accountDb, freshShared, -100999);
        assert.equal(resFresh.migrated, true);
        assert.equal(freshShared.getAll().length, 4);
      } finally {
        freshShared.close();
      }
    } finally {
      accountDb.close();
      sharedDb.close();
    }
  });
});
