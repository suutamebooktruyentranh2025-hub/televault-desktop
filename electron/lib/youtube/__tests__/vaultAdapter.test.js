const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

function fixture({
  entries = [],
  taskStatus = 'done',
  addEntryOnUpload = false,
  canWrite = true,
  guardAllowed = true,
  tvencSecret = Buffer.alloc(32, 7),
  reason = null,
  enqueueCalls = [],
  cancelledIds = [],
  unsubscribed = { count: 0 },
  vaultUnavailable = false,
} = {}) {
  const index = entries.map((e, i) => (
    typeof e === 'string'
      ? { messageId: i + 1, path: e, enc: e.endsWith('.tvenc') ? { origName: e.slice(e.lastIndexOf('/') + 1, -6) } : null }
      : { messageId: i + 1, ...e }
  ));

  const queue = {
    tasks: [],
    cancel(id) {
      cancelledIds.push(id);
    },
  };

  const vault = {
    chatId: -100123,
    canWrite,
    queue,
    db: {
      getAll() {
        return [...index];
      },
      getEntriesByPath(p) {
        return index.filter((e) => e.path === p);
      },
    },
    async enqueueUpload(localPath, destPath, opts) {
      enqueueCalls.push({ type: 'plain', localPath, destPath, opts });
      if (reason === 'already_queued') {
        const existingTask = { id: 'other-task', status: 'done', onProgress: () => () => {} };
        return { skipped: true, reason: 'already_queued', task: existingTask, done: Promise.resolve() };
      }
      const task = {
        id: 'yt-task-1',
        status: taskStatus,
        speedBps: 1024,
        onProgress(cb) {
          cb(0.5);
          return () => { unsubscribed.count += 1; };
        },
      };
      if (addEntryOnUpload && taskStatus === 'done') {
        index.push({ messageId: index.length + 1, path: destPath });
      }
      return { skipped: false, task, done: Promise.resolve() };
    },
    async enqueueEncryptedUpload(localPath, destPath, opts) {
      enqueueCalls.push({ type: 'enc', localPath, destPath, opts: { ...opts, masterSecretLen: opts.masterSecret?.length } });
      const task = {
        id: 'yt-enc-1',
        status: taskStatus,
        speedBps: 2048,
        onProgress(cb) {
          cb(1);
          return () => { unsubscribed.count += 1; };
        },
      };
      if (addEntryOnUpload && taskStatus === 'done') {
        const baseName = destPath.slice(destPath.lastIndexOf('/') + 1);
        index.push({
          messageId: index.length + 1,
          path: `${destPath}.tvenc`,
          enc: { origName: baseName },
        });
      }
      return { skipped: false, task, done: Promise.resolve() };
    },
  };

  const { createVaultAdapter } = require('../vaultAdapter');
  const adapter = createVaultAdapter({
    resolveVault: async (chatId) => {
      if (vaultUnavailable || String(chatId) !== String(vault.chatId)) return null;
      return vault;
    },
    guardUpload: async () => guardAllowed,
    getTvencKeyService: () => ({
      tryResolveMasterSecretForChat: async () => (tvencSecret ? Buffer.from(tvencSecret) : null),
    }),
  });

  const config = { chatId: String(vault.chatId), folder: '/A/', quality: 720, encrypt: false };
  const request = {
    config,
    video: { id: 'AbCd1234567', title: 'Clip Title' },
    localPath: '/tmp/fake.mp4',
  };

  return { adapter, config, request, vault, index, enqueueCalls, cancelledIds, unsubscribed };
}

describe('youtube/vaultAdapter', () => {
  test('verify destination', async () => {
    const { adapter, config, request } = fixture({
      entries: ['/A/Tên cũ [AbCd1234567].mp4.tvenc'],
      taskStatus: 'failed',
    });
    assert.equal(await adapter.has({ ...config, folder: '/A/' }, 'AbCd1234567'), true);
    assert.equal(await adapter.has({ ...config, folder: '/B/' }, 'AbCd1234567'), false);
    await assert.rejects(
      adapter.upload({ ...request, config: { ...config, folder: '/B/' } }),
      /UPLOAD_FAILED/,
    );
  });

  test('ignores trash, subfolders, and other vaults', async () => {
    const { adapter, config } = fixture({
      entries: [
        '/Rác/Clip [AbCd1234567].mp4',
        '/A/Sub/Clip [AbCd1234567].mp4',
        '/A/Random [OtherId123].mp4',
      ],
    });
    assert.equal(await adapter.has(config, 'AbCd1234567'), false);
    assert.equal(await adapter.has({ ...config, chatId: '-999' }, 'OtherId123'), false);
    assert.equal(await adapter.has(config, 'OtherId123'), true);
  });

  test('checks permissions and tvenc lock without downgrading encryption', async () => {
    const ro = fixture({ canWrite: false });
    await assert.rejects(() => ro.adapter.check(ro.config), (e) => e.code === 'VAULT_READ_ONLY');

    const unavail = fixture({ vaultUnavailable: true });
    await assert.rejects(() => unavail.adapter.check(unavail.config), (e) => e.code === 'VAULT_UNAVAILABLE');

    const locked = fixture({ tvencSecret: null });
    await assert.rejects(
      () => locked.adapter.check({ ...locked.config, encrypt: true }),
      (e) => e.code === 'TVENC_LOCKED',
    );
  });

  test('unindexed upload throws VERIFY_PENDING and already_queued does not falsely succeed', async () => {
    const unindexed = fixture({ taskStatus: 'done', addEntryOnUpload: false });
    await assert.rejects(() => unindexed.adapter.upload(unindexed.request), (e) => e.code === 'VERIFY_PENDING');
    assert.equal(unindexed.unsubscribed.count, 1);

    const queued = fixture({ reason: 'already_queued', addEntryOnUpload: false });
    await assert.rejects(() => queued.adapter.upload(queued.request), (e) => e.code === 'VERIFY_PENDING');
  });

  test('uploads plain with persist:false and encrypted with masterSecret, then verifies in index', async () => {
    const plain = fixture({ addEntryOnUpload: true });
    const res = await plain.adapter.upload(plain.request);
    assert.equal(res.outcome, 'saved');
    assert.equal(plain.enqueueCalls[0].opts.persist, false);
    assert.equal(plain.enqueueCalls[0].opts.metadata.source, 'youtube');
    assert.equal(plain.unsubscribed.count, 1);

    // Second upload skips existing video ID
    const res2 = await plain.adapter.upload(plain.request);
    assert.equal(res2.outcome, 'skipped');
    assert.equal(plain.enqueueCalls.length, 1);

    const enc = fixture({ addEntryOnUpload: true });
    const encRes = await enc.adapter.upload({
      ...enc.request,
      config: { ...enc.config, encrypt: true },
    });
    assert.equal(encRes.outcome, 'saved');
    assert.equal(enc.enqueueCalls[0].type, 'enc');
    assert.equal(enc.enqueueCalls[0].opts.masterSecretLen, 32);
    // masterSecret copy should be zeroized after handoff
    assert.ok(enc.enqueueCalls[0].opts.masterSecret.every((b) => b === 0));
  });

  test('existingIds returns all non-trash video IDs directly in target folder', async () => {
    const { adapter, config } = fixture({
      entries: [
        '/A/One [vidAAA111].mp4',
        '/A/Two [vidBBB222].mp4.tvenc',
        '/A/Sub/Three [vidCCC333].mp4',
        '/Rác/Four [vidDDD444].mp4',
      ],
    });
    const ids = await adapter.existingIds(config);
    assert.deepEqual([...ids].sort(), ['vidAAA111', 'vidBBB222']);
  });

  test('upload forwards task.metadata.uploaderLabel and uploaderType in onProgress', async () => {
    const progressEvents = [];
    const entries = [];
    const { createVaultAdapter } = require('../vaultAdapter');
    const vault = {
      chatId: -1001,
      db: {
        getAll: () => entries,
        getEntriesByPath: (p) => entries.filter((e) => e.path === p),
      },
      queue: { tasks: [] },
      async enqueueUpload(_localPath, destPath) {
        const task = {
          id: 99,
          speedBps: 2048,
          metadata: { uploaderLabel: '@yt_uploader_bot', uploaderType: 'bot' },
          onProgress(cb) {
            cb(0.5);
            return () => {};
          },
        };
        entries.push({ path: destPath, file_name: 'My Video [vidZZZ999].mp4' });
        return {
          task,
          done: Promise.resolve(),
        };
      },
    };
    const adapter = createVaultAdapter({
      resolveVault: async () => vault,
      guardUpload: async () => true,
    });
    const res = await adapter.upload({
      config: { chatId: '-1001', folder: '/A/', quality: 720, encrypt: false },
      video: { id: 'vidZZZ999', title: 'My Video' },
      localPath: '/tmp/v.mp4',
      onProgress: (p) => progressEvents.push(p),
    });
    assert.equal(res.outcome, 'saved');
    assert.ok(progressEvents.length >= 2);
    assert.equal(progressEvents[0].uploaderLabel, '@yt_uploader_bot');
    assert.equal(progressEvents[0].uploaderType, 'bot');
    assert.equal(progressEvents[1].fraction, 0.5);
    assert.equal(progressEvents[1].uploaderLabel, '@yt_uploader_bot');
  });

  test('has and existingIds support acrossVault option while excluding Trash', async () => {
    const { adapter, config } = fixture({
      entries: [
        '/A/One [vidAAA111].mp4',
        '/YouTube/Other Playlist/Two [vidBBB222].mp4.tvenc',
        '/Rác/Three [vidCCC333].mp4',
      ],
    });

    assert.equal(await adapter.has(config, 'vidBBB222'), false);
    assert.equal(await adapter.has(config, 'vidBBB222', { acrossVault: true }), true);
    assert.equal(await adapter.has(config, 'vidCCC333', { acrossVault: true }), false);

    const exactIds = await adapter.existingIds(config);
    assert.deepEqual([...exactIds].sort(), ['vidAAA111']);

    const vaultIds = await adapter.existingIds(config, { acrossVault: true });
    assert.deepEqual([...vaultIds].sort(), ['vidAAA111', 'vidBBB222']);
  });
});
