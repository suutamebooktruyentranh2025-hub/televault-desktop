const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openIndexDb } = require('../../db/indexDb');
const { TransferQueue } = require('../../transfer/transferQueue');
const { VaultService } = require('../vaultService');

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-sv-queue-'));
  const personalDb = openIndexDb(path.join(dir, 'personal.db'));
  const sharedDb = openIndexDb(path.join(dir, 'shared.db'));
  const filePath = path.join(dir, 'sample.txt');
  fs.writeFileSync(filePath, 'hello shared vault');
  return {
    dir,
    personalDb,
    sharedDb,
    filePath,
    cleanup() {
      personalDb.close();
      sharedDb.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeFakeClient(chatId) {
  let nextMsgId = 1000;
  return {
    invoke: async (req) => {
      if (req._ === 'sendMessage') {
        const msgId = nextMsgId++;
        return {
          id: msgId,
          chat_id: chatId,
          date: Math.floor(Date.now() / 1000),
          content: {
            _: 'messageDocument',
            document: { document: { id: 1, remote: { id: `r_${msgId}` } } },
            caption: req.input_message_content?.caption || { text: '' },
          },
        };
      }
      return { _: 'ok' };
    },
    on: () => {},
    off: () => {},
  };
}

describe('multi-vault TransferQueue and VaultService isolation', () => {
  test('addStatusListener supports multiple listeners and unsubscribe', () => {
    const queue = new TransferQueue({ pacingMs: 0 });
    const calls = [];
    const unsubA = queue.addStatusListener((t) => calls.push(`a:${t.id}`));
    queue.addStatusListener((t) => calls.push(`b:${t.id}`));

    queue._notify({ id: 't1' });
    unsubA();
    queue._notify({ id: 't2' });

    assert.deepEqual(calls, ['a:t1', 'b:t1', 'b:t2']);
  });

  test('personal and shared VaultService share one queue without colliding taskId, dedupe, or db cleanup', async () => {
    const env = makeTempEnv();
    try {
      const queue = new TransferQueue({ pacingMs: 0, maxConcurrent: 2 });
      const personalDone = [];
      const sharedDone = [];

      const personalVault = new VaultService({
        client: makeFakeClient(111),
        db: env.personalDb,
        channel: { onChange: () => {}, tdFileIdFromMessage: () => 1 },
        queue,
        chatId: 111,
        isSharedVault: false,
        onUploadDone: (p) => personalDone.push(p),
      });

      const sharedVault = new VaultService({
        client: makeFakeClient(-100222),
        db: env.sharedDb,
        channel: { onChange: () => {}, tdFileIdFromMessage: () => 1 },
        queue,
        chatId: -100222,
        isSharedVault: true,
        onUploadDone: (p) => sharedDone.push(p),
      });

      // Pause queue so both uploads sit queued simultaneously and test dedupe & taskId
      queue.pause();
      const upPersonal = await personalVault.enqueueUpload(env.filePath, '/same/sample.txt');
      const upShared = await sharedVault.enqueueUpload(env.filePath, '/same/sample.txt');

      assert.equal(upPersonal.skipped, false);
      assert.equal(upShared.skipped, false);
      assert.notEqual(upPersonal.task.id, upShared.task.id);
      assert.match(upShared.task.id, /^up:shared:-100222:/);
      assert.equal(upPersonal.task.metadata.targetChatId, 111);
      assert.equal(upPersonal.task.metadata.isSharedVault, false);
      assert.equal(upShared.task.metadata.targetChatId, -100222);
      assert.equal(upShared.task.metadata.isSharedVault, true);

      // Dedupe still blocks duplicate upload within the same vault
      const dupShared = await sharedVault.enqueueUpload(env.filePath, '/same/sample.txt');
      assert.equal(dupShared.skipped, true);
      assert.equal(dupShared.reason, 'already_queued');

      // Completing only the shared task removes persistId from sharedDb only
      const personalPid = upPersonal.task.persistId;
      const sharedPid = upShared.task.persistId;
      assert.ok(env.personalDb.transfersPending().some((r) => r.id === personalPid));
      assert.ok(env.sharedDb.transfersPending().some((r) => r.id === sharedPid));

      upShared.task.status = 'done';
      queue._notify(upShared.task);

      assert.equal(env.sharedDb.transfersPending().some((r) => r.id === sharedPid), false);
      assert.equal(env.personalDb.transfersPending().some((r) => r.id === personalPid), true);
      assert.deepEqual(sharedDone, ['/same/sample.txt']);
      assert.deepEqual(personalDone, []);

      // clearFinishedTransfers on personalVault must not remove sharedDb rows
      const sharedPid2 = env.sharedDb.transferAdd({
        kind: 'upload',
        label: 'other.txt',
        localPath: env.filePath,
        destPath: '/other.txt',
        size: 10,
      });
      queue.tasks.push({
        id: `up:shared:-100222:${sharedPid2}`,
        kind: 'upload',
        status: 'done',
        persistId: sharedPid2,
        metadata: { targetChatId: -100222, isSharedVault: true },
      });
      personalVault.clearFinishedTransfers();
      assert.equal(env.sharedDb.transfersPending().some((r) => r.id === sharedPid2), true);
    } finally {
      env.cleanup();
    }
  });
});
