const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openStore } = require('../store');
const { createVaultAdapter } = require('../vaultAdapter');
const { createYoutubeService } = require('../service');
const { registerYoutubeHandlers, createSessionEmitter } = require('../../ipc/youtubeHandlers');

const ID_MAP = {
  A: 'vidAAAAAAA1',
  B: 'vidBBBBBBB2',
  C: 'vidCCCCCCC3',
  D: 'vidDDDDDDD4',
};
const REVERSE_MAP = Object.fromEntries(Object.entries(ID_MAP).map(([k, v]) => [v, k]));

async function createScenario({
  existing = [],
  failOnce = [],
  skipIndexOnUpload = false,
  toolsOk = true,
  tvencSecret = Buffer.alloc(32, 3),
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-integ-'));
  const stagingRoot = path.join(dir, 'staging');
  fs.mkdirSync(stagingRoot, { recursive: true });

  const uploads = [];
  const failedOnceSet = new Set(failOnce.map((k) => ID_MAP[k] || k));
  const vaultEntries = existing.map((k, idx) => ({
    messageId: idx + 1,
    path: `/YouTube/Pl/Mobile Title [${ID_MAP[k] || k}].mp4.tvenc`,
    enc: { origName: `Mobile Title [${ID_MAP[k] || k}].mp4` },
  }));
  let currentPlaylistIds = [];
  const released = [];
  let sessionId = 'sess-integ-1';
  const broadcastEvents = [];

  const vault = {
    chatId: -100555,
    canWrite: true,
    queue: { tasks: [], cancel() {} },
    db: {
      getAll: () => [...vaultEntries],
      getEntriesByPath: (p) => vaultEntries.filter((e) => e.path === p),
    },
    async enqueueUpload(_localPath, destPath) {
      const m = /\[([A-Za-z0-9_-]+)\]/.exec(destPath);
      const vid = m ? m[1] : destPath;
      uploads.push(REVERSE_MAP[vid] || vid);
      if (failedOnceSet.has(vid)) {
        failedOnceSet.delete(vid);
        return {
          skipped: false,
          task: { id: `t-${vid}`, status: 'failed', onProgress: () => () => {} },
          done: Promise.resolve(),
        };
      }
      if (!skipIndexOnUpload) {
        vaultEntries.push({ messageId: vaultEntries.length + 1, path: destPath });
      }
      return {
        skipped: false,
        task: { id: `t-${vid}`, status: 'done', onProgress: () => () => {} },
        done: Promise.resolve(),
      };
    },
    async enqueueEncryptedUpload(_localPath, destPath) {
      const m = /\[([A-Za-z0-9_-]+)\]/.exec(destPath);
      const vid = m ? m[1] : destPath;
      uploads.push(REVERSE_MAP[vid] || vid);
      if (!skipIndexOnUpload) {
        vaultEntries.push({
          messageId: vaultEntries.length + 1,
          path: `${destPath}.tvenc`,
          enc: { origName: path.basename(destPath) },
        });
      }
      return {
        skipped: false,
        task: { id: `te-${vid}`, status: 'done', onProgress: () => () => {} },
        done: Promise.resolve(),
      };
    },
  };

  const engine = {
    async inspect() {
      return {
        title: 'Pl',
        videos: currentPlaylistIds.map((k) => ({
          id: ID_MAP[k] || k,
          title: `Video ${k}`,
          availability: 'public',
        })),
      };
    },
    async prepare(video) {
      const file = path.join(stagingRoot, `${video.id}.mp4`);
      fs.writeFileSync(file, Buffer.alloc(16, 1));
      return { localPath: file, size: 16 };
    },
    release(jobId) {
      released.push(jobId);
    },
    sweep() {},
  };

  const adapter = createVaultAdapter({
    resolveVault: async (chatId) => (String(chatId) === String(vault.chatId) ? vault : null),
    guardUpload: async () => true,
    getTvencKeyService: () => ({
      tryResolveMasterSecretForChat: async () => (tvencSecret ? Buffer.from(tvencSecret) : null),
    }),
  });

  const ipcHandlers = new Map();
  let service = null;

  const ipcDispose = registerYoutubeHandlers({
    ipcMain: {
      handle: (ch, fn) => ipcHandlers.set(ch, fn),
      removeHandler: (ch) => ipcHandlers.delete(ch),
    },
    getService: () => service,
    getSessionId: () => sessionId,
    broadcast: (ch, payload) => broadcastEvents.push({ ch, payload }),
  });

  async function bootService(nextSid) {
    sessionId = nextSid;
    const store = openStore(dir);
    service = createYoutubeService({
      store,
      engine,
      adapter,
      sessionId,
      emit: createSessionEmitter({
        sessionId,
        getSessionId: () => sessionId,
        broadcast: (ch, payload) => broadcastEvents.push({ ch, payload }),
      }),
      probeTools: async () => (toolsOk ? { ok: true } : { ok: false, errorCode: 'TOOLS_MISSING' }),
    });
    await service.init();
  }

  await bootService('sess-integ-1');

  const config = {
    chatId: String(vault.chatId),
    folder: '/YouTube/Pl/',
    quality: 720,
    encrypt: false,
  };

  async function waitForTerminal(jobId) {
    const start = Date.now();
    while (Date.now() - start < 3000) {
      const snap = service.snapshot();
      const found = snap.recent.find((j) => j.id === jobId);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`Timed out waiting for job ${jobId}`);
  }

  let lastJobId = null;

  return {
    dir,
    uploads,
    released,
    vaultEntries,
    broadcastEvents,
    ipcSend: (cmd, sid = sessionId) => ipcHandlers.get('youtube:command')({}, { ...cmd, sessionId: sid }),
    snapshot: () => service.snapshot(),
    async sync(ids, overrideConfig = config) {
      currentPlaylistIds = ids;
      const res = await service.dispatch({
        type: 'enqueue',
        source: { kind: 'playlist', id: 'PL_INTEG' },
        title: 'Pl',
        config: overrideConfig,
      });
      lastJobId = res.jobId;
      return waitForTerminal(res.jobId);
    },
    async retryFailed() {
      const res = await service.dispatch({ type: 'retry', jobId: lastJobId });
      lastJobId = res.jobId;
      return waitForTerminal(res.jobId);
    },
    async restartPaused(seedRunningJob) {
      await service.dispose();
      const s = openStore(dir);
      s.enqueue(seedRunningJob);
      s.close();
      await bootService('sess-integ-2');
    },
    async resume() {
      await service.dispatch({ type: 'resume' });
      const start = Date.now();
      while (Date.now() - start < 3000) {
        const snap = service.snapshot();
        if (!snap.active && snap.queued.length === 0) return snap;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error('Timed out waiting for resume to drain queue');
    },
    async close() {
      ipcDispose();
      await service?.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe('youtube/integration', () => {
  test('mobile → desktop → retry → incremental', async () => {
    const h = await createScenario({ existing: ['A'], failOnce: ['C'] });
    try {
      await h.sync(['A', 'B', 'C']);
      assert.deepEqual(h.uploads, ['B', 'C']);
      await h.retryFailed();
      await h.sync(['A', 'B', 'C', 'D']);
      assert.deepEqual(h.uploads, ['B', 'C', 'C', 'D']);
    } finally {
      await h.close();
    }
  });

  test('unindexed upload is NOT counted as saved (VERIFY_PENDING)', async () => {
    const h = await createScenario({ skipIndexOnUpload: true });
    try {
      const job = await h.sync(['A']);
      assert.equal(job.status, 'failed');
      assert.equal(job.items[0].outcome, 'failed');
      assert.equal(job.items[0].errorCode, 'VERIFY_PENDING');
    } finally {
      await h.close();
    }
  });

  test('restartPaused reconciles uploaded item without duplicate upload', async () => {
    const h = await createScenario({ existing: ['A'] });
    try {
      await h.restartPaused({
        id: 'job-crash',
        source: { kind: 'playlist', id: 'PL_INTEG' },
        title: 'Pl',
        config: { chatId: '-100555', folder: '/YouTube/Pl/', quality: 720, encrypt: false },
        status: 'running',
        total: 2,
        items: [
          { videoId: ID_MAP.A, title: 'Video A', stage: 'upload', outcome: 'pending' },
          { videoId: ID_MAP.B, title: 'Video B', stage: 'scan', outcome: 'pending' },
        ],
        failedIds: [],
        createdAt: '2027-01-02T00:00:00.000Z',
      });
      assert.equal(h.snapshot().paused, true);
      assert.equal(h.snapshot().queued[0].status, 'interrupted');
      await h.resume();
      assert.deepEqual(h.uploads, ['B']);
      // Stale IPC from old session must be rejected
      const stale = await h.ipcSend({ type: 'pause' }, 'sess-integ-1');
      assert.equal(stale.ok, false);
      assert.equal(stale.errorCode, 'SESSION_CHANGED');
    } finally {
      await h.close();
    }
  });

  test('missing tools and locked TVENC block execution cleanly', async () => {
    const noTools = await createScenario({ toolsOk: false });
    try {
      await assert.rejects(() => noTools.sync(['A']), (e) => e.code === 'TOOLS_MISSING');
      assert.equal(noTools.uploads.length, 0);
    } finally {
      await noTools.close();
    }

    const lockedEnc = await createScenario({ tvencSecret: null });
    try {
      await assert.rejects(
        () => lockedEnc.sync(['A'], { chatId: '-100555', folder: '/YouTube/Pl/', quality: 720, encrypt: true }),
        (e) => e.code === 'TVENC_LOCKED',
      );
      assert.equal(lockedEnc.uploads.length, 0);
    } finally {
      await lockedEnc.close();
    }
  });
});
