const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { VaultService } = require('../vaultService');
const { openIndexDb } = require('../../db/indexDb');

describe('VaultService.enqueueUpload', () => {
  let tmpDir;
  let db;
  let vault;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enqueue-upload-test-'));
    db = openIndexDb(path.join(tmpDir, 'test.db'));
    vault = new VaultService({
      client: { invoke: async () => ({}), on: () => {}, off: () => {} },
      db,
      chatId: 100,
      queue: { add: () => Promise.resolve(), onStatusChange: null },
    });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('skips upload when matching entry with same size and sha256 already exists', async () => {
    const filePath = path.join(tmpDir, 'sample.cbz');
    const content = 'test file content for duplicate check';
    fs.writeFileSync(filePath, content);
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    const size = Buffer.byteLength(content);

    // Seed existing entry into db
    db.upsert({
      messageId: 1,
      name: 'sample.cbz',
      path: '/manga/sample.cbz',
      size,
      sha256,
      mtime: new Date(),
    });

    // Attempt to enqueue upload with knownSha in metadata and options
    const res = await vault.enqueueUpload(filePath, '/manga/sample.cbz', {
      sha256,
      metadata: { source: 'gdrive', sha256 },
    });

    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'duplicate');
  });

  test('skips upload when matching entry exists and knownSha is not provided (computes sha)', async () => {
    const filePath = path.join(tmpDir, 'sample2.cbz');
    const content = 'another test content';
    fs.writeFileSync(filePath, content);
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    const size = Buffer.byteLength(content);

    // Seed existing entry into db
    db.upsert({
      messageId: 2,
      name: 'sample2.cbz',
      path: '/manga/sample2.cbz',
      size,
      sha256,
      mtime: new Date(),
    });

    // Attempt to enqueue upload without knownSha
    const res = await vault.enqueueUpload(filePath, '/manga/sample2.cbz');

    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'duplicate');
  });

  test('skips upload when matching destPath is already active in queue', async () => {
    const filePath = path.join(tmpDir, 'sample3.cbz');
    fs.writeFileSync(filePath, 'sample 3 content');

    // Simulate an active task in queue
    vault.queue.tasks = [
      {
        kind: 'upload',
        destPath: '/manga/sample3.cbz',
        status: 'running',
        _donePromise: Promise.resolve(),
      },
    ];

    const res = await vault.enqueueUpload(filePath, '/manga/sample3.cbz');

    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'already_queued');
  });

  test('skips upload when matching destPath is paused in queue', async () => {
    const filePath = path.join(tmpDir, 'sample3_paused.cbz');
    fs.writeFileSync(filePath, 'sample 3 paused content');

    vault.queue.tasks = [
      {
        kind: 'upload',
        destPath: '/manga/sample3_paused.cbz',
        status: 'paused',
        _donePromise: null,
      },
    ];

    const res = await vault.enqueueUpload(filePath, '/manga/sample3_paused.cbz');

    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'already_queued');
    await assert.doesNotReject(res.done);
  });

  test('returns rejecting done promise when active task in queue fails, without unhandled rejection', async () => {
    const filePath = path.join(tmpDir, 'sample3_fail.cbz');
    fs.writeFileSync(filePath, 'sample 3 fail content');

    const failedPromise = Promise.reject(new Error('Simulated network error'));
    failedPromise.catch(() => {});

    vault.queue.tasks = [
      {
        kind: 'upload',
        destPath: '/manga/sample3_fail.cbz',
        status: 'running',
        _donePromise: failedPromise,
      },
    ];

    const res = await vault.enqueueUpload(filePath, '/manga/sample3_fail.cbz');

    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'already_queued');
    await assert.rejects(res.done, /Simulated network error/);
  });

  test('send failure retains the Telegram code and server wait for all uploads', async () => {
    vault.client = new (require('node:events').EventEmitter)();
    let wait;
    vault.queue.uploadGate = { defer: seconds => { wait = seconds; } };
    const done = vault._awaitUploadComplete(100, () => {});
    vault.client.emit('update', {
      _: 'updateMessageSendFailed', old_message_id: 100,
      error: { code: 429, message: 'Limit' }, message: { sending_state: { retry_after: 93 } },
    });
    await assert.rejects(done, { code: 429, retry_after: 93 });
    assert.equal(wait, 93);
  });

  test('_awaitUploadComplete resolves immediately when updateMessageSendSucceeded arrives without updateFile', async () => {
    let updateHandler = null;
    vault.client = {
      invoke: async () => ({}),
      on: (event, handler) => {
        if (event === 'update') updateHandler = handler;
      },
      off: (event, handler) => {
        if (event === 'update' && updateHandler === handler) updateHandler = null;
      },
    };

    const promise = vault._awaitUploadComplete(100, () => {}, null);

    assert.equal(typeof updateHandler, 'function');

    // TDLib emits updateMessageSendSucceeded directly (without separate updateFile completed)
    updateHandler({
      _: 'updateMessageSendSucceeded',
      old_message_id: 100,
      message: { id: 999 },
    });

    const realId = await promise;
    assert.equal(realId, 999);
  });

  test('_awaitUploadComplete falls back to file.expected_size when file.size is 0', async () => {
    let updateHandler = null;
    vault.client = {
      invoke: async () => ({}),
      on: (event, handler) => {
        if (event === 'update') updateHandler = handler;
      },
      off: (event, handler) => {
        if (event === 'update' && updateHandler === handler) updateHandler = null;
      },
    };

    const reported = [];
    const promise = vault._awaitUploadComplete(101, (f) => reported.push(f), 7);

    try {
      updateHandler({
        _: 'updateFile',
        file: {
          id: 7,
          size: 0,
          expected_size: 1000,
          remote: { uploaded_size: 400, is_uploading_completed: false },
        },
      });
      assert.deepEqual(reported, [0.4]);
    } finally {
      updateHandler?.({
        _: 'updateMessageSendSucceeded',
        old_message_id: 101,
        message: { id: 1001 },
      });
    }

    const realId = await promise;
    assert.equal(realId, 1001);
  });

  test('does not persist gdrive uploads into the manual transfers table', async () => {
    const filePath = path.join(tmpDir, 'gdrive_item.cbz');
    fs.writeFileSync(filePath, 'gdrive content');
    let addCalls = 0;
    vault.db.transferAdd = () => {
      addCalls += 1;
      return addCalls;
    };
    vault.queue.tasks = [];
    vault.queue.add = (task) => {
      vault.queue.tasks.push(task);
      return Promise.resolve();
    };

    const gdriveRes = await vault.enqueueUpload(filePath, '/manga/gdrive_item.cbz', {
      metadata: { source: 'gdrive' },
    });
    assert.equal(gdriveRes.skipped, false);
    assert.equal(gdriveRes.task.persistId, null);
    assert.match(gdriveRes.task.id, /^up:ephemeral:/);
    assert.equal(addCalls, 0);

    const manualRes = await vault.enqueueUpload(filePath, '/manga/manual_item.cbz');
    assert.equal(manualRes.skipped, false);
    assert.equal(manualRes.task.persistId, 1);
    assert.equal(manualRes.task.id, 'up:1');
    assert.equal(addCalls, 1);
  });

  test('restorePendingTransfers purges legacy leaked gdrive temp uploads', async () => {
    const tempDir = path.join(tmpDir, 'gdrive-sync');
    fs.mkdirSync(tempDir, { recursive: true });
    const legacyTempPath = path.join(tempDir, '1AbCdEfGhIjKlMnOpQrStUvWx_Cutie Boy T02.cbz');
    fs.writeFileSync(legacyTempPath, 'temp data');
    const customTempPath = path.join(tmpDir, '1AbCdEfGhIjKlMnOpQrStUvWx_Cutie Boy T05.cbz');
    fs.writeFileSync(customTempPath, 'temp data 2');
    const normalUploadPath = path.join(tmpDir, 'ManualUpload.cbz');
    fs.writeFileSync(normalUploadPath, 'manual data');

    const removed = [];
    const restored = [];
    vault.db.transfersPending = () => [
      { id: 1, kind: 'upload', status: 'running', localPath: legacyTempPath, destPath: '/Cutie Boy/Cutie Boy T02.cbz' },
      { id: 2, kind: 'upload', status: 'queued', localPath: customTempPath, destPath: '/Cutie Boy/Cutie Boy T05.cbz' },
      { id: 3, kind: 'upload', status: 'queued', localPath: normalUploadPath, destPath: '/ManualUpload.cbz' },
    ];
    vault.db.transferRemove = (id) => removed.push(id);
    vault.db.transferUpdate = () => {};
    vault._isUploadAlreadyOnVault = async () => false;
    vault.queue.tasks = [];
    vault.queue.onChange = () => {};
    vault.queue.restorePaused = (task) => {
      restored.push(task);
      vault.queue.tasks.push(task);
    };

    await vault.restorePendingTransfers({ autoStart: false });

    assert.deepEqual(removed, [1, 2]);
    assert.deepEqual(restored.map((t) => t.persistId), [3]);
  });
});

