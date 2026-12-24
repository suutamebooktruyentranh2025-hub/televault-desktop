const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const { dirMarker, createVaultEntry, pathInTrash } = require('@televault/core');
const { openIndexDb } = require('../../../db/indexDb');
const { registerBrowseHandlers } = require('../browseHandlers');

test('Vault search pages matching paths and inherited tags using the saved ignore list', async () => {
  const db = openIndexDb(':memory:');
  try {
    for (let i = 0; i < 105; i++) {
      db.upsert({ messageId: i + 1, path: `/Books/${String(i).padStart(3, '0')}.cbz`, size: 1, sha256: 'hash', mtime: new Date() });
    }
    db.upsert({ messageId: 200, path: '/Books/000.cbz', size: 2, sha256: 'newer', mtime: new Date() });
    db.upsert({ messageId: 201, path: '/Books/ignored.pdf', size: 1, sha256: 'hash', mtime: new Date() });
    db.setFolderTags('/Books/', ['Truyện']);
    const handlers = new Map();
    registerBrowseHandlers({ handle: (name, handler) => handlers.set(name, handler) }, {
      isReady: () => true,
      getDb: () => db,
      getIgnoredFormats: () => 'pdf',
    });

    const search = handlers.get('vault:search');
    const first = await search({}, { query: 'truyen', tags: ['Truyện'] });
    assert.equal(first.files.length, 100);
    assert.equal(first.files[0].messageId, 200);
    assert.equal(first.nextCursor, '/Books/099.cbz');
    const last = await search({}, { query: 'truyen', tags: ['Truyện'], cursor: first.nextCursor });
    assert.deepEqual(last.files.map((file) => file.path), [
      '/Books/100.cbz', '/Books/101.cbz', '/Books/102.cbz', '/Books/103.cbz', '/Books/104.cbz',
    ]);
    assert.equal(last.nextCursor, null);

    db.upsert({
      messageId: 200,
      path: pathInTrash(first.files[0].path),
      size: 2,
      sha256: 'newer',
      mtime: new Date(),
    });
    const refreshed = await search({}, { query: 'truyen', tags: ['Truyện'] });
    assert.equal(refreshed.files.some((file) => file.messageId === 200), false);
    assert.equal(refreshed.files.length, 100);
    assert.equal(refreshed.nextCursor, '/Books/100.cbz');
  } finally {
    db.close();
  }
});

test('an older Vault search stops between batches when superseded', async () => {
  const db = openIndexDb(':memory:');
  const handlers = new Map();
  const sender = { isDestroyed: () => false };
  try {
    for (let i = 0; i < 520; i++) {
      db.upsert({ messageId: i + 1, path: `/Books/${i}.cbz`, size: 1, sha256: 'hash', mtime: new Date() });
    }
    registerBrowseHandlers({ handle: (name, handler) => handlers.set(name, handler) }, {
      isReady: () => true,
      getDb: () => db,
    });
    const search = handlers.get('vault:search');
    const previous = search({ sender }, { query: 'not-present' });
    const current = search({ sender }, { query: 'Books' });
    assert.equal((await previous).cancelled, true);
    assert.equal((await current).files.length, 100);
  } finally {
    db.close();
  }
});

test('vault:getFoldersDetails returns metadata for requested folder paths', async () => {
  const all = [
    dirMarker({ messageId: 10, path: '/Others/A-BOUT! Phần 2 (CBZ)/', tags: ['Học đường'] }),
    createVaultEntry({
      messageId: 101,
      path: '/Others/A-BOUT! Phần 2 (CBZ)/Chap 01.cbz',
      size: 5000,
      sha256: 'a'.repeat(64),
      mtime: new Date('2024-05-01T10:00:00.000Z'),
      tags: [],
    }),
    createVaultEntry({
      messageId: 102,
      path: '/Others/A-BOUT! Phần 2 (CBZ)/Chap 02.cbz',
      size: 7000,
      sha256: 'b'.repeat(64),
      mtime: new Date('2024-05-02T10:00:00.000Z'),
      tags: [],
    }),
  ];

  const handlers = {};
  const mockIpcMain = {
    handle: (name, fn) => {
      handlers[name] = fn;
    },
  };
  const ctx = {
    isReady: () => true,
    getDb: () => ({
      getAll: () => all,
    }),
  };

  registerBrowseHandlers(mockIpcMain, ctx);

    assert.ok(typeof handlers['vault:getFoldersDetails'] === 'function');

    const res = await handlers['vault:getFoldersDetails']({}, {
      paths: ['/Others/A-BOUT! Phần 2 (CBZ)/', '/Nonexistent/'],
    });

    assert.equal(res.ok, true);
    assert.equal(res.folders.length, 2);

    const aboutFolder = res.folders[0];
    assert.equal(aboutFolder.path, '/Others/A-BOUT! Phần 2 (CBZ)/');
    assert.equal(aboutFolder.name, 'A-BOUT! Phần 2 (CBZ)');
    assert.equal(aboutFolder.size, 12000);
    assert.equal(aboutFolder.fileCount, 2);
    assert.equal(aboutFolder.totalFiles, 2);
    assert.equal(aboutFolder.mtime, new Date('2024-05-02T10:00:00.000Z').toISOString());

    const emptyFolder = res.folders[1];
    assert.equal(emptyFolder.path, '/Nonexistent/');
    assert.equal(emptyFolder.name, 'Nonexistent');
    assert.equal(emptyFolder.size, 0);
    assert.equal(emptyFolder.fileCount, 0);
});

test('vault:allTags returns tag index without triggering network resync', async () => {
  const handlers = {};
  const mockIpcMain = {
    handle: (name, fn) => {
      handlers[name] = fn;
    },
  };
  let channelCalled = false;
  const mockDb = {
    reconcileFolderTagsFromMarkers: () => {},
    foldersByTag: () => ({
      'Truyện xưa': ['/Others/Tiết Nhơn Quý Chinh Đông (CBZ)/'],
    }),
    allTags: () => ({
      'Truyện xưa': 5,
      'OrphanedTag': 1, // tag with no folders in foldersByTag
    }),
    allTagNames: () => ['OrphanedTag', 'Truyện xưa'],
  };
  const ctx = {
    isReady: () => true,
    getDb: () => mockDb,
    getChannel: () => ({
      resyncDirMarkers: async () => {
        channelCalled = true;
      },
    }),
  };

  registerBrowseHandlers(mockIpcMain, ctx);
  assert.ok(typeof handlers['vault:allTags'] === 'function');

  const res = await handlers['vault:allTags']({}, {});
  assert.equal(res.ok, true);
  assert.deepEqual(res.names, ['OrphanedTag', 'Truyện xưa']);
  assert.equal(res.tags['Truyện xưa'], 5);
  assert.equal(channelCalled, false, 'vault:allTags should never call channel network resync');
});

test('vault:search supports multi-token and separator-normalized queries (e.g. Win breaker)', async () => {
  const db = openIndexDb(':memory:');
  try {
    db.upsert({ messageId: 1, path: '/Manga/Wind Breaker/Ch01.cbz', size: 1, sha256: 'h1', mtime: new Date() });
    db.upsert({ messageId: 2, path: '/Manga/Wind_Breaker-Ch02.cbz', size: 1, sha256: 'h2', mtime: new Date() });
    db.upsert({ messageId: 3, path: '/Manga/One Piece/Ch01.cbz', size: 1, sha256: 'h3', mtime: new Date() });
    const handlers = new Map();
    registerBrowseHandlers({ handle: (name, handler) => handlers.set(name, handler) }, {
      isReady: () => true,
      getDb: () => db,
    });

    const search = handlers.get('vault:search');
    const res = await search({}, { query: 'Win breaker' });
    assert.equal(res.ok, true);
    assert.deepEqual(
      res.files.map((f) => f.path),
      ['/Manga/Wind Breaker/Ch01.cbz', '/Manga/Wind_Breaker-Ch02.cbz'],
    );
  } finally {
    db.close();
  }
});

test('openIndexDb migrates legacy files table without search_text and backfills existing rows', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const Database = require('better-sqlite3');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-search-migrate-'));
  const dbPath = path.join(tmpDir, 'legacy.db');
  try {
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE files(
        message_id INTEGER PRIMARY KEY,
        path TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        mtime TEXT NOT NULL,
        local_path TEXT,
        last_used TEXT,
        td_file_id INTEGER
      );
      INSERT INTO files(message_id, path, size, sha256, mtime)
      VALUES (10, '/Manga/Wind_Breaker - Vol.01.cbz', 100, 'abc', '2025-01-01T00:00:00.000Z');
    `);
    legacy.close();

    const db = openIndexDb(dbPath);
    try {
      const res = await db.searchPage({ query: 'win breaker' });
      assert.equal(res.files.length, 1);
      assert.equal(res.files[0].path, '/Manga/Wind_Breaker - Vol.01.cbz');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
