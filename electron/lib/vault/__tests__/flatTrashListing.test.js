const test = require('node:test');
const assert = require('node:assert/strict');
const { isInTrash, isDir, isTrashFolder, pathFromTrash } = require('@televault/core');
const { serializeEntry } = require('../../ipc/vault/vaultShared');

test('serializeEntry: includes originalPath for trashed entries and null for normal entries', () => {
  const mockDb = {
    folderTagsIndex() {
      return {};
    },
  };

  const normalEntry = {
    messageId: 101,
    path: '/GDrive/Books/Ushio.cbz',
    size: 50000000,
    sha256: 'abc123sha',
    mtime: new Date('2026-01-01T00:00:00Z'),
  };

  const trashedEntry = {
    messageId: 102,
    path: '/Rác/GDrive/Books/Ushio.cbz',
    size: 50000000,
    sha256: 'abc123sha',
    mtime: new Date('2026-01-01T00:00:00Z'),
  };

  const serializedNormal = serializeEntry(mockDb, normalEntry);
  assert.equal(serializedNormal.name, 'Ushio.cbz');
  assert.equal(serializedNormal.originalPath, null);

  const serializedTrashed = serializeEntry(mockDb, trashedEntry);
  assert.equal(serializedTrashed.name, 'Ushio.cbz');
  assert.equal(serializedTrashed.originalPath, '/GDrive/Books/Ushio.cbz');
});

test('original paths are recoverable for files at every depth of Trash', () => {
  const allEntries = [
    { messageId: 1, path: '/GDrive/Doc.pdf', size: 10 },
    { messageId: 2, path: '/Rác/GDrive/Manga/Volume 1.cbz', size: 20 },
    { messageId: 3, path: '/Rác/Deep/Nested/Folder/Sub/item.zip', size: 30 },
    { messageId: 4, path: '/Rác/root_deleted.txt', size: 40 },
    { messageId: 5, path: '/Rác/EmptyFolder/', size: 0 }, // dir marker
  ];

  const base = '/Rác/';
  assert.ok(isTrashFolder(base));

  const flatTrashFiles = allEntries.filter((e) => isInTrash(e.path) && !isDir(e));
  assert.equal(flatTrashFiles.length, 3);
  assert.deepEqual(
    flatTrashFiles.map((e) => e.path),
    [
      '/Rác/GDrive/Manga/Volume 1.cbz',
      '/Rác/Deep/Nested/Folder/Sub/item.zip',
      '/Rác/root_deleted.txt',
    ]
  );

  const restoredPaths = flatTrashFiles.map((e) => pathFromTrash(e.path));
  assert.deepEqual(restoredPaths, [
    '/GDrive/Manga/Volume 1.cbz',
    '/Deep/Nested/Folder/Sub/item.zip',
    '/root_deleted.txt',
  ]);
});

test('flat trash views isolate deleted files and group stories by original location', () => {
  const { registerBrowseHandlers } = require('../../ipc/vault/browseHandlers');
  const handlers = {};
  const paths = ['/Books/Series/live.cbz', '/Rác/', '/Rác/Empty/', '/Rác/Books/Series/1.cbz',
    '/Rác/Books/Series/2.cbz', '/Rác/root.txt', '/Rác/Other/Series/3.cbz'];
  const db = {
    getAll: () => paths.map((path, i) => ({ path, messageId: i + 1, size: i, mtime: new Date(0) })),
    folderTagsIndex: () => ({}),
  };
  registerBrowseHandlers({ handle(key, fn) { handlers[key] = fn; } }, { isReady: () => true, getDb: () => db });
  const files = handlers['vault:getFlatFiles'];
  const stories = handlers['vault:getFlatStories'];
  assert.deepEqual(files(null, { trash: true }).files.map(f => f.messageId), [7, 6, 5, 4]);
  assert.equal(files(null, { trash: true }).files[0].originalPath, '/Other/Series/3.cbz');
  assert.deepEqual(files(null).files.map(f => f.messageId), [1]);
  assert.deepEqual(stories(null, { trash: true }).folders.map(f => [f.path, f.totalFiles, f.size]), [
    ['/Rác/Books/Series/', 2, 7], ['/Rác/Other/Series/', 1, 6],
  ]);
  assert.deepEqual(stories(null).folders.map(f => f.path), ['/Books/Series/']);
});

test('flat views report whether Trash can be emptied even when no rows match', () => {
  const { registerBrowseHandlers } = require('../../ipc/vault/browseHandlers');
  const handlers = {};
  const entries = [{ path: '/Rác/' }, { path: '/active.txt' }];
  const db = { getAll: () => entries, folderTagsIndex: () => ({}) };
  registerBrowseHandlers({ handle(key, fn) { handlers[key] = fn; } }, { isReady: () => true, getDb: () => db });
  const stories = () => handlers['vault:getFlatStories'](null, { trash: true });
  const files = () => handlers['vault:getFlatFiles'](null, { trash: true });
  assert.equal(stories().counts.hasTrashItems, false);
  assert.equal(files().counts.hasTrashItems, false);
  entries.push({ path: '/Rác/Empty/' });
  assert.equal(files().files.length, 0);
  assert.equal(files().counts.hasTrashItems, true);
  entries.push({ path: '/Rác/book.cbz' });
  assert.equal(stories().folders.length, 0);
  assert.equal(stories().counts.hasTrashItems, true);
});
