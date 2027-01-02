const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openStore } = require('../store');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeHarness({ existingIds = [], failIds = new Set(), blockFirstUpload = false, dir = null } = {}) {
  const tmpDir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-test-'));
  const store = openStore(tmpDir);
  const started = [];
  const existing = new Set(existingIds);
  const firstUploadGate = deferred();
  let uploadEntered = deferred();
  let uploadCount = 0;
  let released = [];
  let swept = false;
  const snapshots = [];

  const engine = {
    async inspect(source) {
      if (source.kind === 'playlist') {
        return {
          title: 'My Playlist',
          videos: [
            { id: 'v1', title: 'Video 1', availability: 'public' },
            { id: 'v2', title: 'Video 2', availability: 'public' },
          ],
        };
      }
      return {
        title: `Title ${source.id}`,
        videos: [{ id: source.id, title: `Title ${source.id}`, availability: 'public' }],
      };
    },
    async prepare(video) {
      started.push(video.id);
      return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 100 };
    },
    release(jobId) {
      released.push(jobId);
    },
    sweep() {
      swept = true;
    },
  };

  const adapter = {
    async check() {},
    async has(_config, videoId) {
      return existing.has(videoId);
    },
    async upload({ config, video, signal }) {
      uploadCount += 1;
      if (blockFirstUpload && uploadCount === 1) {
        uploadEntered.resolve();
        await new Promise((resolve, reject) => {
          const onAbort = () => {
            const err = new Error('Cancelled');
            err.code = 'CANCELLED';
            reject(err);
          };
          if (signal?.aborted) return onAbort();
          signal?.addEventListener('abort', onAbort, { once: true });
          firstUploadGate.promise.then(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
          });
        });
      }
      if (failIds.has(video.id)) {
        const err = new Error('UPLOAD_FAILED');
        err.code = 'UPLOAD_FAILED';
        throw err;
      }
      existing.add(video.id);
      return { outcome: 'saved', destPath: `${config.folder}${video.title} [${video.id}].mp4` };
    },
    async hasActiveTransfer() {
      return false;
    },
  };

  const { createYoutubeService } = require('../service');
  const service = createYoutubeService({
    store,
    engine,
    adapter,
    sessionId: 'sess-1',
    emit: (snap) => snapshots.push(snap),
    probeTools: async () => ({ ok: true, versions: { downloader: '2025.03.31', ffmpeg: '7.1' } }),
  });

  const waitFor = async (predicateOrStatus, timeoutMs = 2000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const snap = service.snapshot();
      const match = typeof predicateOrStatus === 'function'
        ? predicateOrStatus(snap)
        : (
          snap.active?.status === predicateOrStatus ||
          snap.queued[0]?.status === predicateOrStatus ||
          snap.recent[0]?.status === predicateOrStatus
        );
      if (match) return snap;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`Timed out waiting for ${predicateOrStatus}; snapshot=${JSON.stringify(service.snapshot())}`);
  };

  return {
    dir: tmpDir,
    store,
    service,
    started,
    existing,
    released,
    snapshots,
    uploadEntered: () => uploadEntered.promise,
    finishFirstUpload: () => firstUploadGate.resolve(),
    wasSwept: () => swept,
    waitFor,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

async function fixtureWithBlockedFirstUpload() {
  const h = makeHarness({ blockFirstUpload: true });
  await h.service.init();
  await h.service.dispatch({
    type: 'enqueue',
    source: { kind: 'playlist', id: 'PL1' },
    config: { chatId: '-1001', folder: '/YouTube/My Playlist/', quality: 720, encrypt: false },
  });
  await h.uploadEntered();
  return h;
}

describe('youtube/service', () => {
  test('pause aborts active upload immediately and resumes cleanly', async () => {
    const h = await fixtureWithBlockedFirstUpload();
    try {
      await h.service.dispatch({ type: 'pause' });
      // Must pause immediately without waiting for finishFirstUpload() and preserve staging files
      await h.waitFor('paused');
      assert.equal(h.service.snapshot().active, null);
      assert.equal(h.service.snapshot().queued[0].status, 'paused');
      assert.equal(h.service.snapshot().paused, true);
      assert.deepEqual(h.started, ['v1']);
      assert.deepEqual(h.released, []);

      await h.service.dispatch({ type: 'resume' });
      await h.waitFor('completed');
      assert.deepEqual(h.started, ['v1', 'v1', 'v2']);
      assert.ok(h.released.length >= 1);
    } finally {
      await h.service.dispose();
      h.cleanup();
    }
  });

  test('recovery keeps paused until resume and reconciles existing items without redownloading', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-recover-'));
    try {
      const s = openStore(dir);
      s.enqueue({
        id: 'job-1',
        source: { kind: 'playlist', id: 'PL1' },
        title: 'My Playlist',
        config: { chatId: '-1001', folder: '/YouTube/My Playlist/', quality: 720, encrypt: false },
        status: 'running',
        items: [
          { videoId: 'v1', title: 'Video 1', stage: 'upload', outcome: 'pending' },
          { videoId: 'v2', title: 'Video 2', stage: 'scan', outcome: 'pending' },
        ],
        failedIds: [],
        createdAt: '2027-01-02T00:00:00.000Z',
      });
      s.enqueue({
        id: 'job-2',
        source: { kind: 'video', id: 'v3' },
        title: 'Video 3',
        config: { chatId: '-1001', folder: '/YouTube/Single Videos/', quality: 720, encrypt: false },
        status: 'queued',
        items: [],
        failedIds: [],
        createdAt: '2027-01-02T00:01:00.000Z',
      });
      s.close();

      // Simulate v1 already reached Telegram before crash!
      const h = makeHarness({ dir, existingIds: ['v1'] });
      await h.service.init();
      assert.equal(h.service.snapshot().paused, true);
      assert.equal(h.service.snapshot().queued[0].status, 'interrupted');
      assert.equal(h.started.length, 0);
      assert.equal(h.wasSwept(), true);

      await h.service.dispatch({ type: 'resume' });
      await h.waitFor((snap) => snap.recent.length === 2);
      // v1 skipped because it is already in vault index; v2 downloaded before v3 (FIFO)
      assert.deepEqual(h.started, ['v2', 'v3']);
      await h.service.dispose();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('partial failure allows retry of only failedIds using immutable original config', async () => {
    const failIds = new Set(['v2']);
    const h = makeHarness({ failIds });
    try {
      await h.service.init();
      const { jobId } = await h.service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL1' },
        config: { chatId: '-1001', folder: '/YouTube/Orig/', quality: 720, encrypt: false },
      });
      await h.waitFor((snap) => snap.recent.some((j) => j.id === jobId && j.status === 'partial'));
      assert.deepEqual(h.service.snapshot().recent[0].failedIds, ['v2']);

      failIds.clear();
      h.started.length = 0;
      const retryRes = await h.service.dispatch({ type: 'retry', jobId });
      await h.waitFor((snap) => snap.recent.some((j) => j.id === retryRes.jobId && j.status === 'completed'));
      assert.deepEqual(h.started, ['v2']);
      assert.equal(h.service.snapshot().recent[0].config.folder, '/YouTube/Orig/');
    } finally {
      await h.service.dispose();
      h.cleanup();
    }
  });

  test('playlist destination change requires confirmChange and locks while queued', async () => {
    const h = makeHarness();
    try {
      await h.service.init();
      const saved = await h.service.dispatch({
        type: 'savePlaylist',
        source: { kind: 'playlist', id: 'PL1' },
        config: { chatId: '-1001', folder: '/YouTube/One/', quality: 720, encrypt: false },
        expectedRevision: 0,
      });
      assert.equal(saved.playlistId, 'PL1');

      await assert.rejects(
        () => h.service.dispatch({
          type: 'savePlaylist',
          source: { kind: 'playlist', id: 'PL1' },
          config: { chatId: '-1001', folder: '/YouTube/Two/', quality: 720, encrypt: false },
          expectedRevision: 1,
          confirmChange: false,
        }),
        (e) => e.code === 'CONFIRM_REQUIRED',
      );

      await h.service.dispatch({
        type: 'savePlaylist',
        source: { kind: 'playlist', id: 'PL1' },
        config: { chatId: '-1001', folder: '/YouTube/Two/', quality: 720, encrypt: false },
        expectedRevision: 1,
        confirmChange: true,
      });
      assert.equal(h.service.snapshot().playlists[0].config.folder, '/YouTube/Two/');
    } finally {
      await h.service.dispose();
      h.cleanup();
    }
  });

  test('inspect caches results, savePlaylist fetches real title/folder, and enqueue registers new playlist', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-inspect-'));
    let inspectCalls = 0;
    const store = openStore(tmpDir);
    const engine = {
      async inspect(source) {
        inspectCalls += 1;
        return {
          title: source.id === 'PLILbRaO0I2U8' ? 'TẦN THƯƠNG' : 'My Playlist',
          videos: [
            { id: 'v1', title: 'Episode 1', availability: 'public' },
            { id: 'v2', title: 'Episode 2', availability: 'public' },
          ],
        };
      },
      async prepare(video) {
        return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 10 };
      },
      release() {},
      sweep() {},
    };
    const existing = new Set();
    const adapter = {
      async check() {},
      async has(_c, vid) { return existing.has(vid); },
      async upload({ config, video }) {
        existing.add(video.id);
        return { outcome: 'saved', destPath: `${config.folder}${video.title} [${video.id}].mp4` };
      },
      async hasActiveTransfer() { return false; },
    };
    const { createYoutubeService } = require('../service');
    const service = createYoutubeService({
      store,
      engine,
      adapter,
      sessionId: 'sess-insp',
      probeTools: async () => ({ ok: true }),
    });
    try {
      await service.init();

      const res1 = await service.dispatch({ type: 'inspect', source: { kind: 'playlist', id: 'PLILbRaO0I2U8' } });
      const res2 = await service.dispatch({ type: 'inspect', source: { kind: 'playlist', id: 'PLILbRaO0I2U8' } });
      assert.equal(res1.info.title, 'TẦN THƯƠNG');
      assert.equal(res1.info.videos.length, 2);
      assert.equal(res2.info.title, 'TẦN THƯƠNG');
      assert.equal(inspectCalls, 1);

      await service.dispatch({
        type: 'savePlaylist',
        source: { kind: 'playlist', id: 'PLILbRaO0I2U8' },
        config: { chatId: '-1001', folder: '', quality: 1080, encrypt: false },
        expectedRevision: 0,
      });
      const pl = service.snapshot().playlists.find((p) => p.id === 'PLILbRaO0I2U8');
      assert.equal(pl.title, 'TẦN THƯƠNG');
      assert.equal(pl.config.folder, '/YouTube/TẦN THƯƠNG/');
      assert.equal(pl.total, 2);

      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL_NEW' },
        config: { chatId: '-1001', folder: '', quality: 720, encrypt: false },
      });
      const registered = service.snapshot().playlists.find((p) => p.id === 'PL_NEW');
      assert.ok(registered, 'new playlist should be registered on enqueue');
      assert.equal(registered.title, 'My Playlist');
      assert.equal(registered.config.folder, '/YouTube/My Playlist/');
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('enqueue with selectedIds only downloads selected videos while keeping playlist total', async () => {
    const h = makeHarness();
    try {
      await h.service.init();
      const { jobId } = await h.service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL_SEL' },
        config: { chatId: '-1001', folder: '/YouTube/My Playlist/', quality: 720, encrypt: false },
        selectedIds: ['v2'],
      });
      await h.waitFor((snap) => snap.recent.some((j) => j.id === jobId && j.status === 'completed'));
      assert.deepEqual(h.started, ['v2']);
      const pl = h.service.snapshot().playlists.find((p) => p.id === 'PL_SEL');
      assert.equal(pl.total, 2);
    } finally {
      await h.service.dispose();
      h.cleanup();
    }
  });

  test('inspect annotates alreadyInVault and refreshPlaylist bypasses cache and updates thumbnail/counts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-refresh-'));
    let inspectCalls = 0;
    const store = openStore(tmpDir);
    const engine = {
      async inspect() {
        inspectCalls += 1;
        if (inspectCalls === 1) {
          return {
            title: 'My Playlist',
            thumbnailUrl: 'https://i.ytimg.com/vi/v1/mqdefault.jpg',
            videos: [
              { id: 'v1', title: 'One', availability: 'public', thumbnailUrl: 'https://i.ytimg.com/vi/v1/mqdefault.jpg' },
              { id: 'v2', title: 'Two', availability: 'public', thumbnailUrl: 'https://i.ytimg.com/vi/v2/mqdefault.jpg' },
            ],
          };
        }
        return {
          title: 'My Playlist Updated',
          thumbnailUrl: 'https://i.ytimg.com/vi/v3/mqdefault.jpg',
          videos: [
            { id: 'v1', title: 'One', availability: 'public' },
            { id: 'v2', title: 'Two', availability: 'public' },
            { id: 'v3', title: 'Three', availability: 'public' },
          ],
        };
      },
      async prepare() { return { localPath: '', size: 0 }; },
      release() {},
      sweep() {},
    };
    const existing = new Set(['v1']);
    const adapter = {
      async check() {},
      async has(_c, vid) { return existing.has(vid); },
      async existingIds() { return new Set(existing); },
      async upload() { return { outcome: 'saved', destPath: '/x.mp4' }; },
      async hasActiveTransfer() { return false; },
    };
    const { createYoutubeService } = require('../service');
    const service = createYoutubeService({
      store,
      engine,
      adapter,
      sessionId: 'sess-ref',
      probeTools: async () => ({ ok: true }),
    });
    try {
      await service.init();
      const insp = await service.dispatch({
        type: 'inspect',
        source: { kind: 'playlist', id: 'PL_REF' },
        chatId: '-1001',
        folder: '/YouTube/My Playlist/',
      });
      assert.equal(insp.info.videos[0].alreadyInVault, true);
      assert.equal(insp.info.videos[1].alreadyInVault, false);
      assert.equal(insp.info.alreadyInVaultCount, 1);

      await service.dispatch({
        type: 'savePlaylist',
        source: { kind: 'playlist', id: 'PL_REF' },
        config: { chatId: '-1001', folder: '', quality: 720, encrypt: false },
        expectedRevision: 0,
      });

      const refreshed = await service.dispatch({ type: 'refreshPlaylist', playlistId: 'PL_REF' });
      assert.equal(inspectCalls, 2);
      assert.equal(refreshed.total, 3);
      assert.equal(refreshed.synced, 1);
      assert.equal(refreshed.newCount, 2);

      const pl = service.snapshot().playlists.find((p) => p.id === 'PL_REF');
      assert.equal(pl.title, 'My Playlist Updated');
      assert.equal(pl.thumbnailUrl, 'https://i.ytimg.com/vi/v3/mqdefault.jpg');
      assert.equal(pl.firstVideoId, 'v1');
      assert.equal(pl.synced, 1);
      assert.equal(pl.total, 3);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('init publishes initial snapshot immediately before slow probeTools completes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-fast-init-'));
    const { openStore } = require('../store');
    const { createYoutubeService } = require('../service');
    const store = openStore(tmpDir);
    const events = [];
    let releaseProbe;
    const probeGate = new Promise((resolve) => {
      releaseProbe = resolve;
    });

    const service = createYoutubeService({
      store,
      engine: {
        inspect: async () => ({ title: 'T', videos: [] }),
        prepare: async () => ({ localPath: '/tmp/a.mp4', size: 1 }),
        release: () => {},
        sweep: () => {},
      },
      adapter: {
        check: async () => {},
        has: async () => false,
        upload: async () => ({ destPath: '/YouTube/a.mp4' }),
      },
      emit: (snap) => events.push(snap),
      sessionId: 'sess-fast',
      probeTools: async () => {
        await probeGate;
        return { ok: false, errorCode: 'TOOLS_MISSING' };
      },
    });

    try {
      const initPromise = service.init();
      // Initial SQLite snapshot must already be emitted before probeTools resolves.
      assert.equal(events.length, 1);
      assert.equal(events[0].sessionId, 'sess-fast');
      assert.equal(events[0].toolsStatus.ok, true);

      releaseProbe();
      await initPromise;

      assert.ok(events.length >= 2);
      assert.equal(events[events.length - 1].toolsStatus.ok, false);
      assert.equal(events[events.length - 1].toolsStatus.errorCode, 'TOOLS_MISSING');
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('updates playlist synced count live after each video finishes during an active job', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-live-sync-'));
    const { openStore } = require('../store');
    const { createYoutubeService } = require('../service');
    const store = openStore(tmpDir);
    let releaseSecondUpload;
    const secondGate = new Promise((resolve) => {
      releaseSecondUpload = resolve;
    });
    let uploadCalls = 0;

    const service = createYoutubeService({
      store,
      engine: {
        inspect: async () => ({
          title: 'Live Playlist',
          videos: [
            { id: 'v1', title: 'Video 1' },
            { id: 'v2', title: 'Video 2' },
          ],
        }),
        prepare: async (video) => ({ localPath: `/tmp/${video.id}.mp4`, size: 10 }),
        release: () => {},
        sweep: () => {},
      },
      adapter: {
        check: async () => {},
        has: async () => false,
        upload: async () => {
          uploadCalls += 1;
          if (uploadCalls === 2) {
            await secondGate;
          }
          return { outcome: 'saved', destPath: '/YouTube/Live Playlist/file.mp4' };
        },
      },
      sessionId: 'sess-live',
      probeTools: async () => ({ ok: true }),
    });

    try {
      await service.init();
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL_LIVE' },
        config: { chatId: '-1001', folder: '/YouTube/Live Playlist/', quality: 720, encrypt: false },
      });

      const waitUntil = async (fn) => {
        const deadline = Date.now() + 2000;
        while (!fn()) {
          if (Date.now() > deadline) throw new Error('waitUntil timeout');
          await new Promise((r) => setTimeout(r, 10));
        }
      };

      await waitUntil(() => uploadCalls === 2);
      const midSnap = service.snapshot();
      const midPl = midSnap.playlists.find((p) => p.id === 'PL_LIVE');
      assert.ok(midPl);
      assert.equal(midPl.synced, 1);
      assert.equal(midPl.total, 2);

      releaseSecondUpload();
      await waitUntil(() => !service.snapshot().active);
      const endPl = service.snapshot().playlists.find((p) => p.id === 'PL_LIVE');
      assert.equal(endPl.synced, 2);
      assert.equal(endPl.total, 2);
    } finally {
      releaseSecondUpload?.();
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('propagates uploaderLabel and uploaderType into progress snapshot during upload', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-uploader-'));
    const { openStore } = require('../store');
    const { createYoutubeService } = require('../service');
    const store = openStore(tmpDir);
    let releaseUpload;
    const uploadGate = new Promise((resolve) => {
      releaseUpload = resolve;
    });
    let enteredUpload = false;

    const service = createYoutubeService({
      store,
      engine: {
        inspect: async () => ({ title: 'V1', videos: [{ id: 'v1', title: 'V1' }] }),
        prepare: async () => ({ localPath: '/tmp/v1.mp4', size: 100 }),
        release: () => {},
        sweep: () => {},
      },
      adapter: {
        check: async () => {},
        has: async () => false,
        upload: async ({ onProgress }) => {
          enteredUpload = true;
          onProgress?.({
            videoId: 'v1',
            stage: 'upload',
            fraction: 0.4,
            speedBps: 5000,
            uploaderLabel: '@my_pool_bot',
            uploaderType: 'bot',
          });
          await uploadGate;
          return { outcome: 'saved', destPath: '/YouTube/Single Videos/v1.mp4' };
        },
      },
      sessionId: 'sess-up',
      probeTools: async () => ({ ok: true }),
    });

    try {
      await service.init();
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'video', id: 'v1' },
        config: { chatId: '-1001', folder: '/YouTube/Single Videos/', quality: 720, encrypt: false },
      });

      const waitUntil = async (fn) => {
        const deadline = Date.now() + 2000;
        while (!fn()) {
          if (Date.now() > deadline) throw new Error('waitUntil timeout');
          await new Promise((r) => setTimeout(r, 10));
        }
      };

      await waitUntil(() => enteredUpload);
      const midProgress = service.snapshot().progress;
      assert.equal(midProgress.uploaderLabel, '@my_pool_bot');
      assert.equal(midProgress.uploaderType, 'bot');

      releaseUpload();
      await waitUntil(() => !service.snapshot().active);
      assert.equal(service.snapshot().progress, null);
    } finally {
      releaseUpload?.();
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('auto-clears failed video entry from recent errors when re-enqueued or retried', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-clear-err-'));
    const { openStore } = require('../store');
    const { createYoutubeService } = require('../service');
    const store = openStore(tmpDir);
    let failFirst = true;

    const savedIds = new Set();
    const service = createYoutubeService({
      store,
      engine: {
        inspect: async () => ({
          title: 'Err PL',
          videos: [
            { id: 'v1', title: 'Video 1' },
            { id: 'v2', title: 'Video 2' },
          ],
        }),
        prepare: async (video) => ({ localPath: `/tmp/${video.id}.mp4`, size: 10 }),
        release: () => {},
        sweep: () => {},
      },
      adapter: {
        check: async () => {},
        has: async (_cfg, vid) => savedIds.has(vid),
        existingIds: async () => new Set(savedIds),
        upload: async ({ video }) => {
          if (failFirst && video.id === 'v1') {
            const err = new Error('temp fail');
            err.code = 'UPLOAD_FAILED';
            throw err;
          }
          savedIds.add(video.id);
          return { outcome: 'saved', destPath: `/YouTube/Err PL/${video.id}.mp4` };
        },
      },
      sessionId: 'sess-clear',
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn) => {
      const deadline = Date.now() + 2000;
      while (!fn()) {
        if (Date.now() > deadline) throw new Error('waitUntil timeout');
        await new Promise((r) => setTimeout(r, 10));
      }
    };

    try {
      await service.init();
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL_ERR' },
        config: { chatId: '-1001', folder: '/YouTube/Err PL/', quality: 720, encrypt: false },
      });
      await waitUntil(() => !service.snapshot().active);
      assert.equal(
        service.snapshot().recent.some((j) => j.items.some((it) => it.videoId === 'v1' && it.outcome === 'failed')),
        true,
      );

      // Re-enqueue v1 as a single video into the same folder -> error cleared immediately
      failFirst = false;
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'video', id: 'v1' },
        title: 'Video 1',
        config: { chatId: '-1001', folder: '/YouTube/Err PL/', quality: 720, encrypt: false },
      });
      await waitUntil(() => !service.snapshot().active);

      assert.equal(
        service.snapshot().recent.some((j) => j.items.some((it) => it.videoId === 'v1' && it.outcome === 'failed')),
        false,
      );
      assert.equal(
        service.snapshot().recent.some((j) => j.items.some((it) => it.videoId === 'v1' && it.outcome === 'saved')),
        true,
      );
      await waitUntil(() => service.snapshot().playlists.find((p) => p.id === 'PL_ERR')?.status === 'completed');
      const donePl = service.snapshot().playlists.find((p) => p.id === 'PL_ERR');
      assert.equal(donePl.synced, 2);
      assert.equal(donePl.total, 2);
      assert.equal(donePl.status, 'completed');
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
