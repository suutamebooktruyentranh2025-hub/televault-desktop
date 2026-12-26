const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { openIndexDb } = require('../../db/indexDb');
const { GDriveSyncService } = require('../gdriveSyncService');
const { fetchScopedIndex, filterNodesToSubscriptions } = require('../gdriveCacheIndexer');

function openTempDb() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-scoped-scan-'));
  const db = openIndexDb(path.join(tmpDir, 'test.db'));
  return { db, tmpDir };
}

function makeDriveMock() {
  const folders = {
    dir_2024: [
      { id: 'sub_2024_q1', name: 'Q1', mimeType: 'application/vnd.google-apps.folder', isFolder: true, size: 0, modifiedTime: '2026-01-01T00:00:00Z' },
      { id: 'file_2024_a', name: 'Summary2024.pdf', mimeType: 'application/pdf', isFolder: false, size: 100, modifiedTime: '2026-01-02T00:00:00Z', md5Checksum: 'm2024a' },
    ],
    sub_2024_q1: [
      { id: 'file_2024_q1', name: 'Jan.cbz', mimeType: 'application/x-cbz', isFolder: false, size: 200, modifiedTime: '2026-01-03T00:00:00Z', md5Checksum: 'm2024q1' },
    ],
    dir_2025: [
      { id: 'file_2025_a', name: 'Report2025.pdf', mimeType: 'application/pdf', isFolder: false, size: 300, modifiedTime: '2026-01-04T00:00:00Z', md5Checksum: 'm2025a' },
    ],
    dir_2026: [
      { id: 'file_2026_secret', name: 'ShouldNotScan.pdf', mimeType: 'application/pdf', isFolder: false, size: 999, modifiedTime: '2026-01-05T00:00:00Z', md5Checksum: 'm2026' },
    ],
  };
  const listedIds = [];
  const api = {
    listFolder: async (folderId) => {
      listedIds.push(folderId);
      return folders[folderId] || [];
    },
    getFile: async (fileId) => {
      if (fileId === 'single_file_1') {
        return {
          id: 'single_file_1',
          name: 'Standalone.zip',
          mimeType: 'application/zip',
          size: 512,
          modifiedTime: '2026-02-01T00:00:00Z',
          md5Checksum: 'msingle',
          trashed: false,
        };
      }
      return null;
    },
    getChanges: async () => ({ newStartPageToken: 'tok-scoped-1' }),
    listAllFilesFlat: async () => {
      throw new Error('listAllFilesFlat should not be called during scoped scan');
    },
  };
  return { api, listedIds };
}

test('fetchScopedIndex scans only enabled subscribed folders with full nested tree and skips unsubscribed folders', async () => {
  const { db, tmpDir } = openTempDb();
  try {
    const { api, listedIds } = makeDriveMock();
    const subs = [
      { driveId: 'dir_2024', drivePath: '/Danh sách 2024/', vaultPath: '/GDrive/Danh sách 2024/', isFolder: true, enabled: true },
      { driveId: 'dir_2025', drivePath: '/Danh sách 2025/', vaultPath: '/GDrive/Danh sách 2025/', isFolder: true, enabled: true },
    ];
    const progressEvents = [];

    const nodes = await fetchScopedIndex(api, db, subs, (p) => progressEvents.push(p), { forceBfs: true });

    assert.equal(listedIds.includes('dir_2026'), false);
    assert.ok(listedIds.includes('dir_2024'));
    assert.ok(listedIds.includes('sub_2024_q1'));
    assert.ok(listedIds.includes('dir_2025'));

    const ids = new Set(nodes.map((n) => n.id));
    assert.equal(ids.has('file_2026_secret'), false);
    assert.equal(ids.has('dir_2026'), false);
    assert.equal(ids.has('file_2024_q1'), true);
    assert.equal(ids.has('file_2025_a'), true);

    const nestedNode = db.gdriveCacheNodesGet('file_2024_q1');
    assert.equal(nestedNode.drivePath, '/Danh sách 2024/Q1/Jan.cbz');
    assert.equal(nestedNode.parentId, 'sub_2024_q1');

    assert.equal(db.gdriveStateGet('cache_status'), 'ready');
    assert.equal(db.gdriveStateGet('cache_scope'), 'subscribed');
    assert.equal(db.gdriveStateGet('changes_page_token'), 'tok-scoped-1');

    assert.ok(progressEvents.some((e) => e.phase === 'fetching' && e.currentFolder && Array.isArray(e.recentItems)));
    assert.equal(progressEvents.at(-1).phase, 'ready');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fetchScopedIndex handles single-file subscriptions and nested duplicate subscriptions without duplicates', async () => {
  const { db, tmpDir } = openTempDb();
  try {
    const { api, listedIds } = makeDriveMock();
    const subs = [
      { driveId: 'dir_2024', drivePath: '/Danh sách 2024/', vaultPath: '/GDrive/Danh sách 2024/', isFolder: true, enabled: true },
      { driveId: 'sub_2024_q1', drivePath: '/Danh sách 2024/Q1/', vaultPath: '/GDrive/Danh sách 2024/Q1/', isFolder: true, enabled: true },
      { driveId: 'single_file_1', drivePath: '/Standalone.zip', vaultPath: '/GDrive/Standalone.zip', isFolder: false, enabled: true },
    ];

    const nodes = await fetchScopedIndex(api, db, subs, null, { forceBfs: true });
    const q1Count = nodes.filter((n) => n.id === 'sub_2024_q1').length;
    assert.equal(q1Count, 1);

    // sub_2024_q1 should be visited only once
    assert.equal(listedIds.filter((id) => id === 'sub_2024_q1').length, 1);

    const q1Node = db.gdriveCacheNodesGet('sub_2024_q1');
    assert.equal(q1Node.parentId, 'dir_2024');
    assert.equal(q1Node.drivePath, '/Danh sách 2024/Q1/');

    const singleNode = db.gdriveCacheNodesGet('single_file_1');
    assert.ok(singleNode);
    assert.equal(singleNode.name, 'Standalone.zip');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fetchScopedIndex respects AbortSignal without corrupting cache_status', async () => {
  const { db, tmpDir } = openTempDb();
  try {
    const controller = new AbortController();
    const api = {
      listFolder: async () => {
        controller.abort();
        return [{ id: 'child', name: 'A.pdf', mimeType: 'application/pdf', isFolder: false, size: 1 }];
      },
      getChanges: async () => ({ newStartPageToken: 'tok' }),
    };
    const subs = [
      { driveId: 'dir_2024', drivePath: '/Danh sách 2024/', vaultPath: '/GDrive/Danh sách 2024/', isFolder: true, enabled: true },
    ];

    await assert.rejects(
      () => fetchScopedIndex(api, db, subs, null, { signal: controller.signal, forceBfs: true }),
      (err) => err.name === 'AbortError',
    );
    assert.notEqual(db.gdriveStateGet('cache_status'), 'error');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('scanNow with forceIndex: true uses scoped scan when subscriptions exist and queues only subscribed files', async () => {
  const { db, tmpDir } = openTempDb();
  try {
    const { api, listedIds } = makeDriveMock();
    db.gdriveSubscriptionAdd({
      driveId: 'dir_2024',
      drivePath: '/Danh sách 2024/',
      vaultPath: '/TelegramVault/Danh sách 2024/',
      isFolder: 1,
    });
    db.gdriveSubscriptionAdd({
      driveId: 'dir_2025',
      drivePath: '/Danh sách 2025/',
      vaultPath: '/TelegramVault/Danh sách 2025/',
      isFolder: 1,
    });

    const syncService = Object.create(GDriveSyncService.prototype);
    syncService.db = db;
    syncService.auth = { isConnected: () => true };
    syncService._syncInProgress = false;
    syncService.isPaused = true;
    syncService._lifecycleGeneration = 1;
    syncService._folderIdCache = new Map();
    syncService.api = {
      ...api,
      listAllFilesFlat: undefined,
    };
    syncService.vault = { chatId: 123, channel: {} };
    syncService._vaultEntries = () => [];
    syncService._startQueueWorker = () => {};
    syncService._awaitTelegramFloodClear = async () => {};

    await syncService.scanNow({ forceIndex: true });

    assert.equal(listedIds.includes('dir_2026'), false);
    assert.equal(db.gdriveCacheNodesGet('file_2026_secret'), null);

    const queue = db.gdriveSyncQueueGetAll();
    const queuedIds = new Set(queue.map((q) => q.driveFileId));
    assert.deepEqual(
      [...queuedIds].sort(),
      ['file_2024_a', 'file_2024_q1', 'file_2025_a'],
    );
    const q1 = queue.find((q) => q.driveFileId === 'file_2024_q1');
    assert.equal(q1.vaultPath, '/TelegramVault/Danh sách 2024/Q1/Jan.cbz');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('filterNodesToSubscriptions keeps subscribed subtrees, anchors nested roots, handles shortcuts, and drops unsubscribed nodes', () => {
  const formattedNodes = [
    { id: 'shared_parent', parentId: 'root', name: 'SharedRoot', isFolder: 1, mimeType: 'application/vnd.google-apps.folder' },
    { id: 'dir_2024', parentId: 'shared_parent', name: 'Danh sách 2024', isFolder: 1, mimeType: 'application/vnd.google-apps.folder' },
    { id: 'sub_2024_q1', parentId: 'dir_2024', name: 'Q1', isFolder: 1, mimeType: 'application/vnd.google-apps.folder' },
    { id: 'f_2024_q1', parentId: 'sub_2024_q1', name: 'Jan.cbz', isFolder: 0, mimeType: 'application/x-cbz', size: 100 },
    { id: 'dir_2025', parentId: 'shared_parent', name: 'Danh sách 2025', isFolder: 1, mimeType: 'application/vnd.google-apps.folder' },
    { id: 'f_2025', parentId: 'dir_2025', name: 'Feb.cbz', isFolder: 0, mimeType: 'application/x-cbz', size: 200 },
    { id: 'dir_2026', parentId: 'shared_parent', name: 'Danh sách 2026', isFolder: 1, mimeType: 'application/vnd.google-apps.folder' },
    { id: 'f_2026', parentId: 'dir_2026', name: 'Mar.cbz', isFolder: 0, mimeType: 'application/x-cbz', size: 300 },
    { id: 'sc_dir', parentId: 'root', name: 'Shortcut2024', isFolder: 0, mimeType: 'application/vnd.google-apps.shortcut', shortcutTargetId: 'real_target' },
    { id: 'real_target', parentId: 'other', name: 'RealTarget', isFolder: 1, mimeType: 'application/vnd.google-apps.folder' },
    { id: 'f_target', parentId: 'real_target', name: 'TargetFile.pdf', isFolder: 0, mimeType: 'application/pdf', size: 50 },
  ];

  const subs = [
    { driveId: 'dir_2024', drivePath: '/Danh sách 2024/', isFolder: true, enabled: true },
    { driveId: 'sub_2024_q1', drivePath: '/Danh sách 2024/Q1/', isFolder: true, enabled: true },
    { driveId: 'dir_2025', drivePath: '/Danh sách 2025/', isFolder: true, enabled: true },
    { driveId: 'sc_dir', drivePath: '/Shortcut2024/', isFolder: true, enabled: true },
  ];

  const filtered = filterNodesToSubscriptions(formattedNodes, subs);
  const byId = new Map(filtered.map((n) => [n.id, n]));

  assert.equal(byId.has('dir_2026'), false);
  assert.equal(byId.has('f_2026'), false);
  assert.equal(byId.has('shared_parent'), false);
  assert.equal(byId.get('dir_2024').parentId, 'root');
  assert.equal(byId.get('sub_2024_q1').parentId, 'dir_2024');
  assert.equal(byId.get('f_2024_q1').parentId, 'sub_2024_q1');
  assert.equal(byId.get('dir_2025').parentId, 'root');
  assert.equal(byId.get('f_2025').parentId, 'dir_2025');
  assert.equal(byId.get('sc_dir').parentId, 'root');
  assert.equal(byId.get('real_target').parentId, 'root');
  assert.equal(byId.get('f_target').parentId, 'real_target');
});

test('fetchScopedIndex uses fast listAllFilesFlat path and persists only subscribed subtrees', async () => {
  const { db, tmpDir } = openTempDb();
  try {
    let flatCalls = 0;
    let listFolderCalls = 0;
    const api = {
      listAllFilesFlat: async ({ onPage }) => {
        flatCalls += 1;
        const raw = [
          { id: 'dir_2024', name: 'Danh sách 2024', mimeType: 'application/vnd.google-apps.folder', parents: ['root'] },
          { id: 'sub_2024', name: 'Q1', mimeType: 'application/vnd.google-apps.folder', parents: ['dir_2024'] },
          { id: 'f_2024', name: 'A2024.cbz', mimeType: 'application/x-cbz', parents: ['sub_2024'], size: 100 },
          { id: 'dir_2025', name: 'Danh sách 2025', mimeType: 'application/vnd.google-apps.folder', parents: ['root'] },
          { id: 'f_2025', name: 'A2025.cbz', mimeType: 'application/x-cbz', parents: ['dir_2025'], size: 200 },
          { id: 'dir_2026', name: 'Danh sách 2026', mimeType: 'application/vnd.google-apps.folder', parents: ['root'] },
          { id: 'f_2026', name: 'Secret2026.cbz', mimeType: 'application/x-cbz', parents: ['dir_2026'], size: 300 },
        ];
        onPage?.(raw);
        return raw;
      },
      listFolder: async () => {
        listFolderCalls += 1;
        return [];
      },
      getChanges: async () => ({ newStartPageToken: 'tok-fast' }),
    };

    const subs = [
      { driveId: 'dir_2024', drivePath: '/Danh sách 2024/', vaultPath: '/GDrive/Danh sách 2024/', isFolder: true, enabled: true },
      { driveId: 'dir_2025', drivePath: '/Danh sách 2025/', vaultPath: '/GDrive/Danh sách 2025/', isFolder: true, enabled: true },
    ];

    const nodes = await fetchScopedIndex(api, db, subs);
    assert.equal(flatCalls, 1);
    assert.equal(listFolderCalls, 0);
    assert.equal(db.gdriveStateGet('cache_scope'), 'subscribed');

    const ids = new Set(nodes.map((n) => n.id));
    assert.ok(ids.has('f_2024'));
    assert.ok(ids.has('f_2025'));
    assert.equal(ids.has('dir_2026'), false);
    assert.equal(ids.has('f_2026'), false);
    assert.equal(db.gdriveCacheNodesGet('f_2024').drivePath, '/Danh sách 2024/Q1/A2024.cbz');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fetchScopedIndex resolves root folder shortcuts (isFolder true and false) to their targetId', async () => {
  const { db, tmpDir } = openTempDb();
  try {
    const api = {
      listFolder: async (folderId) => {
        if (folderId === 'shortcut_2024' || folderId === 'shortcut_2024_alt') return [];
        if (folderId === 'real_2024_target') {
          return [{ id: 'f_2024', name: 'File2024.pdf', mimeType: 'application/pdf', isFolder: false, size: 120 }];
        }
        if (folderId === 'real_2024_alt') {
          return [{ id: 'f_2024_alt', name: 'Alt2024.pdf', mimeType: 'application/pdf', isFolder: false, size: 130 }];
        }
        if (folderId === 'dir_2025') {
          return [{ id: 'f_2025', name: 'File2025.pdf', mimeType: 'application/pdf', isFolder: false, size: 220 }];
        }
        return [];
      },
      getFile: async (fileId) => {
        if (fileId === 'shortcut_2024') {
          return {
            id: 'shortcut_2024',
            name: 'Danh sách 2024',
            mimeType: 'application/vnd.google-apps.shortcut',
            shortcutDetails: { targetId: 'real_2024_target', targetMimeType: 'application/vnd.google-apps.folder' },
          };
        }
        if (fileId === 'shortcut_2024_alt') {
          return {
            id: 'shortcut_2024_alt',
            name: 'Danh sách 2024 Alt',
            mimeType: 'application/vnd.google-apps.shortcut',
            shortcutDetails: { targetId: 'real_2024_alt', targetMimeType: 'application/vnd.google-apps.folder' },
          };
        }
        return null;
      },
      getChanges: async () => ({ newStartPageToken: 'tok-sc' }),
    };

    const subs = [
      { driveId: 'shortcut_2024', drivePath: '/Danh sách 2024/', vaultPath: '/GDrive/Danh sách 2024/', isFolder: true, enabled: true },
      { driveId: 'shortcut_2024_alt', drivePath: '/Danh sách 2024 Alt', vaultPath: '/GDrive/Danh sách 2024 Alt', isFolder: false, enabled: true },
      { driveId: 'dir_2025', drivePath: '/Danh sách 2025/', vaultPath: '/GDrive/Danh sách 2025/', isFolder: true, enabled: true },
    ];

    await fetchScopedIndex(api, db, subs);
    const f2024 = db.gdriveCacheNodesGet('f_2024');
    const f2024Alt = db.gdriveCacheNodesGet('f_2024_alt');
    const f2025 = db.gdriveCacheNodesGet('f_2025');
    assert.ok(f2024, 'expected file inside folder shortcut subscription (isFolder: true)');
    assert.equal(f2024.parentId, 'shortcut_2024');
    assert.equal(f2024.drivePath, '/Danh sách 2024/File2024.pdf');
    assert.ok(f2024Alt, 'expected file inside folder shortcut subscription (isFolder: false)');
    assert.equal(f2024Alt.parentId, 'shortcut_2024_alt');
    assert.equal(f2024Alt.drivePath, '/Danh sách 2024 Alt/Alt2024.pdf');
    assert.ok(f2025);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fetchScopedIndex traverses nested folder shortcuts inside a subscribed folder', async () => {
  const { db, tmpDir } = openTempDb();
  try {
    const api = {
      listFolder: async (folderId) => {
        if (folderId === 'dir_root') {
          return [{
            id: 'child_sc',
            name: 'ShortcutSub',
            mimeType: 'application/vnd.google-apps.shortcut',
            isFolder: false,
            shortcutTargetId: 'real_sub_id',
            shortcutTargetMimeType: 'application/vnd.google-apps.folder',
          }];
        }
        if (folderId === 'real_sub_id') {
          return [{ id: 'f_nested', name: 'Deep.cbz', mimeType: 'application/x-cbz', isFolder: false, size: 50 }];
        }
        return [];
      },
      getChanges: async () => ({ newStartPageToken: 'tok-nested-sc' }),
    };

    const subs = [
      { driveId: 'dir_root', drivePath: '/RootSub/', vaultPath: '/GDrive/RootSub/', isFolder: true, enabled: true },
    ];

    await fetchScopedIndex(api, db, subs);
    const nested = db.gdriveCacheNodesGet('f_nested');
    assert.ok(nested, 'expected file inside nested folder shortcut');
    assert.equal(nested.parentId, 'child_sc');
    assert.equal(nested.drivePath, '/RootSub/ShortcutSub/Deep.cbz');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fetchScopedIndex retries transient listFolder failure and still indexes folder', async () => {
  const { db, tmpDir } = openTempDb();
  try {
    let attempts2024 = 0;
    const api = {
      listFolder: async (folderId) => {
        if (folderId === 'dir_2024') {
          attempts2024 += 1;
          if (attempts2024 === 1) {
            throw new Error('Google Drive API Request Timeout');
          }
          return [{ id: 'f_2024_ok', name: 'Recovered.pdf', mimeType: 'application/pdf', isFolder: false, size: 88 }];
        }
        if (folderId === 'dir_2025') {
          return [{ id: 'f_2025_ok', name: 'Normal.pdf', mimeType: 'application/pdf', isFolder: false, size: 99 }];
        }
        return [];
      },
      getChanges: async () => ({ newStartPageToken: 'tok-retry' }),
    };

    const subs = [
      { driveId: 'dir_2024', drivePath: '/Danh sách 2024/', vaultPath: '/GDrive/Danh sách 2024/', isFolder: true, enabled: true },
      { driveId: 'dir_2025', drivePath: '/Danh sách 2025/', vaultPath: '/GDrive/Danh sách 2025/', isFolder: true, enabled: true },
    ];

    await fetchScopedIndex(api, db, subs, null, { retryDelayMs: 5 });
    assert.equal(attempts2024, 2);
    assert.ok(db.gdriveCacheNodesGet('f_2024_ok'));
    assert.ok(db.gdriveCacheNodesGet('f_2025_ok'));
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('gdriveCacheFolderTree keeps explicitly subscribed empty root folders visible when hideIgnored is true', () => {
  const { db, tmpDir } = openTempDb();
  try {
    db.gdriveCacheNodesUpsertBatch([
      { id: 'dir_2024', parentId: 'root', name: 'Danh sách 2024', mimeType: 'application/vnd.google-apps.folder', isFolder: 1, drivePath: '/Danh sách 2024/' },
      { id: 'dir_2025', parentId: 'root', name: 'Danh sách 2025', mimeType: 'application/vnd.google-apps.folder', isFolder: 1, drivePath: '/Danh sách 2025/' },
      { id: 'f_2025', parentId: 'dir_2025', name: 'a.pdf', mimeType: 'application/pdf', isFolder: 0, size: 10, drivePath: '/Danh sách 2025/a.pdf' },
      { id: 'dir_unsub_empty', parentId: 'root', name: 'Empty Unsub', mimeType: 'application/vnd.google-apps.folder', isFolder: 1, drivePath: '/Empty Unsub/' },
    ]);
    db.gdriveSubscriptionAdd({ driveId: 'dir_2024', drivePath: '/Danh sách 2024/', vaultPath: '/GDrive/Danh sách 2024/', isFolder: 1 });
    db.gdriveSubscriptionAdd({ driveId: 'dir_2025', drivePath: '/Danh sách 2025/', vaultPath: '/GDrive/Danh sách 2025/', isFolder: 1 });

    const tree = db.gdriveCacheFolderTree('root', { hideIgnored: true });
    const ids = tree.map((r) => r.id);
    assert.ok(ids.includes('dir_2024'), 'subscribed empty root folder must remain visible');
    assert.ok(ids.includes('dir_2025'));
    assert.equal(ids.includes('dir_unsub_empty'), false, 'unsubscribed empty root folder should remain hidden');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('refreshing the scope keeps a pending Drive changes cursor', async () => {
  const db = openIndexDb(':memory:');
  try {
    db.gdriveStateSet('changes_page_token', 'pending');
    const { api } = makeDriveMock();
    await fetchScopedIndex(api, db, [
      { driveId: 'dir_2024', drivePath: '/2024/', vaultPath: '/Drive/2024/', isFolder: true, enabled: true },
    ], null, { forceBfs: true });
    assert.equal(db.gdriveStateGet('changes_page_token'), 'pending');
  } finally {
    db.close();
  }
});
