const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { BotPoolStore, maskBotToken, isValidBotToken } = require('../botPoolStore');
const { BotUploadPool, chatIdToSupergroupId } = require('../botUploadPool');

describe('BotPoolStore & token helpers', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-store-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates and masks bot tokens without exposing secrets', () => {
    assert.equal(isValidBotToken('123456789:ABCdefGHIjklMNOpqrsTUVwxyz123456789'), true);
    assert.equal(isValidBotToken('not-a-token'), false);
    assert.equal(isValidBotToken(''), false);

    const masked = maskBotToken('123456789:ABCdefGHIjklMNOpqrsTUVwxyz123456789');
    assert.equal(masked, '123456789:***6789');
    assert.equal(masked.includes('ABCdef'), false);
  });

  it('adds, deduplicates, toggles, removes, and hides raw tokens in getPublicBots', () => {
    const store = new BotPoolStore(tmpDir);
    const token = '987654321:XYZsecretTokenValueHere9999';
    const added = store.addBot({ token, name: 'Bot 1' });
    assert.ok(added.id);
    assert.equal(added.maskedToken, '987654321:***9999');
    assert.equal('token' in added, false);

    assert.throws(() => store.addBot({ token }), /already exists/i);
    assert.throws(() => store.addBot({ token: 'bad' }), /invalid/i);

    store.setEnabled(true);
    store.toggleBot(added.id, false);

    const reloaded = new BotPoolStore(tmpDir);
    assert.equal(reloaded.isEnabled(), true);
    const pub = reloaded.getPublicBots();
    assert.equal(pub.length, 1);
    assert.equal(pub[0].enabled, false);
    assert.equal('token' in pub[0], false);
    assert.equal(reloaded.getBotToken(added.id), token);

    reloaded.removeBot(added.id);
    assert.equal(reloaded.getPublicBots().length, 0);
  });
});

describe('chatIdToSupergroupId', () => {
  it('extracts supergroup_id from -100... channel chat IDs', () => {
    assert.equal(chatIdToSupergroupId(-1004310533766), 4310533766);
    assert.equal(chatIdToSupergroupId('-1001234567890'), 1234567890);
    assert.equal(chatIdToSupergroupId(12345), null);
    assert.equal(chatIdToSupergroupId(-999999), null);
  });
});

describe('BotUploadPool', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-pool-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function makeFakeClientFactory(behaviorMap = {}) {
    const created = [];
    const factory = ({ botId, token }) => {
      const ee = new EventEmitter();
      const behavior = behaviorMap[botId] || behaviorMap[token] || {};
      const calls = [];
      let closed = false;
      const client = {
        on: ee.on.bind(ee),
        off: ee.off.bind(ee),
        invoke: async (req) => {
          calls.push(req._);
          if (req._ === 'checkAuthenticationBotToken') {
            setImmediate(() => {
              ee.emit('update', {
                _: 'updateAuthorizationState',
                authorization_state: { _: 'authorizationStateReady' },
              });
            });
            return { _: 'ok' };
          }
          if (req._ === 'getMe') {
            return {
              id: 111,
              first_name: behavior.firstName || 'UploadBot',
              usernames: { active_usernames: [behavior.username || 'upload_bot'] },
            };
          }
          if (req._ === 'getChat') {
            if (behavior.failGetChatOnce && calls.filter((c) => c === 'getChat').length === 1) {
              throw new Error('Chat not found');
            }
            return {
              id: req.chat_id,
              title: 'Shared Vault',
              type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 4310533766 },
            };
          }
          if (req._ === 'createSupergroupChat') {
            return {
              id: -1004310533766,
              type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: req.supergroup_id },
            };
          }
          if (req._ === 'getSupergroup') {
            return {
              id: req.supergroup_id,
              status: behavior.status || { _: 'chatMemberStatusAdministrator', rights: { can_post_messages: true } },
            };
          }
          return {};
        },
        close: async () => {
          closed = true;
        },
        _calls: calls,
        _isClosed: () => closed,
      };
      created.push({ botId, client });
      setImmediate(() => {
        ee.emit('update', {
          _: 'updateAuthorizationState',
          authorization_state: { _: 'authorizationStateWaitPhoneNumber' },
        });
      });
      return client;
    };
    return { factory, created };
  }

  it('authenticates bots via checkAuthenticationBotToken and load-balances across healthy bots', async () => {
    const store = new BotPoolStore(tmpDir);
    const botA = store.addBot({ token: '111111:AAAsecretToken111111111', name: 'A' });
    const botB = store.addBot({ token: '222222:BBBsecretToken222222222', name: 'B' });
    store.setEnabled(true);

    const { factory, created } = makeFakeClientFactory({
      [botA.id]: { username: 'uploader_a' },
      [botB.id]: { username: 'uploader_b' },
    });

    let now = 1_000_000;
    const pool = new BotUploadPool({
      store,
      rootUserDataPath: tmpDir,
      getApiCredentials: () => ({ apiId: 12345, apiHash: 'hash' }),
      createClient: factory,
      now: () => now,
    });

    await pool.syncClients();
    assert.equal(created.length, 2);

    const lease1 = await pool.acquireBot(-1004310533766);
    const lease2 = await pool.acquireBot(-1004310533766);
    assert.ok(lease1);
    assert.ok(lease2);
    assert.notEqual(lease1.botId, lease2.botId);
    assert.ok(['@uploader_a', '@uploader_b'].includes(lease1.uploaderLabel));
    assert.ok(['@uploader_a', '@uploader_b'].includes(lease2.uploaderLabel));

    // Flood bot 1 -> cooldown excludes it on next acquire
    lease1.reportFlood(60);
    lease1.release();
    lease2.reportSuccess(50 * 1024 * 1024);
    lease2.release();

    const lease3 = await pool.acquireBot(-1004310533766);
    assert.equal(lease3.botId, lease2.botId);

    // Mark bot 2 inaccessible on this chat -> no eligible bots left -> returns null (fallback to main user client)
    lease3.reportInaccessible(-1004310533766, 'CHAT_WRITE_FORBIDDEN');
    lease3.release();
    const lease4 = await pool.acquireBot(-1004310533766);
    assert.equal(lease4, null);

    await pool.dispose();
    assert.equal(created.every((c) => c.client._isClosed()), true);
  });

  it('testBot verifies login, resolves supergroup chat fallback, and checks post permission', async () => {
    const store = new BotPoolStore(tmpDir);
    const bot = store.addBot({ token: '333333:CCCsecretToken333333333', name: 'Tester' });

    const { factory } = makeFakeClientFactory({
      [bot.id]: {
        username: 'vault_tester_bot',
        failGetChatOnce: true,
        status: { _: 'chatMemberStatusAdministrator', rights: { can_post_messages: true } },
      },
    });

    const pool = new BotUploadPool({
      store,
      rootUserDataPath: tmpDir,
      getApiCredentials: () => ({ apiId: 12345, apiHash: 'hash' }),
      createClient: factory,
    });

    const res = await pool.testBot(bot.id, -1004310533766);
    assert.equal(res.ok, true);
    assert.equal(res.username, 'vault_tester_bot');
    assert.equal(res.canPost, true);

    // Confirm stale lastError is cleared when testBot verifies write access
    pool._workers.set(bot.id, {
      ...pool._workers.get(bot.id),
      botId: bot.id,
      ready: true,
      status: 'ready',
      lastError: 'Not enough rights to send documents to the chat',
      inaccessibleChats: new Set([-1004310533766]),
      resolvedChats: new Set(),
      uploadEvents: [],
      cooldownUntil: 0,
      activeUploads: 0,
      client: factory({ botId: bot.id }),
    });
    const retest = await pool.testBot(bot.id, -1004310533766);
    assert.equal(retest.ok, true);
    assert.equal(retest.canPost, true);
    assert.equal(pool._workers.get(bot.id).lastError, null);
    assert.equal(pool._workers.get(bot.id).inaccessibleChats.has(-1004310533766), false);

    await pool.dispose();
  });

  it('routes uploads away from a slow-cooled bot, falls back when all are slow, and clears cooldown on fast upload', async () => {
    let now = 1_000_000;
    const store = new BotPoolStore(tmpDir);
    store.setEnabled(true);
    const botA = store.addBot({ token: '444444:DDDsecretToken444444444', name: 'Bot A' });
    const botB = store.addBot({ token: '555555:EEEsecretToken555555555', name: 'Bot B' });

    const { factory } = makeFakeClientFactory({
      [botA.id]: { username: 'bot_a' },
      [botB.id]: { username: 'bot_b' },
    });

    const pool = new BotUploadPool({
      store,
      rootUserDataPath: tmpDir,
      getApiCredentials: () => ({ apiId: 12345, apiHash: 'hash' }),
      createClient: factory,
      now: () => now,
    });

    const lease1 = await pool.acquireBot(-1004310533766);
    assert.equal(lease1.botId, botA.id);
    // Simulate a slow >= 5 MB upload (< 250 KB/s) on Bot A
    lease1.reportSuccess(10 * 1024 * 1024, 100 * 1024);
    lease1.release();

    // Even though Bot B gets more bytes24h, Bot A is slow-cooled so Bot B must be picked
    const lease2 = await pool.acquireBot(-1004310533766);
    assert.equal(lease2.botId, botB.id);
    lease2.reportSuccess(50 * 1024 * 1024, 5 * 1024 * 1024);
    lease2.release();

    const lease3 = await pool.acquireBot(-1004310533766);
    assert.equal(lease3.botId, botB.id);
    // Now make Bot B slow too at a later timestamp -> acquireBot must still return Bot A (earliest cooldown expiry)
    now += 10_000;
    lease3.reportSuccess(10 * 1024 * 1024, 100 * 1024);
    lease3.release();

    const lease4 = await pool.acquireBot(-1004310533766);
    assert.equal(lease4.botId, botA.id);
    // Fast upload clears slow cooldown and records EWMA speed
    lease4.reportSuccess(10 * 1024 * 1024, 4 * 1024 * 1024);
    lease4.release();
    assert.equal(pool._workers.get(botA.id).slowCooldownUntil, 0);
    assert.ok(pool._workers.get(botA.id).ewmaSpeedBps > 0);

    await pool.dispose();
  });

  it('VaultService routes Shared Vault uploads via BotUploadPool and falls back to main client on bot failure', async () => {
    const { VaultService } = require('../../vault/vaultService');
    const { TransferQueue } = require('../../transfer/transferQueue');

    const localFile = path.join(tmpDir, 'chapter.cbz');
    fs.writeFileSync(localFile, 'chapter-content-bytes');

    const mainSent = [];
    const mainEe = new EventEmitter();
    const mainClient = {
      on: mainEe.on.bind(mainEe),
      off: mainEe.off.bind(mainEe),
      invoke: async (req) => {
        if (req._ === 'sendMessage') {
          mainSent.push(req.chat_id);
          setImmediate(() => {
            mainEe.emit('update', {
              _: 'updateMessageSendSucceeded',
              old_message_id: 7001,
              message: { id: 9001, chat_id: req.chat_id, date: Math.floor(Date.now() / 1000) },
            });
          });
          return { id: 7001 };
        }
        return {};
      },
    };

    const botSent = [];
    const botEe = new EventEmitter();
    const botClient = {
      on: botEe.on.bind(botEe),
      off: botEe.off.bind(botEe),
      invoke: async (req) => {
        if (req._ === 'sendMessage') {
          botSent.push(req.chat_id);
          if (botSent.length === 1) {
            setImmediate(() => {
              botEe.emit('update', {
                _: 'updateMessageSendSucceeded',
                old_message_id: 5001,
                message: { id: 8001, chat_id: req.chat_id, date: Math.floor(Date.now() / 1000) },
              });
            });
            return { id: 5001 };
          }
          // Second upload simulates bot permission error -> must fall back to mainClient
          const err = new Error('CHAT_WRITE_FORBIDDEN');
          err.code = 403;
          throw err;
        }
        return {};
      },
    };

    const inaccessibleCalls = [];
    const successBytes = [];
    const fakePool = {
      isEnabled: () => true,
      acquireBot: async (_chatId, { excludeBotIds } = {}) => {
        if (excludeBotIds?.has('bot-1')) return null;
        return {
          botId: 'bot-1',
          uploaderLabel: '@linh_vault_bot',
          client: botClient,
          release: () => {},
          reportSuccess: (bytes) => successBytes.push(bytes),
          reportFlood: () => {},
          reportInaccessible: (cid, reason) => inaccessibleCalls.push({ cid, reason }),
        };
      },
    };

    const upserts = [];
    const queue = new TransferQueue({ pacingMs: 0 });
    const vault = new VaultService({
      client: mainClient,
      db: {
        getAll: () => [],
        getEntriesByPath: () => [],
        upsert: (e) => upserts.push(e),
        transferAdd: () => 1,
        transferUpdate: () => {},
        transferRemove: () => {},
      },
      channel: {
        markUploadPath: () => {},
        clearUploadPath: () => {},
        markUploadPending: () => {},
        clearUploadPending: () => {},
        tdFileIdFromMessage: () => null,
        entryFromMessage: () => null,
      },
      queue,
      chatId: -1004310533766,
      botUploadPool: fakePool,
      isSharedVault: false,
      getMainAccountLabel: () => '@owner_user',
    });

    // Upload 1: succeeds via botClient even when isSharedVault is false (owner vault)
    const up1 = await vault.enqueueUpload(localFile, '/Manga/ch1.cbz');
    await up1.done;
    assert.equal(botSent.length, 1);
    assert.equal(mainSent.length, 0);
    assert.equal(successBytes.length, 1);
    assert.equal(upserts[0].messageId, 8001);
    assert.equal(up1.task.metadata.uploaderLabel, '@linh_vault_bot');
    assert.equal(up1.task.metadata.uploaderType, 'bot');

    // Upload 2: botClient throws CHAT_WRITE_FORBIDDEN -> marks bot inaccessible and falls back to mainClient
    const up2 = await vault.enqueueUpload(localFile, '/Manga/ch2.cbz');
    await up2.done;
    assert.equal(botSent.length, 2);
    assert.equal(mainSent.length, 1);
    assert.equal(inaccessibleCalls.length, 1);
    assert.equal(upserts[1].messageId, 9001);
    assert.equal(up2.task.metadata.uploaderLabel, '@owner_user');
    assert.equal(up2.task.metadata.uploaderType, 'account');
  });

  it('distributes 3 concurrent uploads evenly across 3 distinct bots', async () => {
    const store = new BotPoolStore(tmpDir);
    const botA = store.addBot({ token: '111111:AAAsecretToken111111111', name: 'A' });
    const botB = store.addBot({ token: '222222:BBBsecretToken222222222', name: 'B' });
    const botC = store.addBot({ token: '333333:CCCsecretToken333333333', name: 'C' });
    store.setEnabled(true);

    const { factory } = makeFakeClientFactory({
      [botA.id]: { username: 'bot_a' },
      [botB.id]: { username: 'bot_b' },
      [botC.id]: { username: 'bot_c' },
    });

    const pool = new BotUploadPool({
      store,
      rootUserDataPath: tmpDir,
      getApiCredentials: () => ({ apiId: 12345, apiHash: 'hash' }),
      createClient: factory,
    });
    await pool.syncClients();

    const leases = await Promise.all([
      pool.acquireBot(-1004310533766),
      pool.acquireBot(-1004310533766),
      pool.acquireBot(-1004310533766),
    ]);
    const labels = new Set(leases.map((l) => l.uploaderLabel));
    assert.equal(labels.size, 3);
    assert.deepEqual(labels, new Set(['@bot_a', '@bot_b', '@bot_c']));
    for (const l of leases) l.release();
    await pool.dispose();
  });

  it('hasAvailableBot reflects pool enabled state, cooldown, and inaccessible chats', async () => {
    const store = new BotPoolStore(tmpDir);
    const botA = store.addBot({ token: '111111:AAAsecretToken111111111', name: 'A' });
    assert.equal(store.isEnabled(), false);

    const { factory } = makeFakeClientFactory({ [botA.id]: { username: 'bot_a' } });
    const pool = new BotUploadPool({
      store,
      rootUserDataPath: tmpDir,
      getApiCredentials: () => ({ apiId: 12345, apiHash: 'hash' }),
      createClient: factory,
    });

    assert.equal(pool.hasAvailableBot(-1004310533766), false);
    store.setEnabled(true);
    assert.equal(pool.hasAvailableBot(-1004310533766), true);

    await pool.syncClients();
    assert.equal(pool.hasAvailableBot(-1004310533766), true);

    const lease = await pool.acquireBot(-1004310533766);
    lease.reportFlood(60);
    lease.release();
    assert.equal(pool.hasAvailableBot(-1004310533766), false);

    await pool.dispose();
  });

  it('does not poison main account uploadGate when a bot receives FLOOD_WAIT', async () => {
    const { VaultService } = require('../../vault/vaultService');
    const { TransferQueue } = require('../../transfer/transferQueue');

    const localFile = path.join(tmpDir, 'flood-test.cbz');
    fs.writeFileSync(localFile, 'flood-bytes');

    const bot1Ee = new EventEmitter();
    const bot1Client = {
      on: bot1Ee.on.bind(bot1Ee),
      off: bot1Ee.off.bind(bot1Ee),
      invoke: async (req) => {
        if (req._ === 'sendMessage') {
          setImmediate(() => {
            bot1Ee.emit('update', {
              _: 'updateMessageSendFailed',
              old_message_id: 111,
              error: { code: 429, message: 'Too Many Requests: retry after 120', retry_after: 120 },
            });
          });
          return { id: 111 };
        }
        return {};
      },
    };

    const bot2Ee = new EventEmitter();
    const bot2Client = {
      on: bot2Ee.on.bind(bot2Ee),
      off: bot2Ee.off.bind(bot2Ee),
      invoke: async (req) => {
        if (req._ === 'sendMessage') {
          setImmediate(() => {
            bot2Ee.emit('update', {
              _: 'updateMessageSendSucceeded',
              old_message_id: 222,
              message: { id: 9222, chat_id: req.chat_id, date: Math.floor(Date.now() / 1000) },
            });
          });
          return { id: 222 };
        }
        return {};
      },
    };

    const floodedBots = [];
    const deferredMain = [];
    const fakeGate = {
      until: 0,
      defer: (sec) => deferredMain.push(sec),
      wait: async () => {},
    };
    const fakePool = {
      isEnabled: () => true,
      hasAvailableBot: () => true,
      acquireBot: async (_cid, { excludeBotIds } = {}) => {
        if (!excludeBotIds?.has('bot-1')) {
          return {
            botId: 'bot-1',
            uploaderLabel: '@bot_1',
            client: bot1Client,
            release: () => {},
            reportSuccess: () => {},
            reportFlood: (sec) => floodedBots.push({ botId: 'bot-1', sec }),
            reportInaccessible: () => {},
          };
        }
        if (!excludeBotIds?.has('bot-2')) {
          return {
            botId: 'bot-2',
            uploaderLabel: '@bot_2',
            client: bot2Client,
            release: () => {},
            reportSuccess: () => {},
            reportFlood: () => {},
            reportInaccessible: () => {},
          };
        }
        return null;
      },
    };

    const queue = new TransferQueue({ uploadGate: fakeGate, pacingMs: 0 });
    const upserts = [];
    const vault = new VaultService({
      client: { on: () => {}, off: () => {}, invoke: async () => ({}) },
      db: {
        getAll: () => [],
        getEntriesByPath: () => [],
        upsert: (e) => upserts.push(e),
        transferAdd: () => 1,
        transferUpdate: () => {},
        transferRemove: () => {},
      },
      channel: {
        markUploadPath: () => {},
        clearUploadPath: () => {},
        markUploadPending: () => {},
        clearUploadPending: () => {},
        tdFileIdFromMessage: () => null,
        entryFromMessage: () => null,
      },
      queue,
      chatId: -1004310533766,
      botUploadPool: fakePool,
    });

    const up = await vault.enqueueUpload(localFile, '/Manga/flood.cbz');
    await up.done;

    assert.equal(deferredMain.length, 0);
    assert.deepEqual(floodedBots, [{ botId: 'bot-1', sec: 120 }]);
    assert.equal(upserts[0].messageId, 9222);
    assert.equal(up.task.metadata.uploaderLabel, '@bot_2');
  });

  it('waits for booting bot instead of stacking onto busy bot during syncClients()', async () => {
    const store = new BotPoolStore(tmpDir);
    store.setEnabled(true);
    const bot1 = store.addBot({ token: '111111111:AAAbbbCCCdddEEEfffGGGhhhIII1111', name: 'Bot 1' });
    const bot2 = store.addBot({ token: '222222222:JJJkkkLLLmmmNNNoooPPPqqqRRR2222', name: 'Bot 2' });

    let releaseBot2Auth;
    const bot2Gate = new Promise((resolve) => {
      releaseBot2Auth = resolve;
    });

    const createClient = ({ botId }) => {
      const ee = new EventEmitter();
      return {
        on: ee.on.bind(ee),
        off: ee.off.bind(ee),
        invoke: async (req) => {
          if (req._ === 'getAuthorizationState') {
            return { _: 'authorizationStateWaitPhoneNumber' };
          }
          if (req._ === 'checkAuthenticationBotToken') {
            if (botId === bot2.id) await bot2Gate;
            setImmediate(() => {
              ee.emit('update', {
                _: 'updateAuthorizationState',
                authorization_state: { _: 'authorizationStateReady' },
              });
            });
            return { _: 'ok' };
          }
          if (req._ === 'getMe') {
            return {
              id: botId === bot1.id ? 1 : 2,
              first_name: botId === bot1.id ? 'BotOne' : 'BotTwo',
              usernames: { active_usernames: [botId === bot1.id ? 'bot_one' : 'bot_two'] },
            };
          }
          if (req._ === 'getChat') {
            return {
              id: req.chat_id,
              title: 'Shared Vault',
              type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 4310533766 },
            };
          }
          return { _: 'ok' };
        },
        close: async () => {},
      };
    };

    const pool = new BotUploadPool({
      store,
      rootUserDataPath: tmpDir,
      getApiCredentials: () => ({ apiId: 123, apiHash: 'hash' }),
      createClient,
    });

    const syncPromise = pool.syncClients();

    try {
      const lease1 = await pool.acquireBot(-1004310533766);
      assert.equal(lease1.botId, bot1.id);

      let lease2Resolved = false;
      const lease2Promise = pool.acquireBot(-1004310533766).then((lease) => {
        lease2Resolved = true;
        return lease;
      });

      await new Promise((r) => setTimeout(r, 25));
      assert.equal(lease2Resolved, false, 'should wait for booting bot 2 instead of stacking onto busy bot 1');

      releaseBot2Auth();
      const lease2 = await lease2Promise;
      assert.equal(lease2.botId, bot2.id);

      lease1.release();
      lease2.release();
    } finally {
      releaseBot2Auth();
      await syncPromise;
      await pool.dispose();
    }
  });

  it('falls back to busy ready bot if booting bot fails', async () => {
    const store = new BotPoolStore(tmpDir);
    store.setEnabled(true);
    const bot1 = store.addBot({ token: '333333333:AAAbbbCCCdddEEEfffGGGhhhIII3333', name: 'Bot 1' });
    const bot2 = store.addBot({ token: '444444444:JJJkkkLLLmmmNNNoooPPPqqqRRR4444', name: 'Bot 2' });

    let failBot2Auth;
    const bot2Gate = new Promise((_resolve, reject) => {
      failBot2Auth = () => reject(new Error('Invalid bot token'));
    });

    const createClient = ({ botId }) => {
      const ee = new EventEmitter();
      return {
        on: ee.on.bind(ee),
        off: ee.off.bind(ee),
        invoke: async (req) => {
          if (req._ === 'getAuthorizationState') {
            return { _: 'authorizationStateWaitPhoneNumber' };
          }
          if (req._ === 'checkAuthenticationBotToken') {
            if (botId === bot2.id) await bot2Gate;
            setImmediate(() => {
              ee.emit('update', {
                _: 'updateAuthorizationState',
                authorization_state: { _: 'authorizationStateReady' },
              });
            });
            return { _: 'ok' };
          }
          if (req._ === 'getMe') {
            return {
              id: 1,
              first_name: 'BotOne',
              usernames: { active_usernames: ['bot_one'] },
            };
          }
          if (req._ === 'getChat') {
            return {
              id: req.chat_id,
              title: 'Shared Vault',
              type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 4310533766 },
            };
          }
          return { _: 'ok' };
        },
        close: async () => {},
      };
    };

    const pool = new BotUploadPool({
      store,
      rootUserDataPath: tmpDir,
      getApiCredentials: () => ({ apiId: 123, apiHash: 'hash' }),
      createClient,
    });

    const syncPromise = pool.syncClients();

    try {
      const lease1 = await pool.acquireBot(-1004310533766);
      assert.equal(lease1.botId, bot1.id);

      let lease2Resolved = false;
      const lease2Promise = pool.acquireBot(-1004310533766).then((lease) => {
        lease2Resolved = true;
        return lease;
      });

      await new Promise((r) => setTimeout(r, 25));
      assert.equal(lease2Resolved, false, 'should wait while bot 2 is still booting');

      failBot2Auth();
      const lease2 = await lease2Promise;
      assert.equal(lease2.botId, bot1.id, 'should fall back to busy bot 1 after bot 2 boot fails');

      lease1.release();
      lease2.release();
    } finally {
      failBot2Auth();
      await syncPromise;
      await pool.dispose();
    }
  });

  it('getAvailableBotCount excludes disabled, cooled-down, errored, and inaccessible bots', async () => {
    let now = 1_000_000;
    const store = new BotPoolStore(tmpDir);
    store.setEnabled(true);
    const botA = store.addBot({ token: '777777:GGGsecretToken777777777', name: 'A' });
    const botB = store.addBot({ token: '888888:HHHsecretToken888888888', name: 'B' });
    const botC = store.addBot({ token: '999999:IIIsecretToken999999999', name: 'C' });
    store.toggleBot(botC.id, false);

    const { factory } = makeFakeClientFactory({
      [botA.id]: { username: 'avail_a' },
      [botB.id]: { username: 'avail_b' },
    });

    const pool = new BotUploadPool({
      store,
      rootUserDataPath: tmpDir,
      getApiCredentials: () => ({ apiId: 12345, apiHash: 'hash' }),
      createClient: factory,
      now: () => now,
    });

    // Before boot, both enabled bots count as available
    assert.equal(pool.getAvailableBotCount(-1004310533766), 2);
    await pool.syncClients();
    assert.equal(pool.getAvailableBotCount(-1004310533766), 2);

    const leaseA = await pool.acquireBot(-1004310533766);
    leaseA.reportFlood(30);
    leaseA.release();
    assert.equal(pool.getAvailableBotCount(-1004310533766), 1);

    const leaseB = await pool.acquireBot(-1004310533766);
    leaseB.reportInaccessible(-1004310533766, 'CHAT_WRITE_FORBIDDEN');
    leaseB.release();
    assert.equal(pool.getAvailableBotCount(-1004310533766), 0);
    assert.equal(pool.getAvailableBotCount(-1009999999999), 1);

    // Advance past cooldown for botA
    now += 60_000;
    assert.equal(pool.getAvailableBotCount(-1004310533766), 1);

    await pool.dispose();
    assert.equal(pool.getAvailableBotCount(-1004310533766), 0);
  });
});
