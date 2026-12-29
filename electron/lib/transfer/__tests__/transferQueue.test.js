const test = require('node:test');
const assert = require('node:assert/strict');
const { TransferQueue, TransferTask } = require('../transferQueue');

test('add() rejects when the transfer fails after retries', async () => {
  const queue = new TransferQueue({
    maxConcurrent: 1,
    maxAttempts: 2,
    baseBackoffMs: 1,
    sleep: async () => {},
  });
  const task = new TransferTask({
    id: 'up:1',
    kind: 'upload',
    label: 'fail.bin',
    run: async () => {
      throw Object.assign(new Error('Too Many Requests: retry after 16'), { code: 429 });
    },
  });

  await assert.rejects(
    () => queue.add(task),
    /Too Many Requests/,
  );
  assert.equal(task.status, 'failed');
});

test('add() resolves when the transfer succeeds', async () => {
  const queue = new TransferQueue({ maxConcurrent: 1, maxAttempts: 1, pacingMs: 0 });
  const task = new TransferTask({
    id: 'up:2',
    kind: 'upload',
    label: 'ok.bin',
    run: async (report) => {
      report(1);
    },
  });

  await queue.add(task);
  assert.equal(task.status, 'done');
});

test('retries wait for Telegram flood retry-after before the next attempt', async () => {
  const sleeps = [];
  const queue = new TransferQueue({
    maxConcurrent: 1,
    maxAttempts: 2,
    baseBackoffMs: 1,
    pacingMs: 0,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  let attempts = 0;
  const task = new TransferTask({
    id: 'up:3',
    kind: 'upload',
    label: 'flood.bin',
    run: async () => {
      attempts += 1;
      throw Object.assign(new Error('Too Many Requests: retry after 16'), { code: 429 });
    },
  });

  await assert.rejects(() => queue.add(task), /Too Many Requests/);
  assert.equal(attempts, 2);
  assert.equal(sleeps[0], 16_000);
});

test('pauses queue when Telegram flood wait exhausts retries and blocks next task', async () => {
  const queue = new TransferQueue({
    maxConcurrent: 1,
    maxAttempts: 2,
    baseBackoffMs: 1,
    pacingMs: 0,
    sleep: async () => {},
  });

  const task1 = new TransferTask({
    id: 'up:fail',
    kind: 'upload',
    label: 'fail.bin',
    run: async () => {
      throw Object.assign(new Error('Too Many Requests: retry after 16'), { code: 429 });
    },
  });

  let task2Started = false;
  const task2 = new TransferTask({
    id: 'up:blocked',
    kind: 'upload',
    label: 'blocked.bin',
    run: async () => {
      task2Started = true;
    },
  });

  const p1 = assert.rejects(() => queue.add(task1), /Too Many Requests/);
  const p2 = queue.add(task2);

  await p1;
  assert.equal(queue.isPaused, true);
  assert.equal(task2Started, false);
  assert.equal(task2.status, 'queued');

  // Resume should unpause and execute task2
  queue.resume();
  assert.equal(queue.isPaused, false);
  await p2;
  assert.equal(task2Started, true);
  assert.equal(task2.status, 'done');
});

test('applies pacing delay on successful upload', async () => {
  const sleeps = [];
  const queue = new TransferQueue({
    maxConcurrent: 1,
    maxAttempts: 1,
    pacingMs: 1500,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

  const task = new TransferTask({
    id: 'up:paced',
    kind: 'upload',
    label: 'paced.bin',
    run: async () => {},
  });

  await queue.add(task);
  assert.equal(task.status, 'done');
  assert.deepEqual(sleeps, [1500]);
});

test('long upload waits pause immediately and resume respects the deadline', async () => {
  const { UploadGate } = require('../../telegram/uploadGate');
  let now = 0;
  const uploadGate = new UploadGate({ now: () => now, sleep: async ms => { now += ms; } });
  const queue = new TransferQueue({ uploadGate, pacingMs: 0 });
  let calls = 0;
  const task = new TransferTask({ id: 'long', kind: 'upload', run: async () => {
    if (++calls === 1) throw new Error('FLOOD_WAIT_90');
  } });
  await assert.rejects(queue.add(task), e => e.uploadPaused);
  assert.equal(calls, 1);
  assert.ok(queue.isPaused);
  queue.resume();
  await queue.add(new TransferTask({ id: 'next', kind: 'upload', run: async () => assert.equal(now, 92000) }));
});

test('parallel uploads and a retry respect an extended account cooldown', async () => {
  const { UploadGate } = require('../../telegram/uploadGate');
  const { wrapClientWithFloodRetry } = require('../../telegram/floodRetry');
  let now = 0;
  const wakeups = [];
  const uploadGate = new UploadGate({
    now: () => now,
    sleep: ms => new Promise(resolve => wakeups.push({ at: now + ms, resolve })),
  });
  const queue = new TransferQueue({ uploadGate, pacingMs: 0 });
  const starts = [];
  const client = wrapClientWithFloodRetry({ invoke: async () => {
    starts.push(now);
    if (starts.length === 1) throw new Error('FLOOD_WAIT_4');
  } }, { uploadGate });
  const tasks = [1, 2].map(id => new TransferTask({
    id, kind: 'upload', run: (_, signal) => client.invoke({
      _: 'sendMessage', input_message_content: { _: 'inputMessageDocument' },
    }, signal),
  }));
  const done = Promise.all(tasks.map(task => queue.add(task)));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(starts, [0]);
  assert.equal(uploadGate.until, 6000);
  uploadGate.defer(9);
  while (wakeups.length) {
    const next = wakeups.sort((a, b) => a.at - b.at).shift();
    now = next.at;
    next.resolve();
    await new Promise(resolve => setImmediate(resolve));
  }
  await done;
  assert.deepEqual(starts, [0, 11000, 12500]);
  assert.ok(tasks.every(task => task.status === 'done' && !task.error));
});

test('setMaxConcurrent allows scaling above 5 up to hard cap of 20', () => {
  const queue = new TransferQueue({ maxConcurrent: 2, pacingMs: 0 });
  queue.setMaxConcurrent(8);
  assert.equal(queue.maxConcurrent, 8);
  queue.setMaxConcurrent(50);
  assert.equal(queue.maxConcurrent, 20);
  queue.setMaxConcurrent(0);
  assert.equal(queue.maxConcurrent, 1);
});

test('pauseTask pauses running and queued tasks cleanly without marking failed', async () => {
  const queue = new TransferQueue({ maxConcurrent: 1, pacingMs: 0 });
  let aborted = false;
  const t1 = new TransferTask({
    id: 'p1',
    kind: 'upload',
    label: 'one.cbz',
    run: (_report, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        aborted = true;
        reject(new Error('aborted'));
      });
    }),
  });
  const t2 = new TransferTask({
    id: 'p2',
    kind: 'upload',
    label: 'two.cbz',
    run: async () => {},
  });

  queue.add(t1);
  queue.add(t2);
  await new Promise((r) => setImmediate(r));

  assert.equal(t1.status, 'running');
  assert.equal(t2.status, 'queued');

  assert.equal(queue.pauseTask('p2'), true);
  assert.equal(t2.status, 'paused');

  assert.equal(queue.pauseTask('p1'), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(aborted, true);
  assert.equal(t1.status, 'paused');
  assert.equal(t1.error, null);
});

test('cancel works on paused tasks and cancelAll cancels all active tasks without touching finished ones', async () => {
  const queue = new TransferQueue({ maxConcurrent: 1, pacingMs: 0 });
  const tRunning = new TransferTask({
    id: 'c1',
    kind: 'upload',
    label: 'running.cbz',
    run: (_report, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  });
  const tQueued = new TransferTask({ id: 'c2', kind: 'download', label: 'queued.cbz', run: async () => {} });
  const tPaused = new TransferTask({ id: 'c3', kind: 'download', label: 'paused.cbz', run: async () => {} });
  tPaused.status = 'paused';
  const tDone = new TransferTask({ id: 'c4', kind: 'upload', label: 'done.cbz', run: async () => {} });
  tDone.status = 'done';

  queue.add(tRunning).catch(() => {});
  queue.add(tQueued).catch(() => {});
  queue.tasks.push(tPaused, tDone);
  await new Promise((r) => setImmediate(r));

  // Cancel a single paused task
  queue.cancel('c3');
  assert.equal(tPaused.status, 'cancelled');

  // Re-add another paused task and test cancelAll
  const tPaused2 = new TransferTask({ id: 'c5', kind: 'upload', label: 'paused2.cbz', run: async () => {} });
  tPaused2.status = 'paused';
  queue.tasks.push(tPaused2);

  queue.cancelAll();
  await new Promise((r) => setImmediate(r));

  assert.equal(tRunning.status, 'cancelled');
  assert.equal(tQueued.status, 'cancelled');
  assert.equal(tPaused2.status, 'cancelled');
  assert.equal(tDone.status, 'done');
});
