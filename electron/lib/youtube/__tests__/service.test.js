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

  test('runs playlist downloads and uploads concurrently up to configured limits and releases per video', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-conc-pl-'));
    const store = openStore(tmpDir);
    let inFlightDl = 0;
    let maxInFlightDl = 0;
    let inFlightUp = 0;
    let maxInFlightUp = 0;
    let maxProgressEntries = 0;
    const releasedVideos = [];
    const releasedJobs = [];
    const dlGates = new Map();
    const upGates = new Map();
    const vids = ['v1', 'v2', 'v3', 'v4'];
    for (const id of vids) {
      dlGates.set(id, deferred());
      upGates.set(id, deferred());
    }

    const engine = {
      async inspect() {
        return {
          title: 'Concurrent PL',
          videos: vids.map((id) => ({ id, title: `Video ${id}`, availability: 'public' })),
        };
      },
      async prepare(video, _config, _jobId, _signal, onProgress) {
        inFlightDl += 1;
        maxInFlightDl = Math.max(maxInFlightDl, inFlightDl);
        onProgress?.({ videoId: video.id, stage: 'download', bytes: 10, totalBytes: 100, speedBps: 50 });
        try {
          await dlGates.get(video.id).promise;
          return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 100 };
        } finally {
          inFlightDl -= 1;
        }
      },
      releaseVideo(jobId, videoId, quality) {
        releasedVideos.push({ jobId, videoId, quality });
      },
      release(jobId) {
        releasedJobs.push(jobId);
      },
      sweep() {},
    };

    const adapter = {
      async check() {},
      async has() { return false; },
      async upload({ config, video, onProgress }) {
        inFlightUp += 1;
        maxInFlightUp = Math.max(maxInFlightUp, inFlightUp);
        onProgress?.({ videoId: video.id, stage: 'upload', fraction: 0.5, speedBps: 100, uploaderLabel: 'Bot #1', uploaderType: 'bot' });
        try {
          await upGates.get(video.id).promise;
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        } finally {
          inFlightUp -= 1;
        }
      },
      async hasActiveTransfer() { return false; },
    };

    const service = createYoutubeService({
      store,
      engine,
      adapter,
      sessionId: 'sess-conc',
      getDesiredConcurrency: () => ({ maxConcurrency: 3, downloadConcurrency: 2 }),
      emit: (snap) => {
        const count = Object.keys(snap.progressByVideoId || {}).length;
        maxProgressEntries = Math.max(maxProgressEntries, count);
      },
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn, ms = 2000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out; inFlightDl=${inFlightDl}, inFlightUp=${inFlightUp}`);
    };

    try {
      await service.init();
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL_CONC' },
        config: { chatId: '-1001', folder: '/YouTube/Conc/', quality: 720, encrypt: false },
      });

      await waitUntil(() => inFlightDl === 2);
      assert.equal(maxInFlightDl, 2);

      // Finish v1 & v2 downloads so they enter upload while v3 & v4 start downloading
      dlGates.get('v1').resolve();
      dlGates.get('v2').resolve();
      await waitUntil(() => inFlightUp === 2 && inFlightDl === 1);
      dlGates.get('v3').resolve();
      dlGates.get('v4').resolve();
      await waitUntil(() => inFlightUp === 3);
      assert.equal(maxInFlightUp, 3);
      assert.ok(maxProgressEntries >= 3, `expected >= 3 concurrent progress entries, got ${maxProgressEntries}`);

      // Complete v1 upload: releaseVideo called, shared job dir NOT released yet
      upGates.get('v1').resolve();
      await waitUntil(() => releasedVideos.some((r) => r.videoId === 'v1'));
      assert.equal(releasedJobs.length, 0);

      upGates.get('v2').resolve();
      upGates.get('v3').resolve();
      upGates.get('v4').resolve();
      await waitUntil(() => service.snapshot().recent.some((j) => j.status === 'completed'));
      assert.equal(releasedVideos.length, 4);
      assert.equal(releasedJobs.length, 1);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('runs multiple queued single-video jobs concurrently and cancelling one leaves others running', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-conc-jobs-'));
    const store = openStore(tmpDir);
    const gates = { j1: deferred(), j2: deferred(), j3: deferred() };
    const started = [];

    const engine = {
      async inspect(source) {
        return { title: source.id, videos: [{ id: source.id, title: source.id, availability: 'public' }] };
      },
      async prepare(video, _config, _jobId, signal) {
        started.push(video.id);
        await new Promise((resolve, reject) => {
          const onAbort = () => {
            const err = new Error('Cancelled');
            err.code = 'CANCELLED';
            reject(err);
          };
          if (signal?.aborted) return onAbort();
          signal?.addEventListener('abort', onAbort, { once: true });
          gates[video.id].promise.then(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
          });
        });
        return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 50 };
      },
      releaseVideo() {},
      release() {},
      sweep() {},
    };
    const adapter = {
      async check() {},
      async has() { return false; },
      async upload({ config, video }) {
        return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
      },
      async hasActiveTransfer() { return false; },
    };
    const service = createYoutubeService({
      store,
      engine,
      adapter,
      sessionId: 'sess-multi',
      getDesiredConcurrency: () => ({ maxConcurrency: 3, downloadConcurrency: 3 }),
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn, ms = 2000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out; activeJobs=${JSON.stringify(service.snapshot().activeJobs)}`);
    };

    try {
      await service.init();
      for (const id of ['j1', 'j2', 'j3']) {
        await service.dispatch({
          type: 'enqueue',
          source: { kind: 'video', id },
          config: { chatId: '-1001', folder: '/YouTube/Multi/', quality: 720, encrypt: false },
        });
      }
      await waitUntil(() => (service.snapshot().activeJobs || []).length === 3);
      const job1 = service.snapshot().activeJobs.find((j) => j.source.id === 'j1');
      await service.dispatch({ type: 'cancel', jobId: job1.id });
      await waitUntil(() => service.snapshot().recent.some((j) => j.id === job1.id && j.status === 'cancelled'));

      gates.j2.resolve();
      gates.j3.resolve();
      await waitUntil(() => service.snapshot().recent.filter((j) => j.status === 'completed').length === 2);
      assert.equal(service.snapshot().activeJobs.length, 0);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('pause aborts all concurrent workers cleanly and resume finishes remaining items', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-conc-pause-'));
    const store = openStore(tmpDir);
    let pauseFirstBatch = true;
    let activeCount = 0;

    const engine = {
      async inspect() {
        return {
          title: 'Pause PL',
          videos: [
            { id: 'p1', title: 'P1', availability: 'public' },
            { id: 'p2', title: 'P2', availability: 'public' },
          ],
        };
      },
      async prepare(video, _config, _jobId, signal) {
        if (pauseFirstBatch) {
          activeCount += 1;
          await new Promise((_resolve, reject) => {
            const onAbort = () => {
              const err = new Error('Cancelled');
              err.code = 'CANCELLED';
              reject(err);
            };
            if (signal?.aborted) return onAbort();
            signal?.addEventListener('abort', onAbort, { once: true });
          });
        }
        return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 50 };
      },
      releaseVideo() {},
      release() {},
      sweep() {},
    };
    const adapter = {
      async check() {},
      async has() { return false; },
      async upload({ config, video }) {
        return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
      },
      async hasActiveTransfer() { return false; },
    };
    const service = createYoutubeService({
      store,
      engine,
      adapter,
      sessionId: 'sess-pause-conc',
      getDesiredConcurrency: () => ({ maxConcurrency: 2, downloadConcurrency: 2 }),
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn, ms = 2000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out; snap=${JSON.stringify(service.snapshot())}`);
    };

    try {
      await service.init();
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL_PAUSE' },
        config: { chatId: '-1001', folder: '/YouTube/Pause/', quality: 720, encrypt: false },
      });
      await waitUntil(() => activeCount === 2);
      await service.dispatch({ type: 'pause' });
      await waitUntil(() => service.snapshot().queued[0]?.status === 'paused' && (service.snapshot().activeJobs || []).length === 0);

      pauseFirstBatch = false;
      await service.dispatch({ type: 'resume' });
      await waitUntil(() => service.snapshot().recent[0]?.status === 'completed');
      assert.equal(service.snapshot().recent[0].items.every((it) => it.outcome === 'saved'), true);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('re-probes tools on inspect/resume after initial TOOLS_TIMEOUT and recovers', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-reprobe-'));
    const store = openStore(tmpDir);
    let probeCalls = 0;
    const service = createYoutubeService({
      store,
      engine: {
        async inspect(source) {
          return { title: 'Recovered', videos: [{ id: source.id, title: 'Recovered', availability: 'public' }] };
        },
        async prepare(video) {
          return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 10 };
        },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {},
        async has() { return false; },
        async upload({ config, video }) {
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-reprobe',
      probeTools: async () => {
        probeCalls += 1;
        if (probeCalls === 1) return { ok: false, errorCode: 'TOOLS_TIMEOUT' };
        return { ok: true, versions: { downloader: '2026.12.12', ffmpeg: '6.0' } };
      },
    });

    try {
      await service.init();
      assert.equal(service.snapshot().toolsStatus.ok, false);
      assert.equal(service.snapshot().toolsStatus.errorCode, 'TOOLS_TIMEOUT');

      const res = await service.dispatch({
        type: 'inspect',
        source: { kind: 'video', id: 'vid12345678' },
      });
      assert.equal(res?.info?.title, 'Recovered');
      assert.equal(probeCalls, 2);
      assert.equal(service.snapshot().toolsStatus.ok, true);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('does not mark videos waiting for downloadSlots as downloading in progressByVideoId', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-dl-wait-'));
    const store = openStore(tmpDir);
    const vids = ['w1', 'w2', 'w3', 'w4'];
    const dlGates = new Map(vids.map((id) => [id, deferred()]));
    let inFlightDl = 0;

    const service = createYoutubeService({
      store,
      engine: {
        async inspect() {
          return {
            title: 'Waiting PL',
            videos: vids.map((id) => ({ id, title: id, availability: 'public' })),
          };
        },
        async prepare(video, _config, _jobId, signal) {
          inFlightDl += 1;
          try {
            await new Promise((resolve, reject) => {
              const onAbort = () => {
                const err = new Error('Cancelled');
                err.code = 'CANCELLED';
                reject(err);
              };
              if (signal?.aborted) return onAbort();
              signal?.addEventListener('abort', onAbort, { once: true });
              dlGates.get(video.id).promise.then(() => {
                signal?.removeEventListener('abort', onAbort);
                resolve();
              });
            });
            return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 50 };
          } finally {
            inFlightDl -= 1;
          }
        },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {},
        async has() { return false; },
        async upload({ config, video }) {
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-dl-wait',
      getDesiredConcurrency: () => ({ maxConcurrency: 4, downloadConcurrency: 2 }),
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn, ms = 2000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out; snap=${JSON.stringify(service.snapshot())}`);
    };

    try {
      await service.init();
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL_WAIT' },
        config: { chatId: '-1001', folder: '/YouTube/Wait/', quality: 720, encrypt: false },
      });

      await waitUntil(() => inFlightDl === 2);
      // Allow waiting workers to reach downloadSlots.acquire()
      await new Promise((r) => setTimeout(r, 25));

      const snap = service.snapshot();
      const activeIds = Object.keys(snap.progressByVideoId || {});
      assert.deepEqual(activeIds.sort(), ['w1', 'w2']);
      const job = snap.activeJobs[0];
      assert.equal(job.items.find((it) => it.videoId === 'w3').stage, 'scan');
      assert.equal(job.items.find((it) => it.videoId === 'w4').stage, 'scan');

      for (const id of vids) dlGates.get(id).resolve();
      await waitUntil(() => service.snapshot().recent[0]?.status === 'completed');
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('enqueueBatch enqueues multiple playlists/videos, reuses saved playlist config, skips duplicates, and isolates failures', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-batch-'));
    const store = openStore(tmpDir);
    const savedConfig = { chatId: '-2002', folder: '/Custom/Saved/', quality: 480, encrypt: true };
    store.savePlaylist({
      id: 'PL_SAVED',
      title: 'Saved Playlist',
      config: savedConfig,
      total: 1,
      knownVideoIds: ['s1'],
      status: 'never_synced',
    }, 0);

    const service = createYoutubeService({
      store,
      engine: {
        async inspect(source) {
          if (source.id === 'PL_PRIVATE') {
            const err = new Error('Private playlist');
            err.code = 'VIDEO_PRIVATE';
            throw err;
          }
          if (source.kind === 'playlist') {
            return {
              title: `Name ${source.id}`,
              videos: [{ id: `${source.id}_v1`, title: `V1 ${source.id}`, availability: 'public' }],
            };
          }
          return {
            title: `Video ${source.id}`,
            videos: [{ id: source.id, title: `Video ${source.id}`, availability: 'public' }],
          };
        },
        async prepare(video) {
          return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 10 };
        },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {},
        async has() { return false; },
        async upload({ config, video }) {
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-batch',
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn, ms = 2000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out; snap=${JSON.stringify(service.snapshot())}`);
    };

    try {
      await service.init();
      await service.dispatch({ type: 'pause' });

      const batchRes = await service.dispatch({
        type: 'enqueueBatch',
        sources: [
          { kind: 'playlist', id: 'PL_NEW' },
          { kind: 'playlist', id: 'PL_NEW' }, // intra-batch duplicate
          { kind: 'playlist', id: 'PL_SAVED' },
          { kind: 'playlist', id: 'PL_PRIVATE' },
          { kind: 'video', id: 'VID_1' },
        ],
        config: { chatId: '-1001', folder: '', quality: 720, encrypt: false },
      });

      assert.equal(batchRes.added, 3);
      assert.equal(batchRes.skipped, 0);
      assert.equal(batchRes.jobIds.length, 3);
      assert.equal(batchRes.failed.length, 1);
      assert.deepEqual(batchRes.failed[0], {
        source: { kind: 'playlist', id: 'PL_PRIVATE' },
        errorCode: 'VIDEO_PRIVATE',
      });

      const snap = service.snapshot();
      const plNewJob = snap.queued.find((j) => j.source.id === 'PL_NEW');
      assert.equal(plNewJob.config.chatId, '-1001');
      assert.equal(plNewJob.config.folder, '/YouTube/Name PL_NEW/');
      assert.equal(plNewJob.config.quality, 720);
      assert.equal(plNewJob.title, 'Name PL_NEW');

      const plSavedJob = snap.queued.find((j) => j.source.id === 'PL_SAVED');
      assert.equal(plSavedJob.config.chatId, '-2002');
      assert.equal(plSavedJob.config.folder, '/Custom/Saved/');
      assert.equal(plSavedJob.config.quality, 480);
      assert.equal(plSavedJob.config.encrypt, true);

      const vidJob = snap.queued.find((j) => j.source.id === 'VID_1');
      assert.equal(vidJob.config.chatId, '-1001');
      assert.equal(vidJob.config.folder, '/YouTube/Single Videos/');

      // Re-submitting already queued sources skips cleanly without throwing.
      const dupRes = await service.dispatch({
        type: 'enqueueBatch',
        sources: [
          { kind: 'playlist', id: 'PL_NEW' },
          { kind: 'playlist', id: 'PL_SAVED' },
          { kind: 'video', id: 'VID_1' },
        ],
        config: { chatId: '-1001', folder: '', quality: 720, encrypt: false },
      });
      assert.equal(dupRes.added, 0);
      assert.equal(dupRes.skipped, 3);
      assert.equal(dupRes.failed.length, 0);

      await service.dispatch({ type: 'resume' });
      await waitUntil(() => service.snapshot().recent.length === 3);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('enqueueBatch throws upfront when tools are missing or target vault fails check', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-batch-err-'));
    const store = openStore(tmpDir);
    let toolsOk = false;
    let vaultErr = null;
    const service = createYoutubeService({
      store,
      engine: {
        async inspect() { return { title: 'T', videos: [] }; },
        async prepare() { return { localPath: '', size: 0 }; },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {
          if (vaultErr) {
            const err = new Error(vaultErr);
            err.code = vaultErr;
            throw err;
          }
        },
        async has() { return false; },
        async upload() { return { outcome: 'saved', destPath: '' }; },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-batch-err',
      probeTools: async () => (toolsOk ? { ok: true } : { ok: false, errorCode: 'TOOLS_MISSING' }),
    });

    try {
      await service.init();
      await assert.rejects(
        () => service.dispatch({
          type: 'enqueueBatch',
          sources: [{ kind: 'playlist', id: 'PL_1' }],
          config: { chatId: '-1001', folder: '', quality: 720, encrypt: false },
        }),
        (err) => err?.code === 'TOOLS_MISSING',
      );

      toolsOk = true;
      vaultErr = 'VAULT_READ_ONLY';
      await assert.rejects(
        () => service.dispatch({
          type: 'enqueueBatch',
          sources: [{ kind: 'playlist', id: 'PL_1' }],
          config: { chatId: '-1001', folder: '', quality: 720, encrypt: false },
        }),
        (err) => err?.code === 'VAULT_READ_ONLY',
      );
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('channel_playlists inspect annotates status and enqueueBatch expands while skipping queued/completed playlists', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-ch-'));
    const store = openStore(tmpDir);

    store.savePlaylist({
      id: 'PL_DONE',
      title: 'Already Done',
      config: { chatId: '-1001', folder: '/YouTube/Already Done/', quality: 720, encrypt: false },
      total: 2,
      knownVideoIds: ['d1', 'd2'],
      status: 'completed',
    }, 0);
    store.savePlaylist({
      id: 'PL_PARTIAL',
      title: 'Partial PL',
      config: { chatId: '-1001', folder: '/YouTube/Partial PL/', quality: 720, encrypt: false },
      total: 2,
      knownVideoIds: ['p1', 'p2'],
      status: 'partial',
    }, 0);
    store.enqueue({
      id: 'job-queued-1',
      source: { kind: 'playlist', id: 'PL_QUEUED' },
      title: 'Queued PL',
      config: { chatId: '-1001', folder: '/YouTube/Queued PL/', quality: 720, encrypt: false },
      status: 'queued',
      total: 1,
      items: [],
      failedIds: [],
      retryAllowed: true,
      errorCode: null,
      createdAt: new Date().toISOString(),
      endedAt: null,
    });

    const service = createYoutubeService({
      store,
      engine: {
        async inspect(source) {
          if (source.kind === 'channel_playlists') {
            return {
              kind: 'channel_playlists',
              id: source.id,
              title: 'Demo Channel',
              thumbnailUrl: null,
              playlists: [
                { id: 'PL_DONE', title: 'Already Done', thumbnailUrl: null, videoCount: 2 },
                { id: 'PL_QUEUED', title: 'Queued PL', thumbnailUrl: null, videoCount: 1 },
                { id: 'PL_PARTIAL', title: 'Partial PL', thumbnailUrl: null, videoCount: 2 },
                { id: 'PL_NEW', title: 'Brand New', thumbnailUrl: null, videoCount: 3 },
              ],
            };
          }
          return {
            title: `Title ${source.id}`,
            videos: [{ id: `${source.id}_v1`, title: `V1 ${source.id}`, availability: 'public' }],
          };
        },
        async prepare(video) {
          return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 10 };
        },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {},
        async has() { return false; },
        async existingIds() { return new Set(); },
        async upload({ config, video }) {
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-ch',
      probeTools: async () => ({ ok: true }),
    });

    try {
      await service.init();
      const inspected = await service.dispatch({
        type: 'inspect',
        source: { kind: 'channel_playlists', id: '@Truyenhinhhomnay' },
      });
      const byId = Object.fromEntries(inspected.info.playlists.map((p) => [p.id, p]));
      assert.equal(byId.PL_DONE.alreadyCompleted, true);
      assert.equal(byId.PL_DONE.alreadyQueued, false);
      assert.equal(byId.PL_QUEUED.alreadyQueued, true);
      assert.equal(byId.PL_PARTIAL.savedStatus, 'partial');
      assert.equal(byId.PL_PARTIAL.alreadyCompleted, false);
      assert.equal(byId.PL_NEW.savedStatus, null);
      assert.equal(byId.PL_NEW.alreadyQueued, false);

      const batchRes = await service.dispatch({
        type: 'enqueueBatch',
        sources: [
          { kind: 'channel_playlists', id: '@Truyenhinhhomnay' },
          { kind: 'playlist', id: 'PL_NEW' }, // deduplicated against expanded channel
        ],
        config: { chatId: '-1001', folder: '', quality: 720, encrypt: false },
      });
      assert.equal(batchRes.added, 2); // PL_PARTIAL + PL_NEW
      assert.equal(batchRes.skipped, 2); // PL_DONE + PL_QUEUED
      assert.equal(batchRes.failed.length, 0);

      const snap = service.snapshot();
      const queuedIds = snap.queued.map((j) => j.source.id);
      assert.ok(queuedIds.includes('PL_PARTIAL'));
      assert.ok(queuedIds.includes('PL_NEW'));
      assert.equal(queuedIds.includes('PL_DONE'), false);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('runSingleJob passes acrossVault option to adapter.has based on prefs.dedupeAcrossPlaylists', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-dedupe-'));
    const store = openStore(tmpDir);
    const hasCalls = [];

    const service = createYoutubeService({
      store,
      engine: {
        async inspect(source) {
          return {
            title: `Video ${source.id}`,
            videos: [{ id: source.id, title: `Video ${source.id}`, availability: 'public' }],
          };
        },
        async prepare(video) {
          return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 10 };
        },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {},
        async has(_cfg, videoId, opts) {
          hasCalls.push({ videoId, acrossVault: opts?.acrossVault });
          return Boolean(opts?.acrossVault && videoId === 'SHARED_VID');
        },
        async upload({ config, video }) {
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-dedupe',
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn, ms = 2000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out; snap=${JSON.stringify(service.snapshot())}`);
    };

    try {
      await service.init();
      // Default dedupeAcrossPlaylists = true -> skips SHARED_VID
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'video', id: 'SHARED_VID' },
        config: { chatId: '-1001', folder: '/YouTube/P2/', quality: 720, encrypt: false },
      });
      await waitUntil(() => service.snapshot().recent.length === 1);
      assert.equal(service.snapshot().recent[0].items[0].outcome, 'skipped');
      assert.equal(hasCalls[0].acrossVault, true);

      // Turn dedupeAcrossPlaylists = false -> uploads SHARED_VID even though it exists in another folder
      await service.dispatch({
        type: 'savePrefs',
        prefs: {
          chatId: '-1001',
          quality: 720,
          encrypt: false,
          customVideoFolder: null,
          customPlaylistFolder: null,
          tempDir: null,
          dedupeAcrossPlaylists: false,
        },
      });
      hasCalls.length = 0;
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'video', id: 'SHARED_VID' },
        config: { chatId: '-1001', folder: '/YouTube/P2/', quality: 720, encrypt: false },
      });
      await waitUntil(() => service.snapshot().recent.length === 2);
      assert.equal(service.snapshot().recent[0].items[0].outcome, 'saved');
      assert.equal(hasCalls[0].acrossVault, false);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('enqueueBatch emits live batchProgress snapshots and clears on completion', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-batch-prog-'));
    const store = openStore(tmpDir);
    const seenProgress = [];

    const service = createYoutubeService({
      store,
      emit: (snap) => {
        if (snap.batchProgress) seenProgress.push({ ...snap.batchProgress });
      },
      engine: {
        async inspect(source) {
          if (source.id === 'PL_FAIL') {
            const err = new Error('Private');
            err.code = 'VIDEO_PRIVATE';
            throw err;
          }
          await new Promise((r) => setTimeout(r, 10));
          return {
            title: `Title ${source.id}`,
            videos: [{ id: `${source.id}_v1`, title: 'V1', availability: 'public' }],
          };
        },
        async prepare(video) {
          return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 10 };
        },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {},
        async has() { return false; },
        async existingIds() { return new Set(); },
        async upload({ config, video }) {
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-batch-prog',
      probeTools: async () => ({ ok: true }),
    });

    try {
      await service.init();
      await service.dispatch({ type: 'pause' });
      const res = await service.dispatch({
        type: 'enqueueBatch',
        sources: [
          { kind: 'playlist', id: 'PL_1' },
          { kind: 'playlist', id: 'PL_2' },
          { kind: 'playlist', id: 'PL_FAIL' },
        ],
        config: { chatId: '-1001', folder: '', quality: 720, encrypt: false },
      });
      assert.equal(res.added, 2);
      assert.equal(res.failed.length, 1);
      assert.ok(seenProgress.length >= 2);
      assert.equal(seenProgress[0].total, 3);
      assert.equal(seenProgress[0].expanding, false);
      const last = seenProgress[seenProgress.length - 1];
      assert.equal(last.processed, 3);
      assert.equal(last.total, 3);
      assert.equal(last.added, 2);
      assert.equal(last.failed, 1);
      assert.equal(service.snapshot().batchProgress, null);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('ensurePump does not start extra playlists while active playlist already fills maxConcurrency', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-pump-cap-'));
    const store = openStore(tmpDir);
    const prepareGates = new Map();
    const startedPlaylists = new Set();

    const service = createYoutubeService({
      store,
      engine: {
        async inspect(source) {
          startedPlaylists.add(source.id);
          return {
            title: `PL ${source.id}`,
            videos: Array.from({ length: 5 }, (_, i) => ({
              id: `${source.id}_v${i + 1}`,
              title: `${source.id} V${i + 1}`,
              availability: 'public',
            })),
          };
        },
        async prepare(video, _cfg, _jobId, signal) {
          const gate = deferred();
          prepareGates.set(video.id, gate);
          await new Promise((resolve, reject) => {
            const onAbort = () => {
              const err = new Error('Cancelled');
              err.code = 'CANCELLED';
              reject(err);
            };
            if (signal?.aborted) return onAbort();
            signal?.addEventListener('abort', onAbort, { once: true });
            gate.promise.then(() => {
              signal?.removeEventListener('abort', onAbort);
              resolve();
            });
          });
          return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 10 };
        },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {},
        async has() { return false; },
        async existingIds() { return new Set(); },
        async upload({ config, video }) {
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-pump-cap',
      getDesiredConcurrency: () => ({ maxConcurrency: 4, downloadConcurrency: 4 }),
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn, ms = 2000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out; snap=${JSON.stringify(service.snapshot())}`);
    };

    try {
      await service.init();
      await service.dispatch({ type: 'pause' });
      for (const pid of ['PL_A', 'PL_B', 'PL_C']) {
        await service.dispatch({
          type: 'enqueue',
          source: { kind: 'playlist', id: pid },
          title: pid,
          config: { chatId: '-1001', folder: `/YouTube/${pid}/`, quality: 720, encrypt: false },
        });
      }

      // Reset after enqueue-time inspectWithCache calls so we measure only runSingleJob scans.
      startedPlaylists.clear();
      await service.dispatch({ type: 'resume' });
      await waitUntil(() => prepareGates.size === 4);
      await new Promise((r) => setTimeout(r, 30));

      const snap = service.snapshot();
      assert.equal(snap.activeJobs.length, 1);
      assert.equal(snap.activeJobs[0].source.id, 'PL_A');
      assert.equal(snap.queued.length, 2);
      assert.deepEqual([...startedPlaylists], ['PL_A']);

      // Release all gates to let jobs finish cleanly.
      const timer = setInterval(() => {
        for (const [id, gate] of prepareGates.entries()) {
          gate.resolve();
          prepareGates.delete(id);
        }
      }, 10);
      try {
        await waitUntil(() => service.snapshot().recent.length === 3, 4000);
      } finally {
        clearInterval(timer);
      }
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('throttles burst download progress emissions while flushing latest bytes and stage transitions', async () => {
    const { createYoutubeService } = require('../service');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-svc-throttle-'));
    const store = openStore(tmpDir);
    const dlEmits = [];
    const prepareDone = deferred();

    const service = createYoutubeService({
      store,
      progressThrottleMs: 80,
      emit: (snap) => {
        if (snap.progress?.stage === 'download' && snap.progress?.bytes > 0) {
          dlEmits.push(snap.progress.bytes);
        }
      },
      engine: {
        async inspect(source) {
          return {
            title: `Video ${source.id}`,
            videos: [{ id: source.id, title: `Video ${source.id}`, availability: 'public' }],
          };
        },
        async prepare(video, _cfg, _jobId, _signal, onProgress) {
          for (let i = 1; i <= 50; i += 1) {
            onProgress({ stage: 'download', bytes: i * 100, totalBytes: 5000, speedBps: 1000, etaSec: 5 });
          }
          await prepareDone.promise;
          return { localPath: path.join(tmpDir, `${video.id}.mp4`), size: 5000 };
        },
        releaseVideo() {},
        release() {},
        sweep() {},
      },
      adapter: {
        async check() {},
        async has() { return false; },
        async existingIds() { return new Set(); },
        async upload({ config, video }) {
          return { outcome: 'saved', destPath: `${config.folder}${video.id}.mp4` };
        },
        async hasActiveTransfer() { return false; },
      },
      sessionId: 'sess-throttle',
      probeTools: async () => ({ ok: true }),
    });

    const waitUntil = async (fn, ms = 2000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out; dlEmits=${JSON.stringify(dlEmits)}`);
    };

    try {
      await service.init();
      await service.dispatch({
        type: 'enqueue',
        source: { kind: 'video', id: 'THROT_1' },
        config: { chatId: '-1001', folder: '/YouTube/Single Videos/', quality: 720, encrypt: false },
      });

      // Wait for trailing throttle flush while prepare is still paused.
      await waitUntil(() => dlEmits.includes(5000));
      assert.ok(dlEmits.length <= 3, `expected throttled emissions (<= 3), got ${dlEmits.length}`);
      assert.equal(dlEmits[dlEmits.length - 1], 5000);

      prepareDone.resolve();
      await waitUntil(() => service.snapshot().recent.length === 1);
    } finally {
      await service.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
