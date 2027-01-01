const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { decodeCaption, encodePartCaption } = require('@televault/core');
const {
  runMultiPartUpload,
  MULTI_BOT_PART_THRESHOLD_BYTES,
  MAX_MULTI_BOT_PART_CONCURRENCY,
  formatMultiBotUploaderLabel,
} = require('../multiPartUpload');

function createTempFile(dir, name, size) {
  const filePath = path.join(dir, name);
  const buf = crypto.randomBytes(size);
  fs.writeFileSync(filePath, buf);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { filePath, sha256, size };
}

function createFakeChannel() {
  let nextFileId = 1;
  return {
    pendingPaths: new Set(),
    pendingIds: new Set(),
    markUploadPath(p) { this.pendingPaths.add(p); },
    clearUploadPath(p) { this.pendingPaths.delete(p); },
    markUploadPending(id) { this.pendingIds.add(id); },
    clearUploadPending(...ids) { for (const id of ids) this.pendingIds.delete(id); },
    tdFileIdFromMessage(msg) {
      return msg?.content?.document?.document?.id ?? nextFileId++;
    },
  };
}

function createFakeBotPool(bots, { onAcquire } = {}) {
  const states = bots.map((b) => ({
    ...b,
    activeUploads: 0,
    cooldownUntil: 0,
    inaccessible: new Set(),
    releasedCount: 0,
    successCalls: [],
    floodCalls: [],
    inaccessibleCalls: [],
  }));
  let rr = 0;

  return {
    states,
    isEnabled: () => true,
    getAvailableBotCount(chatId) {
      const now = Date.now();
      return states.filter((s) => s.cooldownUntil <= now && !s.inaccessible.has(Number(chatId))).length;
    },
    async acquireBot(chatId, { excludeBotIds = null } = {}) {
      const now = Date.now();
      const candidates = states
        .map((s, idx) => ({ s, order: (idx - rr + states.length) % states.length }))
        .filter(({ s }) => !excludeBotIds?.has(s.botId) && s.cooldownUntil <= now && !s.inaccessible.has(Number(chatId)));
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => a.s.activeUploads - b.s.activeUploads || a.order - b.order);
      const chosen = candidates[0].s;
      rr = (rr + 1) % states.length;
      chosen.activeUploads += 1;
      onAcquire?.(chosen);
      let released = false;
      return {
        botId: chosen.botId,
        uploaderLabel: chosen.label,
        client: chosen.client,
        release() {
          if (released) return;
          released = true;
          chosen.activeUploads = Math.max(0, chosen.activeUploads - 1);
          chosen.releasedCount += 1;
        },
        reportSuccess(bytes, speedBps) {
          chosen.successCalls.push({ bytes, speedBps });
        },
        reportFlood(waitSec) {
          chosen.floodCalls.push(waitSec);
          chosen.cooldownUntil = Date.now() + (waitSec + 5) * 1000;
        },
        reportInaccessible(targetChatId, reason) {
          chosen.inaccessibleCalls.push({ targetChatId, reason });
          chosen.inaccessible.add(Number(targetChatId));
        },
      };
    },
  };
}

describe('multiPartUpload constants & helpers', () => {
  it('exports 5 GiB threshold and concurrency cap 4', () => {
    assert.equal(MULTI_BOT_PART_THRESHOLD_BYTES, 5 * 1024 * 1024 * 1024);
    assert.equal(MAX_MULTI_BOT_PART_CONCURRENCY, 4);
  });

  it('formatMultiBotUploaderLabel formats 0, 1, 2, and 3+ labels cleanly', () => {
    assert.equal(formatMultiBotUploaderLabel([]), null);
    assert.equal(formatMultiBotUploaderLabel(['@bot1']), '@bot1');
    assert.equal(formatMultiBotUploaderLabel(['@bot1', '@bot1']), '@bot1');
    assert.equal(formatMultiBotUploaderLabel(['@bot1', '@bot2']), '@bot1, @bot2');
    assert.equal(formatMultiBotUploaderLabel(['@bot1', '@bot2', '@bot3']), '@bot1, @bot2 +1');
    assert.equal(formatMultiBotUploaderLabel(['@bot1', '@bot2', '@bot3', '@bot4']), '@bot1, @bot2 +2');
  });
});

describe('runMultiPartUpload (multi-bot distributed)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-upload-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('distributes shards > threshold across multiple bots concurrently and preserves manifest part order', async () => {
    const { filePath, sha256, size } = createTempFile(tmpDir, 'big.bin', 6000);
    const channel = createFakeChannel();
    const uploadedPathsSeen = [];
    let msgSeq = 1000;
    let inFlight = 0;
    let maxInFlight = 0;
    const deletedMessages = [];
    let editedCaption = null;
    const upserted = [];
    const progressValues = [];

    const makeBotClient = (name) => ({
      name,
      async invoke(req) {
        if (req._ === 'sendMessage') {
          const docPath = req.input_message_content.document.document.path;
          uploadedPathsSeen.push(docPath);
          const tempId = msgSeq++;
          const caption = req.input_message_content.caption.text;
          return {
            id: tempId,
            _caption: caption,
            _docPath: docPath,
            content: { document: { document: { id: tempId } } },
          };
        }
        return {};
      },
    });

    const bots = [
      { botId: 'b1', label: '@bot1', client: makeBotClient('b1') },
      { botId: 'b2', label: '@bot2', client: makeBotClient('b2') },
      { botId: 'b3', label: '@bot3', client: makeBotClient('b3') },
    ];
    const pool = createFakeBotPool(bots);

    const mainClient = {
      name: 'main',
      async invoke(req) {
        if (req._ === 'deleteMessages') deletedMessages.push(...req.message_ids);
        return {};
      },
    };

    const partDelays = { 1: 60, 2: 10, 3: 40, 4: 5, 5: 20 };
    const sentPartIndex = new Map();
    for (const b of bots) {
      const origInvoke = b.client.invoke;
      b.client.invoke = async (req) => {
        const res = await origInvoke(req);
        if (req._ === 'sendMessage') {
          const cap = req.input_message_content.caption.text;
          const m = cap.match(/"index":(\d+)/);
          const idx = m ? Number(m[1]) : 0;
          sentPartIndex.set(res.id, idx);
        }
        return res;
      };
    }

    const task = { phase: 'pending', metadata: {} };
    const finalEntry = await runMultiPartUpload({
      client: mainClient,
      chatId: -1009999999999,
      channel,
      db: { upsert: (e) => upserted.push(e) },
      localPath: filePath,
      destPath: '/Movies/big.bin',
      sha256,
      size,
      splitSize: 1024,
      multiBotThresholdBytes: 2500,
      maxPartConcurrency: 4,
      botUploadPool: pool,
      task,
      report: (f) => progressValues.push(f),
      tdId: (v) => Number(v),
      onChange: () => {},
      awaitUploadComplete: async (tempId, progressFn) => {
        const idx = sentPartIndex.get(tempId) ?? 0;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          progressFn(0.5);
          await new Promise((r) => setTimeout(r, partDelays[idx] ?? 5));
          progressFn(1);
          return tempId + 10000;
        } finally {
          inFlight -= 1;
        }
      },
      editCaption: async (messageId, caption) => {
        editedCaption = { messageId, caption };
      },
    });

    assert.ok(maxInFlight >= 2, `Expected concurrent bot uploads, got maxInFlight=${maxInFlight}`);
    assert.equal(deletedMessages.length, 0);
    assert.equal(finalEntry.parts.length, 6);

    // Every part must be in strict ascending offset/index order
    for (let i = 0; i < 6; i += 1) {
      assert.equal(finalEntry.parts[i].offset, i * 1024);
      assert.ok(finalEntry.parts[i].messageId > 10000);
    }

    // Manifest caption edited with all 6 real messageIds
    assert.ok(editedCaption);
    assert.equal(editedCaption.messageId, finalEntry.messageId);
    const decoded = decodeCaption(finalEntry.messageId, editedCaption.caption);
    assert.deepEqual(decoded.parts.map((p) => p.messageId), finalEntry.parts.map((p) => p.messageId));

    // Multiple bots participated and every lease was released
    const usedBots = pool.states.filter((s) => s.successCalls.length > 0);
    assert.ok(usedBots.length >= 2, `Expected >=2 bots used, got ${usedBots.length}`);
    for (const s of pool.states) {
      assert.equal(s.activeUploads, 0);
    }

    // All temp part files must be cleaned up
    for (const p of uploadedPathsSeen) {
      assert.equal(fs.existsSync(p), false, `Temp part file leaked: ${p}`);
    }
    assert.equal(upserted.length, 1);
    assert.equal(progressValues[progressValues.length - 1], 1);
  });

  it('retries only the failed part on another bot when one bot hits FLOOD_WAIT', async () => {
    const { filePath, sha256, size } = createTempFile(tmpDir, 'flood.bin', 3500);
    const channel = createFakeChannel();
    let msgSeq = 2000;
    const deletedMain = [];
    const deletedBot = [];

    const makeClient = (botName) => ({
      name: botName,
      async invoke(req) {
        if (req._ === 'sendMessage') {
          const cap = req.input_message_content.caption.text;
          const tempId = msgSeq++;
          return { id: tempId, _cap: cap, content: { document: { document: { id: tempId } } } };
        }
        if (req._ === 'deleteMessages') {
          deletedBot.push({ botName, ids: req.message_ids });
        }
        return {};
      },
    });

    const bots = [
      { botId: 'b1', label: '@bot1', client: makeClient('b1') },
      { botId: 'b2', label: '@bot2', client: makeClient('b2') },
    ];
    const pool = createFakeBotPool(bots);
    const mainClient = {
      async invoke(req) {
        if (req._ === 'deleteMessages') deletedMain.push(...req.message_ids);
        return {};
      },
    };

    const tempMeta = new Map();
    for (const b of bots) {
      const orig = b.client.invoke;
      b.client.invoke = async (req) => {
        const res = await orig(req);
        if (req._ === 'sendMessage') {
          const cap = req.input_message_content.caption.text;
          tempMeta.set(res.id, { botId: b.botId, cap });
        }
        return res;
      };
    }

    let floodTriggered = false;
    const finalEntry = await runMultiPartUpload({
      client: mainClient,
      chatId: -1009999999999,
      channel,
      db: { upsert: () => {} },
      localPath: filePath,
      destPath: '/Movies/flood.bin',
      sha256,
      size,
      splitSize: 1024,
      multiBotThresholdBytes: 5000, // sequential to be deterministic
      botUploadPool: pool,
      report: () => {},
      tdId: (v) => Number(v),
      onChange: () => {},
      awaitUploadComplete: async (tempId, progressFn, _fid, _sig, targetClient) => {
        const meta = tempMeta.get(tempId);
        // Trigger FLOOD_WAIT once on part 2
        if (!floodTriggered && meta?.cap?.includes('"index":2')) {
          floodTriggered = true;
          const err = new Error('FLOOD_WAIT_45');
          err.code = 429;
          err.retry_after = 45;
          throw err;
        }
        assert.ok(targetClient);
        progressFn(1);
        return tempId + 5000;
      },
      editCaption: async () => {},
    });

    assert.equal(floodTriggered, true);
    assert.equal(finalEntry.parts.length, 4);
    assert.equal(deletedMain.length, 0, 'Earlier confirmed parts must NOT be deleted on single-part failover');
    const floodedBot = pool.states.find((s) => s.floodCalls.length > 0);
    assert.ok(floodedBot, 'Expected reportFlood to be called on the flooded bot');
    assert.equal(floodedBot.floodCalls[0], 45);
    assert.equal(pool.states.every((s) => s.activeUploads === 0), true);
  });

  it('falls back to main client for a part when all bots fail on that part', async () => {
    const { filePath, sha256, size } = createTempFile(tmpDir, 'fallback.bin', 3000);
    const channel = createFakeChannel();
    let msgSeq = 3000;
    const mainSentIds = [];

    const bots = [
      {
        botId: 'b1',
        label: '@bot1',
        client: {
          async invoke(req) {
            if (req._ === 'sendMessage') {
              const cap = req.input_message_content.caption.text;
              if (cap.includes(encodePartCaption(13000, 2)) || cap.includes('part:2')) {
                const err = new Error('CHAT_WRITE_FORBIDDEN');
                err.code = 403;
                throw err;
              }
              const tempId = msgSeq++;
              return { id: tempId, content: { document: { document: { id: tempId } } } };
            }
            return {};
          },
        },
      },
    ];
    const pool = createFakeBotPool(bots);

    const mainClient = {
      async invoke(req) {
        if (req._ === 'sendMessage') {
          const tempId = msgSeq++;
          mainSentIds.push(tempId + 10000);
          return { id: tempId, content: { document: { document: { id: tempId } } } };
        }
        return {};
      },
    };

    const finalEntry = await runMultiPartUpload({
      client: mainClient,
      chatId: -1009999999999,
      channel,
      db: { upsert: () => {} },
      localPath: filePath,
      destPath: '/Movies/fallback.bin',
      sha256,
      size,
      splitSize: 1024,
      multiBotThresholdBytes: 5000,
      botUploadPool: pool,
      report: () => {},
      tdId: (v) => Number(v),
      onChange: () => {},
      awaitUploadComplete: async (tempId, progressFn) => {
        progressFn(1);
        return tempId + 10000;
      },
      editCaption: async () => {},
    });

    assert.equal(finalEntry.parts.length, 3);
    assert.equal(mainSentIds.length, 1);
    assert.equal(finalEntry.parts[2].messageId, mainSentIds[0]);
    assert.equal(pool.states[0].inaccessibleCalls.length, 1);
  });

  it('uploads sequentially when file size is <= threshold', async () => {
    const { filePath, sha256, size } = createTempFile(tmpDir, 'seq.bin', 3000);
    const channel = createFakeChannel();
    let msgSeq = 4000;
    let inFlight = 0;
    let maxInFlight = 0;

    const makeBotClient = () => ({
      async invoke(req) {
        if (req._ === 'sendMessage') {
          const tempId = msgSeq++;
          return { id: tempId, content: { document: { document: { id: tempId } } } };
        }
        return {};
      },
    });
    const bots = [
      { botId: 'b1', label: '@bot1', client: makeBotClient() },
      { botId: 'b2', label: '@bot2', client: makeBotClient() },
    ];
    const pool = createFakeBotPool(bots);

    const finalEntry = await runMultiPartUpload({
      client: { async invoke() { return {}; } },
      chatId: -1009999999999,
      channel,
      db: { upsert: () => {} },
      localPath: filePath,
      destPath: '/Movies/seq.bin',
      sha256,
      size,
      splitSize: 1024,
      multiBotThresholdBytes: 5000, // size 3000 <= 5000
      botUploadPool: pool,
      report: () => {},
      tdId: (v) => Number(v),
      onChange: () => {},
      awaitUploadComplete: async (tempId, progressFn) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
        progressFn(1);
        return tempId + 10000;
      },
      editCaption: async () => {},
    });

    assert.equal(maxInFlight, 1);
    assert.equal(finalEntry.parts.length, 3);
  });

  it('cleans up confirmed messages, releases leases, and aborts siblings on fatal failure', async () => {
    const { filePath, sha256, size } = createTempFile(tmpDir, 'fatal.bin', 5000);
    const channel = createFakeChannel();
    let msgSeq = 5000;
    const deletedMain = [];
    const uploadedPathsSeen = [];

    const makeBotClient = () => ({
      async invoke(req) {
        if (req._ === 'sendMessage') {
          uploadedPathsSeen.push(req.input_message_content.document.document.path);
          const tempId = msgSeq++;
          return { id: tempId, content: { document: { document: { id: tempId } } } };
        }
        return {};
      },
    });
    const bots = [
      { botId: 'b1', label: '@bot1', client: makeBotClient() },
      { botId: 'b2', label: '@bot2', client: makeBotClient() },
    ];
    const pool = createFakeBotPool(bots);
    const mainClient = {
      async invoke(req) {
        if (req._ === 'sendMessage') {
          throw new Error('MAIN_DISK_OR_NETWORK_FATAL');
        }
        if (req._ === 'deleteMessages') {
          deletedMain.push(...req.message_ids);
        }
        return {};
      },
    };

    const tempCapMap = new Map();
    for (const b of bots) {
      const orig = b.client.invoke;
      b.client.invoke = async (req) => {
        const res = await orig(req);
        if (req._ === 'sendMessage') {
          tempCapMap.set(res.id, req.input_message_content.caption.text);
        }
        return res;
      };
    }

    await assert.rejects(
      () => runMultiPartUpload({
        client: mainClient,
        chatId: -1009999999999,
        channel,
        db: { upsert: () => {} },
        localPath: filePath,
        destPath: '/Movies/fatal.bin',
        sha256,
        size,
        splitSize: 1024,
        multiBotThresholdBytes: 2000,
        botUploadPool: pool,
        report: () => {},
        tdId: (v) => Number(v),
        onChange: () => {},
        awaitUploadComplete: async (tempId, progressFn, _fid, partSignal) => {
          const cap = tempCapMap.get(tempId) || '';
          if (cap.includes('"index":1')) {
            throw new Error('BOT_FATAL_ERROR');
          }
          if (cap.includes('"index":')) {
            await new Promise((resolve, reject) => {
              const t = setTimeout(resolve, 200);
              partSignal?.addEventListener('abort', () => {
                clearTimeout(t);
                reject(new Error('Người dùng đã hủy quá trình tải lên'));
              }, { once: true });
            });
          }
          progressFn(1);
          return tempId + 10000;
        },
        editCaption: async () => {},
      }),
      /MAIN_DISK_OR_NETWORK_FATAL|BOT_FATAL_ERROR/,
    );

    assert.ok(deletedMain.includes(5000 + 10000), 'Confirmed manifest message must be cleaned up');
    for (const s of pool.states) {
      assert.equal(s.activeUploads, 0, 'All bot leases must be released on fatal failure');
    }
    for (const p of uploadedPathsSeen) {
      assert.equal(fs.existsSync(p), false, `Temp file leaked: ${p}`);
    }
  });
});
