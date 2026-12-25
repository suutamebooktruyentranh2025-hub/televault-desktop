const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openIndexDb } = require('../../db/indexDb');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tv-gdrive-cover-'));
}

describe('gdriveCacheFolderChildren cover & format enrichment', () => {
  test('attaches coverDriveFileId, formats, and folderTotalSize to folder rows even when image extensions are ignored', () => {
    const tmp = makeTempDir();
    let db;
    try {
      db = openIndexDb(path.join(tmp, 'gdrive.db'));
      const now = new Date().toISOString();

      db.gdriveCacheNodesUpsertBatch([
        {
          id: 'fld_midnight',
          parentId: 'root',
          name: 'Midnight',
          mimeType: 'application/vnd.google-apps.folder',
          isFolder: 1,
          size: 0,
          modifiedTime: '2026-12-17T00:00:00Z',
          drivePath: '/Midnight/',
          cachedAt: now,
        },
        {
          id: 'img_midnight_cover',
          parentId: 'fld_midnight',
          name: 'cover.jpg',
          mimeType: 'image/jpeg',
          isFolder: 0,
          size: 200_000,
          modifiedTime: '2026-12-17T00:00:00Z',
          drivePath: '/Midnight/cover.jpg',
          cachedAt: now,
        },
        {
          id: 'vol_midnight_1',
          parentId: 'fld_midnight',
          name: 'Midnight 01.cbz',
          mimeType: 'application/x-cbz',
          isFolder: 0,
          size: 100_000_000,
          modifiedTime: '2026-12-17T00:00:00Z',
          drivePath: '/Midnight/Midnight 01.cbz',
          cachedAt: now,
        },
        {
          id: 'vol_midnight_2',
          parentId: 'fld_midnight',
          name: 'Midnight 01.mobi',
          mimeType: 'application/x-mobipocket-ebook',
          isFolder: 0,
          size: 50_000_000,
          modifiedTime: '2026-12-17T00:00:00Z',
          drivePath: '/Midnight/Midnight 01.mobi',
          cachedAt: now,
        },
        // Nested wrapper folder case: /One Piece/CBZ/poster.png
        {
          id: 'fld_op',
          parentId: 'root',
          name: 'One Piece',
          mimeType: 'application/vnd.google-apps.folder',
          isFolder: 1,
          size: 0,
          modifiedTime: '2026-12-01T00:00:00Z',
          drivePath: '/One Piece/',
          cachedAt: now,
        },
        {
          id: 'fld_op_cbz',
          parentId: 'fld_op',
          name: 'CBZ',
          mimeType: 'application/vnd.google-apps.folder',
          isFolder: 1,
          size: 0,
          modifiedTime: '2026-12-01T00:00:00Z',
          drivePath: '/One Piece/CBZ/',
          cachedAt: now,
        },
        {
          id: 'img_op_poster',
          parentId: 'fld_op_cbz',
          name: 'poster.png',
          mimeType: 'image/png',
          isFolder: 0,
          size: 310_000,
          modifiedTime: '2026-12-01T00:00:00Z',
          drivePath: '/One Piece/CBZ/poster.png',
          cachedAt: now,
        },
        {
          id: 'vol_op_1',
          parentId: 'fld_op_cbz',
          name: 'Vol 01.cbz',
          mimeType: 'application/x-cbz',
          isFolder: 0,
          size: 120_000_000,
          modifiedTime: '2026-12-01T00:00:00Z',
          drivePath: '/One Piece/CBZ/Vol 01.cbz',
          cachedAt: now,
        },
      ]);

      // Even if user configured ignored_extensions = 'jpg, png' and hideIgnored = true,
      // folder cards must STILL resolve their coverDriveFileId!
      db.gdriveStateSet('ignored_extensions', 'jpg, png');

      const res = db.gdriveCacheFolderChildren({
        parentId: 'root',
        hideIgnored: true,
        limit: 25,
        offset: 0,
      });

      assert.equal(res.items.length, 2);
      const midnight = res.items.find((i) => i.id === 'fld_midnight');
      assert.equal(midnight.coverDriveFileId, 'img_midnight_cover');
      assert.equal(midnight.coverRevision, '2026-12-17T00:00:00Z');
      assert.deepEqual(midnight.formats, ['cbz', 'mobi']);
      assert.equal(midnight.folderTotalFiles, 2);
      assert.equal(midnight.folderTotalSize, 150_000_000);

      const op = res.items.find((i) => i.id === 'fld_op');
      assert.equal(op.coverDriveFileId, 'img_op_poster');
      assert.deepEqual(op.formats, ['cbz']);
      assert.equal(op.folderTotalFiles, 1);
      assert.equal(op.folderTotalSize, 120_000_000);

      // Verify gdriveCacheAllCoverTargets returns all eligible cover targets across the tree
      const allTargets = db.gdriveCacheAllCoverTargets();
      assert.ok(Array.isArray(allTargets));
      const byId = new Map(allTargets.map((t) => [t.folderId, t]));
      assert.equal(byId.get('fld_midnight')?.driveFileId, 'img_midnight_cover');
      assert.equal(byId.get('fld_op')?.driveFileId, 'img_op_poster');
      assert.equal(byId.has('root'), false);
    } finally {
      db?.close?.();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

test('Drive prefetch follows folder IDs despite wildcard names, duplicate paths and trashed ancestors', (t) => {
  const tmp = makeTempDir();
  let db;
  t.after(() => {
    // Windows keeps SQLite files locked until the connection closes.
    db?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  db = openIndexDb(path.join(tmp, 'drive.db'));
  const folders = [
    ['selected', 'root', 'A_B%'], ['other', 'root', 'AxB9'], ['duplicate', 'root', 'A_B%'],
    ['nested', 'selected', 'Series'], ['trash', 'selected', 'Trash'], ['hidden', 'trash', 'Hidden'],
  ];
  const now = new Date().toISOString();
  db.gdriveCacheNodesUpsertBatch(folders.flatMap(([id, parentId, name]) => {
    const drivePath = parentId === 'root' ? '/' + name + '/' : '/A_B%/' + name + '/';
    return [
      { id, parentId, name, drivePath, isFolder: 1, trashed: id === 'trash' ? 1 : 0, size: 0, mimeType: 'application/vnd.google-apps.folder' },
      { id: 'img_' + id, parentId: id, name: 'cover.jpg', drivePath: drivePath + 'cover.jpg', isFolder: 0, size: 400, mimeType: 'image/jpeg' },
    ];
  }).map(row => ({ ...row, cachedAt: now, modifiedTime: now })));
  const targets = db.gdriveCacheAllCoverTargets('selected');
  assert.deepEqual(targets.map(row => row.folderId).sort(), ['nested', 'selected']);
  assert.ok(targets.every(row => row.coverRevision === now));
  assert.deepEqual(db.gdriveCacheAllCoverTargets('missing'), []);
  const listing = db.gdriveCacheFolderChildren({ parentId: 'selected', includeSubfolders: true });
  assert.deepEqual(listing.items.map(row => row.id).sort(), ['img_nested', 'img_selected']);
  const sync = db.gdriveCacheSyncFolderFiles('selected', true);
  assert.deepEqual(sync.files.map(row => row.id).sort(), ['img_nested', 'img_selected']);
});
