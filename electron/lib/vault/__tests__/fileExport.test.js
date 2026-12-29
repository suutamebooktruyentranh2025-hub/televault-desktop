const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { exportVaultFolder } = require('../fileExport');

test('exportVaultFolder enqueues all uncached files upfront before awaiting completion', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-export-folder-'));
  const cacheDir = path.join(tmpRoot, 'cache');
  const saveDir = path.join(tmpRoot, 'save');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(saveDir, { recursive: true });

  const entries = [
    { messageId: 1, path: '/Manga/A/01.cbz', size: 10 },
    { messageId: 2, path: '/Manga/A/02.cbz', size: 10 },
    { messageId: 3, path: '/Manga/A/03.cbz', size: 10 },
  ];

  const enqueuedIds = [];
  const resolvers = new Map();

  const fakeVault = {
    queue: { onChange: () => {} },
    enqueueDownload(entry) {
      enqueuedIds.push(entry.messageId);
      const task = { id: `down:${entry.messageId}`, metadata: { vaultPath: entry.path } };
      const done = new Promise((resolve) => {
        resolvers.set(entry.messageId, () => {
          const cached = path.join(cacheDir, `${entry.messageId}.cbz`);
          fs.writeFileSync(cached, `data-${entry.messageId}`);
          resolve(cached);
        });
      });
      return { task, done };
    },
  };

  const db = {
    getAll: () => entries,
    getSaveAsDirectory: () => saveDir,
  };

  const progressEvents = [];
  const exportPromise = exportVaultFolder({
    db,
    settingsDb: db,
    vault: fakeVault,
    folderPrefix: '/Manga/A/',
    onProgress: (current, total, name) => progressEvents.push({ current, total, name }),
  });

  // Allow microtasks before any download resolves: ALL 3 files must already be enqueued
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(enqueuedIds, [1, 2, 3]);

  // Complete downloads out of order
  resolvers.get(2)();
  resolvers.get(1)();
  resolvers.get(3)();

  const result = await exportPromise;
  assert.equal(result.saved, 3);
  assert.equal(result.failed, 0);
  assert.equal(result.total, 3);
  assert.ok(fs.existsSync(path.join(saveDir, 'A', '01.cbz')));
  assert.ok(fs.existsSync(path.join(saveDir, 'A', '02.cbz')));
  assert.ok(fs.existsSync(path.join(saveDir, 'A', '03.cbz')));
  assert.equal(progressEvents[progressEvents.length - 1].current, 3);

  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('exportVaultFolder treats cancelled tasks as cancelled instead of failed', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-export-cancel-'));
  const saveDir = path.join(tmpRoot, 'save');
  fs.mkdirSync(saveDir, { recursive: true });

  const entries = [
    { messageId: 10, path: '/Manga/B/01.cbz', size: 10 },
    { messageId: 11, path: '/Manga/B/02.cbz', size: 10 },
  ];

  const fakeVault = {
    queue: { onChange: () => {} },
    enqueueDownload(entry) {
      const task = { id: `down:${entry.messageId}`, status: 'queued', metadata: { vaultPath: entry.path } };
      const done = new Promise((_, reject) => {
        setImmediate(() => {
          task.status = 'cancelled';
          reject(new Error('Transfer cancelled'));
        });
      });
      return { task, done };
    },
  };

  const db = {
    getAll: () => entries,
    getSaveAsDirectory: () => saveDir,
  };

  const result = await exportVaultFolder({
    db,
    settingsDb: db,
    vault: fakeVault,
    folderPrefix: '/Manga/B/',
  });

  assert.equal(result.saved, 0);
  assert.equal(result.failed, 0);
  assert.equal(result.cancelledCount, 2);
  assert.equal(result.cancelled, true);

  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('exportVaultFolder waits when download is paused and succeeds after resume', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-export-pause-'));
  const cacheDir = path.join(tmpRoot, 'cache');
  const saveDir = path.join(tmpRoot, 'save');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(saveDir, { recursive: true });

  const entries = [
    { messageId: 20, path: '/Manga/C/01.cbz', size: 10 },
    { messageId: 21, path: '/Manga/C/02.cbz', size: 10 },
  ];

  const { TransferQueue, TransferTask } = require('../../transfer/transferQueue');
  const queue = new TransferQueue({ maxConcurrent: 2, pacingMs: 0 });
  const tasks = [];
  let attemptCount = 0;

  const fakeVault = {
    queue,
    enqueueDownload(entry) {
      let resolvePath;
      let rejectPath;
      const pathPromise = new Promise((resolve, reject) => {
        resolvePath = resolve;
        rejectPath = reject;
      });
      const task = new TransferTask({
        id: `down:${entry.messageId}`,
        kind: 'download',
        label: path.basename(entry.path),
        metadata: { vaultPath: entry.path },
        run: async (_report, signal) => {
          attemptCount += 1;
          try {
            if (attemptCount <= 2) {
              await new Promise((_, reject) => {
                signal.addEventListener('abort', () => reject(new Error('aborted')));
              });
            }
            const cached = path.join(cacheDir, `${entry.messageId}.cbz`);
            fs.writeFileSync(cached, `resumed-${entry.messageId}`);
            resolvePath(cached);
          } catch (e) {
            if (task.status !== 'paused') {
              rejectPath(e);
            }
            throw e;
          }
        },
      });
      tasks.push(task);
      const done = queue.add(task);
      done.catch((err) => {
        if (task.status !== 'paused') rejectPath(err);
      });
      return { task, done: pathPromise };
    },
  };

  const db = {
    getAll: () => entries,
    getSaveAsDirectory: () => saveDir,
  };

  const exportPromise = exportVaultFolder({
    db,
    settingsDb: db,
    vault: fakeVault,
    folderPrefix: '/Manga/C/',
  });

  await new Promise((r) => setImmediate(r));
  // Pause both running downloads
  queue.pauseTask('down:20');
  queue.pauseTask('down:21');
  await new Promise((r) => setImmediate(r));
  assert.ok(tasks.every((t) => t.status === 'paused'));

  // Resume both downloads
  queue.startTask(tasks[0]);
  queue.startTask(tasks[1]);

  const result = await exportPromise;
  assert.equal(result.saved, 2);
  assert.equal(result.failed, 0);
  assert.equal(result.cancelled, false);
  assert.ok(fs.existsSync(path.join(saveDir, 'C', '01.cbz')));
  assert.ok(fs.existsSync(path.join(saveDir, 'C', '02.cbz')));

  fs.rmSync(tmpRoot, { recursive: true, force: true });
});
