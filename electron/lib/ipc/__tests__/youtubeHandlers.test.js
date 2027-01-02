const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

function fixture() {
  const handlers = new Map();
  const messages = [];
  let sessionId = 'sess-A';
  let executions = 0;

  const ipcMain = {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };

  const service = {
    snapshot() {
      return {
        sessionId,
        revision: 1,
        paused: false,
        toolsStatus: { ok: true },
        prefs: { chatId: '-1001', quality: 1080, encrypt: false, customVideoFolder: null, customPlaylistFolder: null },
        playlists: [],
        active: null,
        queued: [],
        recent: [],
        progress: null,
      };
    },
    async dispatch(cmd) {
      executions += 1;
      return { jobId: `job-${cmd.type}` };
    },
  };

  const { registerYoutubeHandlers, createSessionEmitter } = require('../youtubeHandlers');
  const broadcast = (channel, payload) => {
    messages.push({ channel, payload });
  };

  const dispose = registerYoutubeHandlers({
    ipcMain,
    getService: () => service,
    getSessionId: () => sessionId,
    broadcast,
  });

  const captureEmitter = () => createSessionEmitter({
    sessionId,
    getSessionId: () => sessionId,
    broadcast,
  });

  return {
    messages,
    get executions() { return executions; },
    captureEmitter,
    async switchAccount() {
      sessionId = 'sess-B';
    },
    async getSnapshot() {
      return handlers.get('youtube:snapshot')({});
    },
    async send(cmd, overrideSessionId) {
      return handlers.get('youtube:command')({}, {
        ...cmd,
        sessionId: overrideSessionId === undefined ? sessionId : overrideSessionId,
      });
    },
    dispose,
  };
}

describe('youtube/ipcHandlers', () => {
  test('session boundary', async () => {
    const h = fixture();
    const old = h.captureEmitter();
    await h.switchAccount();
    old({ revision: 99 });
    assert.equal(h.messages.length, 0);
    assert.equal((await h.send({ type: 'enqueue', localPath: '/tmp/x' })).ok, false);
    assert.equal(h.executions, 0);
    h.dispose();
  });

  test('rejects stale sessionId, invalid payloads, and accepts valid allowlisted commands', async () => {
    const h = fixture();
    const staleRes = await h.send({ type: 'pause' }, 'sess-OLD');
    assert.equal(staleRes.ok, false);
    assert.equal(staleRes.errorCode, 'SESSION_CHANGED');

    const badChat = await h.send({
      type: 'enqueue',
      source: { kind: 'video', id: 'AbCd1234567' },
      config: { chatId: 'abc', folder: '/YouTube/', quality: 720, encrypt: false },
    });
    assert.equal(badChat.ok, false);
    assert.equal(badChat.errorCode, 'INVALID_COMMAND');

    const extraField = await h.send({
      type: 'enqueue',
      source: { kind: 'video', id: 'AbCd1234567' },
      config: { chatId: '-1001', folder: '/YouTube/', quality: 720, encrypt: false },
      localPath: '/etc/passwd',
    });
    assert.equal(extraField.ok, false);
    assert.equal(extraField.errorCode, 'INVALID_COMMAND');

    const okRes = await h.send({
      type: 'enqueue',
      source: { kind: 'video', id: 'AbCd1234567' },
      config: { chatId: '-1001', folder: '/YouTube/Single Videos/', quality: 720, encrypt: false },
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.jobId, 'job-enqueue');

    const savePrefsOk = await h.send({
      type: 'savePrefs',
      prefs: {
        chatId: '-1001',
        quality: 720,
        encrypt: false,
        customVideoFolder: null,
        customPlaylistFolder: null,
        tempDir: '/tmp/yt-custom-temp',
      },
    });
    assert.equal(savePrefsOk.ok, true);

    const savePrefsBadKey = await h.send({
      type: 'savePrefs',
      prefs: {
        chatId: '-1001',
        quality: 720,
        encrypt: false,
        customVideoFolder: null,
        customPlaylistFolder: null,
        tempDir: null,
        unknownKey: 1,
      },
    });
    assert.equal(savePrefsBadKey.ok, false);
    assert.equal(savePrefsBadKey.errorCode, 'INVALID_COMMAND');

    assert.equal((await h.send({ type: 'removeJobs', jobIds: ['job-1', 'job-2'] })).ok, true);
    assert.equal((await h.send({ type: 'removeJobs', jobIds: [] })).ok, false);
    assert.equal((await h.send({ type: 'removeJobItems', items: [{ jobId: 'job-1', videoId: 'v1' }, { jobId: 'job-2', videoId: null }] })).ok, true);
    assert.equal((await h.send({ type: 'removeJobItems', items: [] })).ok, false);
    assert.equal((await h.send({ type: 'clearRecent', scope: 'errors' })).ok, true);
    assert.equal((await h.send({ type: 'clearRecent', scope: 'history' })).ok, true);
    assert.equal((await h.send({ type: 'clearRecent', scope: 'queued' })).ok, false);

    const pauseRes = await h.send({ type: 'pause' });
    assert.equal(pauseRes.ok, true);

    const inspectOk = await h.send({ type: 'inspect', source: { kind: 'playlist', id: 'PLILbRaO0I2U8' } });
    assert.equal(inspectOk.ok, true);

    const inspectBad = await h.send({ type: 'inspect', source: { kind: 'playlist', id: 'PLILbRaO0I2U8' }, extra: 1 });
    assert.equal(inspectBad.ok, false);
    assert.equal(inspectBad.errorCode, 'INVALID_COMMAND');

    const selOk = await h.send({
      type: 'enqueue',
      source: { kind: 'playlist', id: 'PLILbRaO0I2U8' },
      config: { chatId: '-1001', folder: '/YouTube/Pl/', quality: 720, encrypt: false },
      selectedIds: ['v1', 'v2'],
    });
    assert.equal(selOk.ok, true);

    const selBad = await h.send({
      type: 'enqueue',
      source: { kind: 'playlist', id: 'PLILbRaO0I2U8' },
      config: { chatId: '-1001', folder: '/YouTube/Pl/', quality: 720, encrypt: false },
      selectedIds: ['bad$id'],
    });
    assert.equal(selBad.ok, false);
    assert.equal(selBad.errorCode, 'INVALID_COMMAND');

    const refreshOk = await h.send({ type: 'refreshPlaylist', playlistId: 'PLILbRaO0I2U8' });
    assert.equal(refreshOk.ok, true);

    const refreshBad = await h.send({ type: 'refreshPlaylist', playlistId: 'bad$id' });
    assert.equal(refreshBad.ok, false);
    assert.equal(refreshBad.errorCode, 'INVALID_COMMAND');

    const inspectWithTarget = await h.send({
      type: 'inspect',
      source: { kind: 'playlist', id: 'PLILbRaO0I2U8' },
      chatId: '-1001',
      folder: '/YouTube/Pl/',
    });
    assert.equal(inspectWithTarget.ok, true);

    const snap = await h.getSnapshot();
    assert.equal(snap.sessionId, 'sess-A');
    h.dispose();
  });
});
