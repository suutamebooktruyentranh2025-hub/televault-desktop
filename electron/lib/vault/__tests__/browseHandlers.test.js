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

test('vault:getFlatStories recursively aggregates descendant files, subfolder counts, mtime, cover, and formats without double-counting', async () => {
  const handlers = new Map();
  const entries = [
    createVaultEntry({
      messageId: 1,
      path: '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/cover.jpg',
      size: 97_500,
      mtime: new Date('2026-01-01T10:00:00Z'),
    }),
    createVaultEntry({
      messageId: 2,
      path: '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/CBZ - Upscale/Vol 01.cbz',
      size: 150_000_000,
      mtime: new Date('2026-02-01T10:00:00Z'),
    }),
    createVaultEntry({
      messageId: 3,
      path: '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/CustomArc/Deep/Vol 02.cbz',
      size: 200_000_000,
      mtime: new Date('2026-03-01T10:00:00Z'),
    }),
    createVaultEntry({
      messageId: 4,
      path: '/GDrive/Danh sách 2024/Small Story/01.cbz',
      size: 5_000_000,
      mtime: new Date('2026-01-15T10:00:00Z'),
    }),
    // Duplicate path with older messageId should be deduped
    createVaultEntry({
      messageId: 0,
      path: '/GDrive/Danh sách 2024/Small Story/01.cbz',
      size: 999_000_000,
      mtime: new Date('2025-01-01T10:00:00Z'),
    }),
  ];

  const db = {
    getAll: () => entries,
    folderTagsIndex: () => ({}),
    getBrowseVersion: () => 'v1',
  };
  registerBrowseHandlers(
    { handle: (ch, fn) => handlers.set(ch, fn) },
    { isReady: () => true, getDb: () => db },
  );

  const asc = await handlers.get('vault:getFlatStories')(null, { sortField: 'size', sortDirection: 'asc' });
  const desc = await handlers.get('vault:getFlatStories')(null, { sortField: 'size', sortDirection: 'desc' });
  const storyPath = '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/';
  const story = desc.folders.find((f) => f.path === storyPath);

  assert.ok(story, 'story folder must exist');
  assert.equal(story.size, 350_097_500);
  assert.equal(story.fileCount, 1);
  assert.equal(story.folderCount, 2);
  assert.equal(story.totalFiles, 3);
  assert.equal(story.totalFolders, 3);
  assert.equal(story.coverMessageId, 1);
  assert.equal(story.mtime, '2026-03-01T10:00:00.000Z');
  assert.deepEqual(story.formats, ['cbz']);

  // Sorting by size uses recursive total
  assert.equal(desc.folders[0].path, storyPath);
  assert.equal(asc.folders[0].path, '/GDrive/Danh sách 2024/Small Story/');

  // counts.totalFiles counts unique matched files (3 in Seeds + 1 in Small = 4) without double-counting
  assert.equal(desc.counts.totalFiles, 4);
});

test('vault:getFlatStories recursively aggregates nested trashed story folders keeping /Rác/ paths', async () => {
  const handlers = new Map();
  const entries = [
    createVaultEntry({
      messageId: 10,
      path: '/Rác/GDrive/Deleted Story/cover.jpg',
      size: 50_000,
      mtime: new Date('2026-01-01T00:00:00Z'),
    }),
    createVaultEntry({
      messageId: 11,
      path: '/Rác/GDrive/Deleted Story/CustomSub/Deep/Vol 01.cbz',
      size: 100_000_000,
      mtime: new Date('2026-04-01T00:00:00Z'),
    }),
  ];
  const db = {
    getAll: () => entries,
    folderTagsIndex: () => ({}),
    getBrowseVersion: () => 'trash-v1',
  };
  registerBrowseHandlers(
    { handle: (ch, fn) => handlers.set(ch, fn) },
    { isReady: () => true, getDb: () => db },
  );

  const res = await handlers.get('vault:getFlatStories')(null, { trash: true, sortField: 'size', sortDirection: 'desc' });
  const story = res.folders.find((f) => f.path === '/Rác/GDrive/Deleted Story/');
  assert.ok(story, 'trashed story folder must retain /Rác/ prefix');
  assert.equal(story.size, 100_050_000);
  assert.equal(story.fileCount, 1);
  assert.equal(story.folderCount, 1);
  assert.equal(story.totalFiles, 2);
  assert.equal(story.totalFolders, 2);
  assert.equal(res.counts.totalFiles, 2);
});

test('vault:getFlatStories does not let a duplicate entry missing messageId overwrite a valid entry', async () => {
  const handlers = new Map();
  const entries = [
    createVaultEntry({
      messageId: 42,
      path: '/GDrive/KeepMe/01.cbz',
      size: 123_456,
      mtime: new Date('2026-04-01T00:00:00Z'),
    }),
    {
      path: '/GDrive/KeepMe/01.cbz',
      size: 999,
      mtime: new Date('2020-01-01T00:00:00Z'),
    },
  ];
  const db = {
    getAll: () => entries,
    folderTagsIndex: () => ({}),
    getBrowseVersion: () => 'dedupe-v1',
  };
  registerBrowseHandlers(
    { handle: (ch, fn) => handlers.set(ch, fn) },
    { isReady: () => true, getDb: () => db },
  );
  const res = await handlers.get('vault:getFlatStories')(null, { sortField: 'size', sortDirection: 'desc' });
  assert.equal(res.folders[0].size, 123_456);
});

test('vault:getFlatStories collapses MOBI/CBZ and bilingual alias format subfolders into the main story folder', async () => {
  const handlers = new Map();
  const entries = [
    createVaultEntry({ messageId: 1, path: '/GDrive/Cat/Abc/Abc (CBZ)/T01.cbz', size: 1000, mtime: new Date('2026-04-01T00:00:00Z') }),
    createVaultEntry({ messageId: 2, path: '/GDrive/Cat/Abc/Abc (MOBI)/T01.mobi', size: 2000, mtime: new Date('2026-04-02T00:00:00Z') }),
    createVaultEntry({ messageId: 3, path: '/GDrive/Cat/Arya-san bàn bên (Upscale)/Alya Sometimes Hides (Upscale CBZ)/T01.cbz', size: 3000, mtime: new Date('2026-04-03T00:00:00Z') }),
    createVaultEntry({ messageId: 4, path: '/GDrive/Cat/Arya-san bàn bên (Upscale)/Alya Sometimes Hides (Upscale MOBI)/T01.mobi', size: 4000, mtime: new Date('2026-04-04T00:00:00Z') }),
    createVaultEntry({ messageId: 5, path: '/GDrive/Cat/Arika Của Tôi - Watashi No Arika/Arika Của Tôi (CBZ)/T01.cbz', size: 5000, mtime: new Date('2026-04-05T00:00:00Z') }),
    createVaultEntry({ messageId: 6, path: '/GDrive/Danh sách truyện 2024/Story A (CBZ)/T01.cbz', size: 600, mtime: new Date('2026-04-01T00:00:00Z') }),
    createVaultEntry({ messageId: 7, path: '/GDrive/Danh sách truyện 2024/Story B (MOBI)/T01.mobi', size: 700, mtime: new Date('2026-04-01T00:00:00Z') }),
  ];
  const db = {
    getAll: () => entries,
    folderTagsIndex: () => ({}),
    getBrowseVersion: () => 'collapse-v1',
  };
  registerBrowseHandlers(
    { handle: (ch, fn) => handlers.set(ch, fn) },
    { isReady: () => true, getDb: () => db },
  );
  const res = await handlers.get('vault:getFlatStories')(null, { sortField: 'name', sortDirection: 'asc' });
  const paths = res.folders.map((f) => f.path).sort();
  assert.deepEqual(
    paths,
    [
      '/GDrive/Cat/Abc/',
      '/GDrive/Cat/Arika Của Tôi - Watashi No Arika/',
      '/GDrive/Cat/Arya-san bàn bên (Upscale)/',
      '/GDrive/Danh sách truyện 2024/Story A (CBZ)/',
      '/GDrive/Danh sách truyện 2024/Story B (MOBI)/',
    ].sort(),
  );
  const abc = res.folders.find((f) => f.path === '/GDrive/Cat/Abc/');
  assert.equal(abc.size, 3000);
  assert.equal(abc.totalFiles, 2);
  assert.deepEqual(abc.formats, ['cbz', 'mobi']);

  const arya = res.folders.find((f) => f.path === '/GDrive/Cat/Arya-san bàn bên (Upscale)/');
  assert.equal(arya.size, 7000);
  assert.equal(arya.totalFiles, 2);
  assert.deepEqual(arya.formats, ['cbz', 'mobi']);
});
