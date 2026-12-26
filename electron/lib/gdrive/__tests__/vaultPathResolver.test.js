const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveTargetVaultPath } = require('../vaultPathResolver');

function makeDb(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    gdriveCacheNodesGet: (id) => byId.get(id) || null,
  };
}

test('matches exact file subscription by driveId', () => {
  const node = { id: 'f1', name: 'doc.pdf', drivePath: '/Other/doc.pdf' };
  const subs = [{ driveId: 'f1', isFolder: 0, vaultPath: '/GDrive/Special/doc.pdf' }];
  assert.deepEqual(resolveTargetVaultPath(node, subs, makeDb([node])), {
    targetVaultPath: '/GDrive/Special/doc.pdf',
    relativePath: 'doc.pdf',
  });
});

test('matches ancestor folder subscription via parentId even when renamed or NFD/NFC differs', () => {
  const nodes = [
    { id: 'sub-root', parentId: 'root', name: 'Truyện Đổi Tên', drivePath: '/Truyện Đổi Tên/', isFolder: 1 },
    { id: 'child-dir', parentId: 'sub-root', name: 'Tập 1', drivePath: '/Truyện Đổi Tên/Tập 1/', isFolder: 1 },
    { id: 'file-1', parentId: 'child-dir', name: 'ch1.cbz', drivePath: '/OldName/Tập 1/ch1.cbz', isFolder: 0 },
  ];
  const subs = [
    { driveId: 'sub-root', isFolder: 1, drivePath: '/OldName/'.normalize('NFD'), vaultPath: '/GDrive/Manga/' },
  ];
  assert.deepEqual(resolveTargetVaultPath(nodes[2], subs, makeDb(nodes)), {
    targetVaultPath: '/GDrive/Manga/Tập 1/ch1.cbz',
    relativePath: 'Tập 1/ch1.cbz',
  });
});

test('prefers nearest (deepest) ancestor folder subscription over broader ancestor', () => {
  const nodes = [
    { id: 'root-sub', parentId: 'root', name: 'Library', drivePath: '/Library/', isFolder: 1 },
    { id: 'deep-sub', parentId: 'root-sub', name: 'Comics', drivePath: '/Library/Comics/', isFolder: 1 },
    { id: 'file-1', parentId: 'deep-sub', name: 'one.cbz', drivePath: '/Library/Comics/one.cbz', isFolder: 0 },
  ];
  const subs = [
    { driveId: 'root-sub', isFolder: 1, drivePath: '/Library/', vaultPath: '/GDrive/All/' },
    { driveId: 'deep-sub', isFolder: 1, drivePath: '/Library/Comics/', vaultPath: '/GDrive/Comics/' },
  ];
  assert.deepEqual(resolveTargetVaultPath(nodes[2], subs, makeDb(nodes)), {
    targetVaultPath: '/GDrive/Comics/one.cbz',
    relativePath: 'one.cbz',
  });
});

test('falls back to longest NFC-normalized drivePath prefix when cache parent chain is missing', () => {
  const node = {
    id: 'f1',
    parentId: 'missing',
    name: 'a.cbz',
    drivePath: '/Truyện/Bản đẹp/a.cbz'.normalize('NFD'),
  };
  const subs = [
    { driveId: 's1', isFolder: 1, drivePath: '/Truyện/'.normalize('NFC'), vaultPath: '/GDrive/Root/' },
    { driveId: 's2', isFolder: 1, drivePath: '/Truyện/Bản đẹp/'.normalize('NFC'), vaultPath: '/GDrive/HD/' },
  ];
  assert.deepEqual(resolveTargetVaultPath(node, subs, makeDb([])), {
    targetVaultPath: '/GDrive/HD/a.cbz'.normalize('NFC'),
    relativePath: 'a.cbz',
  });
});

test('falls back to /GoogleDrive/ for unsubscribed files and collapses slashes', () => {
  const node = { id: 'f2', name: 'Unsubscribed.pdf', drivePath: '//Unsubscribed.pdf' };
  assert.deepEqual(resolveTargetVaultPath(node, [], makeDb([])), {
    targetVaultPath: '/GoogleDrive/Unsubscribed.pdf',
    relativePath: 'Unsubscribed.pdf',
  });
});

test('handles cyclic parentId chains safely without infinite loop', () => {
  const nodes = [
    { id: 'a', parentId: 'b', name: 'A', isFolder: 1 },
    { id: 'b', parentId: 'a', name: 'B', isFolder: 1 },
    { id: 'f', parentId: 'a', name: 'loop.bin', drivePath: '/A/loop.bin', isFolder: 0 },
  ];
  assert.deepEqual(resolveTargetVaultPath(nodes[2], [], makeDb(nodes)), {
    targetVaultPath: '/GoogleDrive/A/loop.bin',
    relativePath: 'loop.bin',
  });
});
