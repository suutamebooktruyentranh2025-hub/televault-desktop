const test = require('node:test');
const assert = require('node:assert/strict');
const { openIndexDb } = require('../../db/indexDb');
const { GDriveSyncService } = require('../gdriveSyncService');

test('_startQueueWorker immediately releases orphaned running rows left by abrupt crash', async () => {
  const db = openIndexDb(':memory:');
  const vault = {
    db,
    getAll: () => [],
    enqueueUpload: async () => ({ skipped: true, task: null, done: Promise.resolve() }),
  };
  let svc = null;
  try {
    db.gdriveSyncQueueAdd({
      driveFileId: 'drive-orphan-1',
      fileName: 'Cutie Boy T02.cbz',
      drivePath: 'Cutie Boy/Cutie Boy T02.cbz',
      vaultPath: '/Cutie Boy/Cutie Boy T02.cbz',
      size: 1024,
      modifiedTime: new Date().toISOString(),
    });
    // Claim row as if a previous app process died 5 seconds ago
    const claimed = db.gdriveSyncQueueClaimNext('dead-worker-1');
    assert.equal(claimed.driveFileId, 'drive-orphan-1');
    assert.equal(db.gdriveSyncQueueClaimNext('probe-worker'), null);

    svc = new GDriveSyncService({ db, vault });
    svc.auth.isConnected = () => true;
    svc.db = db;

    const synced = [];
    svc._syncFile = async (item) => {
      synced.push(item.driveFileId);
    };
    svc._sleep = async (_ms, signal) => {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      await new Promise((r) => setTimeout(r, 10));
    };

    svc._startQueueWorker();

    for (let i = 0; i < 40 && synced.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.deepEqual(synced, ['drive-orphan-1']);
  } finally {
    svc?.dispose?.();
    db.close();
  }
});
