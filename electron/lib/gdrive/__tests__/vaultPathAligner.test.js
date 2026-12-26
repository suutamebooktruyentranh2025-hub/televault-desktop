const test = require('node:test');
const assert = require('node:assert/strict');
const { planVaultPathAlignment, applyVaultPathAlignment } = require('../vaultPathAligner');

function makeFixture({ entries, subs, cacheNodes, manifests = [] }) {
  const nodesById = new Map(cacheNodes.map((n) => [n.id, n]));
  const manifestById = new Map(manifests.map((m) => [m.driveFileId, { ...m }]));
  const renamed = [];

  const db = {
    gdriveSubscriptionsAll: () => subs,
    gdriveManifestAll: () => [...manifestById.values()],
    gdriveManifestGet: (id) => manifestById.get(id) || null,
    gdriveManifestUpsert: (m) => manifestById.set(m.driveFileId, { ...m }),
    gdriveCacheNodesGet: (id) => nodesById.get(id) || null,
    gdriveCacheNodesListFiles: () => cacheNodes.filter((n) => !n.isFolder && !n.trashed),
  };

  const vault = {
    chatId: -1004310533766,
    renameFile: async (messageId, newPath, expected) => {
      renamed.push({ messageId, newPath, expected });
      return true;
    },
  };

  const svc = {
    db,
    vault,
    _disposed: false,
    _vaultEntries: () => entries,
  };

  return { svc, db, renamed, manifestById };
}

test('plans moves for manifest-linked and unique NFC name+size unlinked files outside subscriptions', () => {
  const subs = [
    { driveId: 'sub1', isFolder: 1, enabled: 1, drivePath: 'Ebooks', vaultPath: '/GDrive/Ebooks/' },
  ];
  const cacheNodes = [
    { id: 'sub1', parentId: 'root', name: 'Ebooks', isFolder: 1, trashed: 0, drivePath: '/Ebooks/' },
    { id: 'sub-dir', parentId: 'sub1', name: 'Sub', isFolder: 1, trashed: 0, drivePath: '/Ebooks/Sub/' },
    { id: 'f1', parentId: 'sub1', name: 'Truyện A.cbz'.normalize('NFD'), size: 100, isFolder: 0, trashed: 0, drivePath: '/Ebooks/Truyện A.cbz' },
    { id: 'f2', parentId: 'sub-dir', name: 'Unlinked.cbz', size: 200, isFolder: 0, trashed: 0, drivePath: '/Ebooks/Sub/Unlinked.cbz' },
    { id: 'f3a', parentId: 'sub1', name: 'DupName.cbz', size: 300, isFolder: 0, trashed: 0, drivePath: '/Ebooks/A/DupName.cbz' },
    { id: 'f3b', parentId: 'sub1', name: 'DupName.cbz', size: 300, isFolder: 0, trashed: 0, drivePath: '/Ebooks/B/DupName.cbz' },
  ];
  const entries = [
    { messageId: 1, path: '/Others/Truyện A.cbz'.normalize('NFC'), size: 100, sha256: 'sha1' },
    { messageId: 2, path: '/Others/Unlinked.cbz', size: 200, sha256: 'sha2' },
    { messageId: 3, path: '/Others/DupName.cbz', size: 300, sha256: 'sha3' },
    { messageId: 4, path: '/Others/OnlyInVault.cbz', size: 400, sha256: 'sha4' },
    { messageId: 5, path: '/GDrive/Ebooks/AlreadyRight.cbz', size: 500, sha256: 'sha5' },
  ];
  const manifests = [
    { driveFileId: 'f1', vaultPath: '/Others/Truyện A.cbz'.normalize('NFC'), sha256: 'sha1', size: 100 },
  ];

  const { svc } = makeFixture({ entries, subs, cacheNodes, manifests });
  const plan = planVaultPathAlignment(svc);

  assert.equal(plan.items.length, 2);
  assert.equal(plan.skippedDuplicates, 0);
  assert.deepEqual(
    plan.items.map((i) => [i.messageId, i.toPath]),
    [
      [1, '/GDrive/Ebooks/Truyện A.cbz'],
      [2, '/GDrive/Ebooks/Sub/Unlinked.cbz'],
    ],
  );
});

test('skips duplicates when SHA-256 already exists in subscribed folder or target path is occupied', () => {
  const subs = [
    { driveId: 'sub1', isFolder: 1, enabled: 1, drivePath: 'Ebooks', vaultPath: '/GDrive/Ebooks/' },
  ];
  const cacheNodes = [
    { id: 'sub1', parentId: 'root', name: 'Ebooks', isFolder: 1, trashed: 0, drivePath: '/Ebooks/' },
    { id: 'f1', parentId: 'sub1', name: 'SameSha.cbz', size: 100, isFolder: 0, trashed: 0, drivePath: '/Ebooks/New/SameSha.cbz' },
    { id: 'f2', parentId: 'sub1', name: 'Occupied.cbz', size: 200, isFolder: 0, trashed: 0, drivePath: '/Ebooks/Occupied.cbz' },
  ];
  const entries = [
    { messageId: 10, path: '/GDrive/Ebooks/Old/SameSha.cbz', size: 100, sha256: 'dup-sha' },
    { messageId: 11, path: '/Others/SameSha.cbz', size: 100, sha256: 'dup-sha' },
    { messageId: 12, path: '/GDrive/Ebooks/Occupied.cbz', size: 200, sha256: 'other-sha' },
    { messageId: 13, path: '/Others/Occupied.cbz', size: 200, sha256: 'unique-sha' },
  ];

  const { svc } = makeFixture({ entries, subs, cacheNodes });
  const plan = planVaultPathAlignment(svc);

  assert.equal(plan.items.length, 0);
  assert.equal(plan.skippedDuplicates, 2);
});

test('applyVaultPathAlignment calls vault.renameFile, updates manifest, and reports progress', async () => {
  const subs = [
    { driveId: 'sub1', isFolder: 1, enabled: 1, drivePath: 'Ebooks', vaultPath: '/GDrive/Ebooks/' },
  ];
  const cacheNodes = [
    { id: 'sub1', parentId: 'root', name: 'Ebooks', isFolder: 1, trashed: 0, drivePath: '/Ebooks/' },
    { id: 'f1', parentId: 'sub1', name: 'Book.cbz', size: 123, isFolder: 0, trashed: 0, drivePath: '/Ebooks/Book.cbz' },
  ];
  const entries = [
    { messageId: 77, path: '/Others/Book.cbz', size: 123, sha256: 'sha77' },
  ];
  const manifests = [
    { driveFileId: 'f1', vaultPath: '/Others/Book.cbz', sha256: 'sha77', size: 123 },
  ];

  const { svc, renamed, manifestById } = makeFixture({ entries, subs, cacheNodes, manifests });
  const plan = planVaultPathAlignment(svc);
  const progressEvents = [];

  const result = await applyVaultPathAlignment(svc, plan, (p) => progressEvents.push(p));

  assert.deepEqual(result, { completed: 1, total: 1, failed: 0 });
  assert.equal(renamed.length, 1);
  assert.deepEqual(renamed[0], {
    messageId: 77,
    newPath: '/GDrive/Ebooks/Book.cbz',
    expected: { vaultPath: '/Others/Book.cbz', sha256: 'sha77' },
  });
  assert.equal(manifestById.get('f1').vaultPath, '/GDrive/Ebooks/Book.cbz');
  assert.deepEqual(progressEvents, [{ completed: 1, total: 1 }]);
});

test('applyVaultPathAlignment continues remaining files when one file fails to rename', async () => {
  const subs = [
    { driveId: 'sub1', isFolder: 1, enabled: 1, drivePath: 'Ebooks', vaultPath: '/GDrive/Ebooks/' },
  ];
  const cacheNodes = [
    { id: 'sub1', parentId: 'root', name: 'Ebooks', isFolder: 1, trashed: 0, drivePath: '/Ebooks/' },
    { id: 'f1', parentId: 'sub1', name: 'Fail.cbz', size: 100, isFolder: 0, trashed: 0, drivePath: '/Ebooks/Fail.cbz' },
    { id: 'f2', parentId: 'sub1', name: 'Ok.cbz', size: 200, isFolder: 0, trashed: 0, drivePath: '/Ebooks/Ok.cbz' },
  ];
  const entries = [
    { messageId: 1, path: '/Others/Fail.cbz', size: 100, sha256: 'sha1' },
    { messageId: 2, path: '/Others/Ok.cbz', size: 200, sha256: 'sha2' },
  ];

  const { svc } = makeFixture({ entries, subs, cacheNodes });
  svc.vault.renameFile = async (messageId) => {
    if (messageId === 1) throw new Error('rename_target_exists');
    return true;
  };
  const plan = planVaultPathAlignment(svc);
  assert.equal(plan.items[0].manifestDriveFileId, 'f1');
  assert.equal(plan.items[1].manifestDriveFileId, 'f2');
  const result = await applyVaultPathAlignment(svc, plan);

  assert.deepEqual(result, { completed: 1, total: 2, failed: 1, error: 'rename_target_exists' });
});

test('name and size fallback updates only compatible stale manifests', async () => {
  for (const sha256 of ['same', 'different']) {
    const { svc, manifestById } = makeFixture({
      entries: [{ messageId: 1, path: '/Others/a', size: 20, sha256 }],
      subs: [{ driveId: 's', isFolder: 1, enabled: 1, drivePath: 'Books', vaultPath: '/GDrive/Books/' }],
      cacheNodes: [
        { id: 's', name: 'Books', isFolder: 1, drivePath: '/Books/' },
        { id: 'f', parentId: 's', name: 'a', size: 20, drivePath: '/Books/a' },
      ],
      manifests: [{ driveFileId: 'f', vaultPath: '/old/a', sha256: 'same' }],
    });
    const plan = planVaultPathAlignment(svc);
    const result = await applyVaultPathAlignment(svc, plan);
    assert.equal(result.completed, sha256 === 'same' ? 1 : 0);
    assert.equal(manifestById.get('f').vaultPath, sha256 === 'same' ? '/GDrive/Books/a' : '/old/a');
  }
});

function fallbackFixture(manifests) {
  return makeFixture({
    entries: [{ messageId: 1, path: '/Others/a', size: 20, sha256: 'aaa' }],
    subs: [{ driveId: 's', isFolder: 1, enabled: 1, drivePath: 'Books', vaultPath: '/GDrive/Books/' }],
    cacheNodes: [
      { id: 's', name: 'Books', isFolder: 1, drivePath: '/Books/' },
      { id: 'B', parentId: 's', name: 'a', size: 20, drivePath: '/Books/a' },
    ],
    manifests,
  });
}

test('a missing linked node cannot borrow another Drive file’s target', () => {
  const { svc } = fallbackFixture([
    { driveFileId: 'A', vaultPath: '/Others/a', sha256: 'aaa' },
    { driveFileId: 'B', vaultPath: '/GDrive/Books/a', sha256: 'bbb' },
  ]);
  assert.deepEqual(planVaultPathAlignment(svc).items, []);
});

test('alignment preserves a manifest changed before or during rename', async () => {
  for (const before of [true, false]) {
    const { svc, manifestById } = fallbackFixture([
      { driveFileId: 'B', vaultPath: '/old/a', sha256: 'aaa' },
    ]);
    const plan = planVaultPathAlignment(svc);
    const replace = () => manifestById.set('B', { driveFileId: 'B', vaultPath: '/other/a', sha256: 'bbb' });
    if (before) replace();
    let calls = 0;
    svc.vault.renameFile = async () => { calls++; replace(); return true; };
    const result = await applyVaultPathAlignment(svc, plan);
    assert.equal(calls, before ? 0 : 1);
    assert.equal(result.error, 'align_source_changed');
    assert.equal(manifestById.get('B').vaultPath, '/other/a');
  }
});
