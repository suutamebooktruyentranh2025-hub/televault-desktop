const test = require('node:test');
const assert = require('node:assert/strict');
const { registerBrowseHandlers } = require('../../ipc/vault/browseHandlers');
const { createVaultEntry } = require('@televault/core');

test('vault:getListing returns accurate single-pass folder and file listing', async () => {
  const handlers = new Map();
  const mockIpcMain = {
    handle: (channel, fn) => handlers.set(channel, fn),
  };

  const entries = [
    createVaultEntry({
      messageId: 1,
      path: '/manga/chapter1.cbz',
      size: 5000,
      mtime: new Date('2026-04-01T10:00:00Z'),
    }),
    createVaultEntry({
      messageId: 2,
      path: '/manga/chapter2.cbz',
      size: 6000,
      mtime: new Date('2026-04-02T10:00:00Z'),
    }),
    createVaultEntry({
      messageId: 3,
      path: '/anime/ep1.mkv',
      size: 20000,
      mtime: new Date('2026-03-01T10:00:00Z'),
    }),
    createVaultEntry({
      messageId: 4,
      path: '/readme.txt',
      size: 100,
      mtime: new Date('2026-04-03T10:00:00Z'),
    }),
  ];

  const mockDb = {
    getAll: () => entries,
    folderTagsIndex: () => new Map(),
  };

  const mockCtx = {
    isReady: () => true,
    getDb: () => mockDb,
  };

  registerBrowseHandlers(mockIpcMain, mockCtx);

  const getListing = handlers.get('vault:getListing');
  assert.ok(getListing, 'vault:getListing handler must be registered');

  // Test root listing
  const rootResult = await getListing(null, { folder: '/', sortField: 'name', sortDirection: 'asc' });
  assert.equal(rootResult.ok, true);
  assert.equal(rootResult.folders.length, 2);
  assert.deepEqual(rootResult.folders.map(f => f.name), ['anime', 'manga']);
  assert.equal(rootResult.files.length, 1);
  assert.equal(rootResult.files[0].name, 'readme.txt');

  const mangaFolder = rootResult.folders.find(f => f.name === 'manga');
  assert.equal(mangaFolder.size, 11000);
  assert.equal(mangaFolder.fileCount, 2);
  assert.equal(mangaFolder.totalFiles, 2);

  // Test sorting by size desc
  const sortedResult = await getListing(null, { folder: '/', sortField: 'size', sortDirection: 'desc' });
  assert.deepEqual(sortedResult.folders.map(f => f.name), ['anime', 'manga']);
});

test('Back reuses the cached folder only while the same Vault revision is current', () => {
  const handlers = new Map();
  let revision = 'vault-a:1';
  let reads = 0;
  const db = {
    getBrowseVersion: () => revision,
    getBrowseEntries: () => {
      reads++;
      return [createVaultEntry({ messageId: 1, path: '/' + revision + '.txt', size: 1, mtime: new Date() })];
    },
    folderTagsIndex: () => ({}),
  };
  registerBrowseHandlers({ handle: (key, fn) => handlers.set(key, fn) }, { isReady: () => true, getDb: () => db });
  const list = (version) => handlers.get('vault:getListing')(null, { folder: '/', version });
  const first = list();
  assert.equal(first.version, revision);
  assert.deepEqual(list(first.version), { ok: true, unchanged: true });
  assert.equal(reads, 1);
  revision = 'vault-a:2';
  assert.equal(list(first.version).files[0].name, 'vault-a:2.txt');
  revision = 'vault-b:1';
  assert.equal(list(first.version).files[0].name, 'vault-b:1.txt');
});

test('listing pages span folders and files, locate a target and clamp after deletion', () => {
  const handlers = new Map();
  let revision = 'a';
  let reads = 0;
  const entries = Array.from({ length: 205 }, (_, index) => createVaultEntry({
    messageId: index + 1,
    path: index < 95 ? `/Folder ${index}/a` : `/file-${index}.cbz`,
    size: index,
    mtime: new Date(),
  }));
  const db = {
    getBrowseVersion: () => revision,
    getAll: () => { reads++; return entries; },
    folderTagsIndex: () => ({}),
  };
  registerBrowseHandlers({ handle: (key, fn) => handlers.set(key, fn) }, { isReady: () => true, getDb: () => db });
  const list = (page, opts) => handlers.get('vault:getListing')(null, { folder: '/', sortField: 'size', page, ...opts });
  const first = list(1);
  assert.equal(first.folders.length, 95);
  assert.equal(first.files.length, 5);
  assert.equal(first.counts.fileCount, 110);
  const second = list(2, { version: first.version });
  assert.equal(second.files.length, 100);
  assert.equal(second.files[0].size, 100);
  assert.equal(list(1, { targetPath: '/file-204.cbz' }).pagination.page, 3);
  assert.equal(reads, 1);
  assert.equal(list(1, { sortDirection: 'desc' }).files[0].size, 204);
  entries.splice(200);
  revision = 'b';
  assert.deepEqual(list(3).pagination, { page: 2, pages: 2, size: 100, total: 200 });
  assert.equal(list(undefined).files.length, 105);
});

test('flat pagination separates Trash and live files before grouping and sorting', () => {
  const handlers = new Map();
  const entries = Array.from({ length: 103 }, (_, i) => createVaultEntry({
    messageId: i + 1, path: `/Series${i}/file${i}.cbz`, size: i, mtime: new Date(),
  }));
  entries.push(createVaultEntry({ messageId: 500, path: '/Rác/Series1/a.cbz', size: 500, mtime: new Date() }));
  const db = { getAll: () => entries, folderTagsIndex: () => ({}), getBrowseVersion: () => 'a' };
  registerBrowseHandlers({ handle: (key, fn) => handlers.set(key, fn) }, { isReady: () => true, getDb: () => db });
  for (const [view, rows] of [['getFlatFiles', 'files'], ['getFlatStories', 'folders']]) {
    const list = handlers.get('vault:' + view);
    const last = list(null, { page: 2 });
    assert.equal(last[rows].length, 3);
    assert.equal(last[rows][0].size, 2);
    const trash = list(null, { page: 2, trash: true });
    assert.equal(trash.pagination.total, 1);
    assert.equal(trash[rows][0].size, 500);
  }
});

test('shared listing pages and flat results stay scoped to the selected Vault', () => {
  const { SharedVaultManager } = require('../sharedVaultManager');
  const { registerSharedVaultHandlers } = require('../../ipc/vault/sharedVaultHandlers');
  const handlers = new Map();
  const ipc = { handle: (key, handler) => handlers.set(key, handler) };
  const instances = new Map();
  for (const id of [11, 22]) {
    const entries = Array.from({ length: 105 }, (_, i) => createVaultEntry({
      messageId: i + 1, path: `/Vault${id}-${i}/file.cbz`, size: i, mtime: new Date(),
      localPath: '/private/cache/file.cbz',
    }));
    instances.set(id, { db: {
      getAll: () => entries,
      getBrowseVersion: () => 'revision-' + id,
      folderTagsIndex: () => ({}),
    } });
  }
  const manager = {
    getInstance: (id) => instances.get(id),
    getListing: SharedVaultManager.prototype.getListing,
  };
  const ctx = { getSharedVaults: () => manager };
  registerSharedVaultHandlers(ipc, ctx);
  registerBrowseHandlers(ipc, ctx);
  const list = handlers.get('sharedVault:getListing');
  const first = list(null, { chatId: 11, folder: '/', page: 2, sortField: 'size' });
  assert.equal(first.pagination.total, 105);
  assert.equal(first.folders.length, 5);
  assert.equal(first.folders[0].path, '/Vault11-100/');
  assert.equal(first.counts.folderCount, 105);
  const second = list(null, { chatId: 22, folder: '/', page: 2, sortField: 'size', version: first.version });
  assert.equal(second.folders[0].path, '/Vault22-100/');
  const stories = handlers.get('vault:getFlatStories')(null, { chatId: 11, page: 2 });
  assert.equal(stories.folders.length, 5);
  assert.ok(stories.folders.every((folder) => folder.path.startsWith('/Vault11-')));
  const files = handlers.get('vault:getFlatFiles')(null, { chatId: 22, page: 2 });
  assert.equal(files.files.length, 5);
  assert.ok(files.files.every((file) => file.path.startsWith('/Vault22-') && file.localPath === null));
});
