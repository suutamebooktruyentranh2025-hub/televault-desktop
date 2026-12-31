const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { openIndexDb } = require('../../db/indexDb');
const { GDriveSyncService } = require('../gdriveSyncService');

test('scanNow uses local cache nodes instead of remote listFolderRecursive', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-scan-cache-'));
  const dbPath = path.join(tmpDir, 'test.db');
  try {
    const db = openIndexDb(dbPath);
    let remoteCallCount = 0;

    // Seed cache nodes directly in SQLite
    db.gdriveCacheNodesUpsertBatch([
      {
        id: 'dir_comics',
        parentId: 'root',
        name: 'Comics',
        mimeType: 'application/vnd.google-apps.folder',
        isFolder: 1,
        drivePath: '/Comics/',
      },
      {
        id: 'file_ch1',
        parentId: 'dir_comics',
        name: 'OnePiece_01.cbz',
        mimeType: 'application/x-cbz',
        isFolder: 0,
        size: 5000000,
        modifiedTime: '2026-09-18T12:00:00Z',
        md5Checksum: 'md5ch1',
        drivePath: '/Comics/OnePiece_01.cbz',
      },
      {
        id: 'doc_gworkspace',
        parentId: 'dir_comics',
        name: 'Chapter Notes',
        mimeType: 'application/vnd.google-apps.document',
        isFolder: 0,
        size: 0,
        modifiedTime: '2026-09-18T12:00:00Z',
        md5Checksum: null,
        drivePath: '/Comics/Chapter Notes',
      },
      {
        id: 'mac_metadata_child',
        parentId: 'mac_metadata_folder',
        name: 'Metadata.cbz',
        mimeType: 'application/x-cbz',
        drivePath: '/Comics/__MACOSX/Metadata.cbz',
      },
    ]);
    db.gdriveStateSet('cache_status', 'ready');

    // Add subscription
    db.gdriveSubscriptionAdd({
      driveId: 'dir_comics',
      drivePath: '/Comics/',
      vaultPath: '/TelegramVault/Comics/',
      isFolder: 1,
    });

    const syncService = Object.create(GDriveSyncService.prototype);
    syncService.db = db;
    syncService.auth = { isConnected: () => true };
    syncService._syncInProgress = false;
    syncService.isPaused = false;
    syncService._lifecycleGeneration = 1;
    syncService._folderIdCache = new Map();
    syncService.api = {
      listFolderRecursive: async () => {
        remoteCallCount += 1;
        return [];
      },
      listAllFilesFlat: async () => {
        remoteCallCount += 1;
        return [];
      },
      getChanges: async () => ({ newStartPageToken: 'token1' }),
    };
    syncService.vault = {
      chatId: 123,
      channel: {},
    };
    syncService._vaultEntries = () => [];
    syncService._startQueueWorker = () => {};
    syncService._awaitTelegramFloodClear = async () => {};

    await syncService.scanNow();

    // Verify: remote API was NOT called because cache had nodes
    assert.equal(remoteCallCount, 0);

    // Verify: item was discovered from local cache and queued, while Google Workspace doc was ignored
    const queue = db.gdriveSyncQueueGetAll();
    assert.equal(queue.length, 1);
    assert.equal(queue[0].driveFileId, 'file_ch1');
    assert.equal(queue[0].vaultPath, '/TelegramVault/Comics/OnePiece_01.cbz');
    assert.equal(queue.some(q => q.driveFileId === 'doc_gworkspace'), false);

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('scanNow with forceIndex: true fetches remote index even when cache is ready and when paused', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-scan-force-'));
  const dbPath = path.join(tmpDir, 'test.db');
  try {
    const db = openIndexDb(dbPath);
    let remoteCallCount = 0;

    // Seed cache nodes directly in SQLite
    db.gdriveCacheNodesUpsertBatch([
      {
        id: 'dir_comics',
        parentId: 'root',
        name: 'Comics',
        mimeType: 'application/vnd.google-apps.folder',
        isFolder: 1,
        drivePath: '/Comics/',
      },
    ]);
    db.gdriveStateSet('cache_status', 'ready');

    const syncService = Object.create(GDriveSyncService.prototype);
    syncService.db = db;
    syncService.auth = { isConnected: () => true };
    syncService._syncInProgress = false;
    syncService.isPaused = true; // Sync queue paused!
    syncService._lifecycleGeneration = 1;
    syncService._folderIdCache = new Map();
    syncService.api = {
      listFolderRecursive: async () => [],
      listAllFilesFlat: async () => {
        remoteCallCount += 1;
        return [
          {
            id: 'file_new',
            name: 'NewFile.pdf',
            mimeType: 'application/pdf',
            parents: ['root'],
            size: 1024,
            modifiedTime: '2026-09-20T12:00:00Z',
          },
        ];
      },
      getChanges: async () => ({ newStartPageToken: 'token2' }),
    };
    syncService.vault = {
      chatId: 123,
      channel: {},
    };
    syncService._vaultEntries = () => [];
    syncService._startQueueWorker = () => {};
    syncService._awaitTelegramFloodClear = async () => {};

    const phases = [];
    syncService.onChange = () => phases.push(syncService.scanPhase);
    await syncService.scanNow({ forceIndex: true });

    assert.ok(phases.includes('reconciling') && !phases.includes('ready'), phases.join(','));
    // Verify: remote API WAS called because forceIndex was true
    assert.equal(remoteCallCount, 1);
    // Verify: cache was updated with the newly scanned node
    assert.equal(db.gdriveCacheNodesCount(), 1);
    assert.equal(db.gdriveCacheNodesGet('file_new')?.name, 'NewFile.pdf');
    assert.equal(syncService.status, 'idle');

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('abortScan cancels active scan and resets status cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-scan-abort-'));
  const dbPath = path.join(tmpDir, 'test.db');
  try {
    const db = openIndexDb(dbPath);

    const syncService = Object.create(GDriveSyncService.prototype);
    syncService.db = db;
    syncService.auth = { isConnected: () => true };
    syncService._syncInProgress = false;
    syncService.isPaused = false;
    syncService._lifecycleGeneration = 1;
    syncService._folderIdCache = new Map();
    syncService.api = {
      listFolderRecursive: async () => [],
      listAllFilesFlat: async (opts) => {
        // Wait and listen for abort
        return new Promise((resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('Indexing aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
      getChanges: async () => ({ newStartPageToken: 'token1' }),
    };
    syncService.vault = {
      chatId: 123,
      channel: {},
    };
    syncService._vaultEntries = () => [];
    syncService._startQueueWorker = () => {};
    syncService._awaitTelegramFloodClear = async () => {};

    const scanPromise = syncService.scanNow({ forceIndex: true });

    // Give it a tick to start
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(syncService._syncInProgress, true);

    // Now abort
    syncService.abortScan();

    await scanPromise;

    assert.equal(syncService._syncInProgress, false);
    assert.equal(syncService.status, 'idle');
    assert.equal(syncService.scanPhase, null);

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


test('startup poll remains visible across status changes and releases the lock after a skipped poll', async () => {
  const svc = Object.assign(Object.create(GDriveSyncService.prototype), {
    auth: { isConnected: () => true },
    db: { gdriveStateGet: () => 'cursor' },
    api: { getChanges: async () => ({ changes: [] }) },
    _checkVaultIndexSanity: () => ({ ok: false, reason: 'unavailable' }),
  });
  const poll = svc._runPollSync();
  const active = svc.getSnapshot();
  svc.status = 'idle';
  const refreshed = svc.getSnapshot();
  svc.status = 'syncing';
  await poll;
  assert.deepEqual([active.syncPhase, refreshed.status, svc.getSnapshot().status, svc.isSyncing()],
    ['polling', 'syncing', 'idle', false]);
});

test('pre-scan database failure releases the scan lock and reports the error', async () => {
  const svc = Object.assign(Object.create(GDriveSyncService.prototype), {
    auth: { isConnected: () => true },
    _awaitTelegramFloodClear: async () => {},
    _stopActiveWorkersAndClaims() {},
    _checkVaultIndexSanity() { throw new Error('index unavailable'); },
  });
  await assert.rejects(svc.scanNow(), /index unavailable/);
  assert.deepEqual([svc.scanPhase, svc.isSyncing(), svc.lastError], [null, false, 'index unavailable']);
});

test('aborting a large cached comparison stops before reading the entire manifest', async () => {
  const { applyCachedChanges } = require('../versionChanges');
  const controller = new AbortController();
  let reads = 0;
  const svc = {
    db: {
      gdriveManifestAll: () => Array.from({ length: 2000 }, (_, driveFileId) => ({ driveFileId })),
      gdriveCacheNodesGet() {
        if (++reads === 1) setImmediate(() => controller.abort());
      },
    },
    vault: { db: { getEntriesByPath: () => [] } },
  };
  await applyCachedChanges(svc, [], controller.signal);
  assert.ok(reads > 0 && reads < 2000, String(reads));
});

test('interrupted Drive response settles the scan request', async (t) => {
  const { EventEmitter } = require('node:events');
  const { GDriveApi } = require('../gdriveApi');
  t.mock.method(require('node:https'), 'request', (_, callback) => {
    const req = new EventEmitter();
    req.end = () => {
      const res = new EventEmitter();
      callback(res);
      res.emit('aborted');
    };
    return req;
  });
  const api = new GDriveApi({ auth: { getValidToken: async () => '' } });
  await assert.rejects(api.listAllFilesFlat(), /interrupted/);
});

test('large scans use compact progress between start and finish and avoid redundant vault reads', async t => {
  const db = openIndexDb(':memory:');
  t.after(() => db.close());
  db.gdriveStateSet('cache_status', 'ready');
  const full = [];
  const progress = [];
  let reads = 0;
  const svc = Object.assign(Object.create(GDriveSyncService.prototype), {
    db, auth: { isConnected: () => true }, vault: { db },
    api: { getChanges: async () => ({ newStartPageToken: 'next' }) },
    _vaultEntries: () => {
      reads++;
      return Array.from({ length: 51327 }, (_, i) => ({ path: '/book' + i, size: 1 }));
    },
    _awaitTelegramFloodClear: async () => {},
    onChange: () => full.push(svc.scanPhase),
    onProgress: p => progress.push(p),
  });
  await svc.scanNow();
  assert.deepEqual(full, ['preparing', null]);
  assert.ok(progress.some(p => p.scanPhase === 'vault-index'));
  assert.ok(progress.length < 20);
  assert.ok(progress.every(p => JSON.stringify(p).length < 500));
  assert.equal(reads, 2);
});

test('cached changes yield to cancellation even when every ownership check skips', async () => {
  const { applyCachedChanges } = require('../versionChanges');
  const controller = new AbortController();
  const rows = Array.from({length: 1000}, (_, i) => ({ driveFileId: String(i), vaultPath: '/' + i }));
  let checked = 0;
  const db = {
    gdriveManifestAll: () => rows,
    gdriveCacheNodesGet: id => ({ id, trashed: true }),
    gdriveManifestGet: () => {
      if (++checked === 1) setImmediate(() => controller.abort());
    },
  };
  const phases = [];
  await applyCachedChanges({ db, vault: { db: { getEntriesByPath: () => [] } } }, [], controller.signal,
    (_, total, phase) => phases.push([phase, total]));
  assert.ok(checked > 0 && checked <= 100, String(checked));
  assert.deepEqual(phases.at(-1), ['applying', 1000]);
});

test('Drive vault projection matches latest visible rows without decoding metadata', t => {
  const db = openIndexDb(':memory:');
  t.after(() => db.close());
  for (const messageId of [1, 2, 3]) {
    db.upsert({ messageId, path: messageId === 3 ? '/b' : '/a', sha256: 'h' + messageId,
      size: messageId, mtime: new Date(), tags: [] });
  }
  const svc = Object.assign(Object.create(GDriveSyncService.prototype), {db, vault: {db}});
  assert.deepEqual(svc._vaultEntries({ driveLookup: true }), db.getAll().map(({ messageId, path, size, sha256 }) => ({ messageId, path, size, sha256 })));
});

test('a fast single Drive page still reaches the live feed before indexing', async t => {
  const db = openIndexDb(':memory:');
  t.after(() => db.close());
  const events = [];
  const svc = Object.assign(Object.create(GDriveSyncService.prototype), {
    db, auth: { isConnected: () => true }, vault: { db },
    api: {
      getChanges: async () => ({ newStartPageToken: 'next' }),
      listAllFilesFlat: async ({ onPage }) => {
        const page = [{ id: 'fast', name: 'fast.cbz', parents: ['root'] }];
        onPage(page);
        return page;
      },
    },
    _awaitTelegramFloodClear: async () => {},
    onProgress: p => events.push(p),
  });
  await svc.scanNow({ forceIndex: true });
  assert.ok(events.some(p => p.scanInfo.recentItems?.[0]?.id === 'fast'));
});

test('stopping during vault indexing prevents later comparison or queue changes', async t => {
  const db = openIndexDb(':memory:');
  t.after(() => db.close());
  db.gdriveStateSet('cache_status', 'ready');
  const phases = [];
  const svc = Object.assign(Object.create(GDriveSyncService.prototype), {
    db, auth: { isConnected: () => true }, vault: { db },
    _awaitTelegramFloodClear: async () => {},
    onProgress: p => {
      phases.push(p.scanPhase);
      if (p.scanPhase === 'vault-index') setImmediate(() => svc.abortScan());
    },
  });
  await svc.scanNow();
  assert.equal(phases.at(-1), 'vault-index');
  assert.equal(svc.scanPhase, null);
  assert.equal(svc.isSyncing(), false);
  assert.equal(db.gdriveSyncQueueCount(), 0);
});

test('cancel while checking a trashed remote file cannot run cleanup on a different vault', async () => {
  let cleanups = 0;
  const svc = Object.assign(Object.create(GDriveSyncService.prototype), {
    db: {
      gdriveSubscriptionsAll: () => [{ driveId: 'f', drivePath: '/f', vaultPath: '/f', enabled: true }],
      gdriveManifestAll: () => Array.from({ length: 2100 }, (_, i) => ({ vaultPath: '/' + i })),
    },
    auth: { isConnected: () => true }, vault: { db: { getEntriesByPath: () => [] } },
    _awaitTelegramFloodClear: async () => {},
    _checkVaultIndexSanity: () => ({ ok: true, orphans: [] }),
    reconcileExistingVaultFiles: () => cleanups++,
    api: { getFile: async () => {
      setImmediate(() => {
        svc.abortScan();
        svc.db = {};
      });
      return { id: 'f', trashed: true };
    } },
  });
  await svc.scanNow();
  assert.equal(cleanups, 0);
  assert.equal(svc.scanPhase, null);
});
