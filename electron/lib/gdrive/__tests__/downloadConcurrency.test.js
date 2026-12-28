const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setImmediate: tick } = require('node:timers/promises');
const { openIndexDb } = require('../../db/indexDb');
const { GDriveSyncService } = require('../gdriveSyncService');
const { SyncThrottleController } = require('../syncThrottleController');

const MiB = 1024 * 1024;

function item(id, size) {
  return {
    driveFileId: id, fileName: id, drivePath: id, vaultPath: '/GoogleDrive/' + id,
    size, modifiedTime: '2026-12-28T00:00:00Z',
  };
}

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-drive-concurrency-'));
  const db = openIndexDb(path.join(dir, 'index.db'));
  const downloads = [];
  const uploads = new Map();
  const service = Object.assign(Object.create(GDriveSyncService.prototype), {
    db,
    auth: { isConnected: () => true },
    throttleController: new SyncThrottleController({ maxConcurrency: 8, initialConcurrency: 8 }),
    _pollIntervalMs: 0, _workerControllers: new Map(), _workerIdSeq: 0, syncedCount: 0,
    api: {
      async downloadFile(id, name, dest, onProgress, { resultHolder, signal, expectedSize }) {
        const { promise, resolve, reject } = Promise.withResolvers();
        downloads.push({ id, resolve, reject, expectedSize });
        await promise;
        signal?.throwIfAborted();
        const tmp = path.join(dir, name);
        fs.writeFileSync(tmp, id);
        resultHolder.sha256 = id;
        return tmp;
      },
    },
    vault: {
      db,
      async enqueueUpload(file) {
        const id = path.basename(file);
        const { promise, resolve } = Promise.withResolvers();
        uploads.set(id, resolve);
        return { task: { id, status: 'running', onProgress() {} }, done: promise };
      },
      queue: { cancel(id) { uploads.get(id)(); } },
    },
  });
  t.after(async () => {
    service.stopPolling();
    service._stopActiveWorkersAndClaims();
    for (const request of downloads) request.resolve();
    for (const finish of uploads.values()) finish();
    await tick();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { service, db, downloads, uploads };
}

test('eight workers download three small files and refill while Telegram is still uploading', async t => {
  const { service, db, downloads, uploads } = setup(t);
  db.gdriveSyncQueueAddBatch(['a', 'b', 'c', 'd', 'e'].map(id => item(id, 100 * MiB)));
  service._startQueueWorker();
  await tick();
  assert.deepEqual(downloads.map(d => d.id), ['a', 'b', 'c']);
  assert.deepEqual(db.gdriveSyncQueueGetAll().map(r => r.status),
    ['running', 'running', 'running', 'queued', 'queued']);
  service.removeQueueItem('d');
  downloads[1].resolve();
  await tick();
  assert.deepEqual(downloads.map(d => d.id), ['a', 'b', 'c', 'e']);
  assert.deepEqual([...uploads.keys()], ['b']);
  assert.equal(service.status, 'syncing');
  assert.equal(service.getProgressSnapshot().activeTasks.length, 4);
});

test('a medium file limits the whole group to two and larger files run alone in queue order', async t => {
  const { service, db, downloads, uploads } = setup(t);
  db.gdriveSyncQueueAddBatch([
    item('a', 500 * MiB), item('b', 1), item('c', 1), item('large', 500 * MiB + 1),
    item('unknown', 0), item('last', 1),
  ]);
  service._startQueueWorker();
  await tick();
  assert.deepEqual(downloads.map(d => d.id), ['a', 'b']);
  downloads[1].resolve();
  await tick();
  assert.deepEqual(downloads.map(d => d.id), ['a', 'b', 'c']);
  downloads[0].resolve();
  await tick();
  assert.equal(downloads.length, 3);
  downloads[2].resolve();
  await tick();
  assert.equal(downloads.length, 4);
  assert.equal(downloads[3].id, 'large');
  assert.equal(uploads.size, 3);
  downloads[3].resolve();
  await tick();
  assert.equal(downloads.length, 5);
  assert.equal(downloads[4].id, 'unknown');
  downloads[4].resolve();
  await tick();
  assert.equal(downloads[5].id, 'last');
});

test('stale metadata retry waits for exclusive bandwidth and frees it on failure', async t => {
  const { service, downloads, uploads } = setup(t);
  service.api.getFile = async () => ({ size: String(600 * MiB) });
  const first = service._syncFile(item('a', 1));
  const retry = assert.rejects(service._syncFile(item('b', 2)), /network/);
  await tick();
  downloads[1].reject(new Error('Download size mismatch'));
  await tick();
  assert.equal(downloads.length, 2);
  const controller = new AbortController();
  const cancelled = assert.rejects(service._syncFile(item('cancel', 1), controller.signal), { name: 'AbortError' });
  await tick();
  controller.abort();
  await cancelled;
  downloads[0].resolve();
  await tick();
  assert.deepEqual(downloads.map(d => d.expectedSize), [1, 2, 600 * MiB]);
  const last = service._syncFile(item('last', 1));
  await tick();
  assert.equal(downloads.length, 3);
  downloads[2].reject(new Error('network'));
  await retry;
  await tick();
  assert.equal(downloads[3].id, 'last');
  downloads[3].resolve();
  await tick();
  uploads.get('a')();
  uploads.get('last')();
  await Promise.all([first, last]);
});

test('removing a blocked large file allows the next small file to start immediately', async t => {
  const { service, db, downloads } = setup(t);
  db.gdriveSyncQueueAddBatch([item('a', 1), item('big', 600 * MiB), item('b', 1)]);
  service._startQueueWorker();
  await tick();
  assert.deepEqual(downloads.map(d => d.id), ['a']);
  service.removeQueueBatch(['big']);
  await tick();
  assert.deepEqual(downloads.map(d => d.id), ['a', 'b']);
});

test('pause releases queued claims and prevents waiting workers from starting downloads', async t => {
  const { service, db, downloads } = setup(t);
  db.gdriveSyncQueueAddBatch([item('a', 600 * MiB), item('b', 1)]);
  service._startQueueWorker();
  await tick();
  assert.equal(downloads.length, 1);
  service.setPaused(true);
  downloads[0].resolve();
  await tick();
  assert.equal(downloads.length, 1);
  assert.deepEqual(db.gdriveSyncQueueGetAll().map(r => r.status), ['queued', 'queued']);
  assert.equal(service.status, 'paused');
  assert.deepEqual(service.getProgressSnapshot().activeTasks, []);
  service.setPaused(false);
  await tick();
  assert.deepEqual(downloads.map(d => d.id), ['a', 'a']);
});

test('workers respect a throttle response before refilling a failed download', async t => {
  const { service, db, downloads } = setup(t);
  db.gdriveSyncQueueAddBatch([item('big', 600 * MiB), item('a', 1), item('b', 1)]);
  service._startQueueWorker();
  await tick();
  downloads[0].reject(new Error('Too Many Requests: retry after 16'));
  await tick();
  assert.equal(service.throttleController.getConcurrency(), 1);
  assert.deepEqual(downloads.map(d => d.id), ['big']);
  assert.deepEqual(db.gdriveSyncQueueGetAll().map(r => r.status), ['running', 'queued', 'queued']);
});

test('a refreshed size survives worker retries and pause so a large file stays exclusive', async t => {
  const { service, db, downloads } = setup(t);
  const updatedTime = '2026-12-28T06:30:00Z';
  service.api.getFile = async () => ({ size: String(600 * MiB), md5Checksum: 'fresh', modifiedTime: updatedTime });
  const sleep = service._sleep.bind(service);
  service._sleep = (ms, signal) => ms === 2000 ? Promise.resolve() : sleep(ms, signal);
  db.gdriveSyncQueueAdd(item('grew', 10));
  service._startQueueWorker();
  await tick();
  downloads[0].reject(new Error('Download size mismatch'));
  await tick();
  downloads[1].reject(new Error('network error'));
  await tick();
  assert.deepEqual(downloads.map(d => d.expectedSize), [10, 600 * MiB, 600 * MiB]);
  assert.equal(service.getProgressSnapshot().activeTasks[0].size, 600 * MiB);
  service.setPaused(true);
  downloads[2].resolve();
  await tick();
  const [row] = db.gdriveSyncQueueGetAll();
  assert.equal(row.status, 'queued');
  assert.equal(row.size, 600 * MiB);
  assert.equal(row.md5Checksum, 'fresh');
  assert.equal(row.modifiedTime, updatedTime);
  db.gdriveSyncQueueAdd(item('small', 10));
  service.setPaused(false);
  await tick();
  assert.deepEqual(downloads.slice(3).map(d => d.expectedSize), [600 * MiB]);
});

test('changing filters unblocks small files behind an ignored large file', async t => {
  const { service, db, downloads } = setup(t);
  db.gdriveSyncQueueAddBatch([item('a', 1), item('big.zip', 600 * MiB), item('b', 1)]);
  service._startQueueWorker();
  await tick();
  db.gdriveStateSet('ignored_extensions', 'zip');
  assert.equal(service.purgeIgnoredQueueItems(), 1);
  await tick();
  assert.deepEqual(downloads.map(d => d.id), ['a', 'b']);
});
