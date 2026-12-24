const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { ChannelService } = require('../channelService');

describe('ChannelService boot resilience', () => {
  test('resolveVaultChatId falls back to cached chatId when getChatHistory(only_local:false) times out and local DB has entries', async () => {
    const client = {
      invoke: async (req) => {
        if (req._ === 'getChat') {
          return {
            id: -1001,
            title: 'TeleVault Storage',
            type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 10 },
          };
        }
        if (req._ === 'getSupergroup') {
          return { id: 10, status: { _: 'chatMemberStatusCreator' } };
        }
        if (req._ === 'getSupergroupFullInfo') {
          return { description: 'Kho file TeleVault #televault-v1' };
        }
        if (req._ === 'getChatHistory') {
          // Simulate hung network call
          return new Promise(() => {});
        }
        return {};
      },
    };
    const fakeDb = {
      getVaultChatId: () => -1001,
      countEntries: () => 5,
      setVaultChatId: () => {},
    };

    const ch = new ChannelService(client, fakeDb, { bootTimeoutMs: 40 });
    const resolved = await ch.resolveVaultChatId();
    assert.equal(resolved, -1001);
  });

  test('sweepStuckSendingMessages does not hang when getChats stalls', async () => {
    const client = {
      invoke: async (req) => {
        if (req._ === 'getChats') {
          return new Promise(() => {});
        }
        return { messages: [] };
      },
    };
    const fakeDb = {
      getVaultChatId: () => -1001,
      countEntries: () => 1,
    };

    const ch = new ChannelService(client, fakeDb, { bootTimeoutMs: 40 });
    const swept = await ch.sweepStuckSendingMessages(-1001);
    assert.equal(swept, 0);
  });

  test('_scanHistoryIncremental returns 0 instead of hanging when first network page times out with local entries', async () => {
    const client = {
      invoke: async (req) => {
        if (req._ === 'getChatHistory') {
          return new Promise(() => {});
        }
        return {};
      },
    };
    const fakeDb = {
      getLastMessageId: () => 123,
      countEntries: () => 10,
    };

    const ch = new ChannelService(client, fakeDb, { bootTimeoutMs: 40 });
    const count = await ch.scanHistory(-1001);
    assert.equal(count, 0);
  });

  test('resolveVaultChatId falls back to cached chatId when getSupergroupFullInfo hangs', async () => {
    const client = {
      invoke: async (req) => {
        if (req._ === 'getChat') {
          return {
            id: -1001,
            title: 'TeleVault Storage',
            type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 10 },
          };
        }
        if (req._ === 'getSupergroup') {
          return { id: 10, status: { _: 'chatMemberStatusCreator' } };
        }
        if (req._ === 'getSupergroupFullInfo') {
          return new Promise(() => {});
        }
        return {};
      },
    };
    const fakeDb = {
      getVaultChatId: () => -1001,
      countEntries: () => 5,
      setVaultChatId: () => {},
    };

    const ch = new ChannelService(client, fakeDb, { bootTimeoutMs: 40 });
    const resolved = await ch.resolveVaultChatId();
    assert.equal(resolved, -1001);
  });

  test('_scanHistoryIncremental retries a timed-out page and advances lastMessageId on success', async () => {
    let attempts = 0;
    let savedLastId = 100;
    const upserted = [];
    const client = {
      invoke: async (req) => {
        if (req._ === 'getChatHistory') {
          attempts += 1;
          if (attempts === 1) {
            return new Promise(() => {}); // timeout on first attempt
          }
          return {
            messages: [
              { id: 120, content: { _: 'messageText', text: { text: 'plain' } } },
              { id: 100, content: { _: 'messageText', text: { text: 'old' } } },
            ],
          };
        }
        return {};
      },
    };
    const fakeDb = {
      getLastMessageId: () => 100,
      setLastMessageId: (id) => { savedLastId = id; },
      countEntries: () => 5,
      upsert: (entry) => upserted.push(entry),
    };

    const ch = new ChannelService(client, fakeDb, { bootTimeoutMs: 30 });
    const count = await ch.scanHistory(-1001);
    assert.equal(attempts, 2);
    assert.equal(count, 1);
    assert.equal(savedLastId, 120);
  });

  test('_scanHistoryIncremental falls back gracefully when page 2 times out without advancing lastMessageId', async () => {
    let page2Attempts = 0;
    let savedLastId = 50;
    let changeEmitted = 0;
    const client = {
      invoke: async (req) => {
        if (req._ === 'getChatHistory') {
          if (req.from_message_id === 0) {
            return {
              messages: [
                { id: 200, content: { _: 'messageText', text: { text: 'p1-a' } } },
                { id: 150, content: { _: 'messageText', text: { text: 'p1-b' } } },
              ],
            };
          }
          page2Attempts += 1;
          return new Promise(() => {}); // always time out on page 2
        }
        return {};
      },
    };
    const fakeDb = {
      getLastMessageId: () => 50,
      setLastMessageId: (id) => { savedLastId = id; },
      countEntries: () => 10,
      upsert: () => {},
    };

    const ch = new ChannelService(client, fakeDb, { bootTimeoutMs: 30 });
    ch.onChange(() => { changeEmitted += 1; });
    const count = await ch.scanHistory(-1001);
    assert.equal(count, 2);
    assert.equal(page2Attempts, 3); // 1 initial + 2 retries
    assert.equal(savedLastId, 50, 'must not advance lastMessageId past unscanned gap');
    assert.ok(changeEmitted >= 1, 'should emit change for entries scanned on page 1');
  });

  test('_scanHistoryFull retries timed-out page and succeeds, and throws without reconciling if retries exhaust', async () => {
    let attempt = 0;
    let reconcileCalls = 0;
    let savedLastId = 0;
    const clientOk = {
      invoke: async (req) => {
        if (req._ === 'getChatHistory') {
          attempt += 1;
          if (attempt === 1) return new Promise(() => {});
          if (req.from_message_id === 0) {
            return { messages: [{ id: 10, content: { _: 'messageText', text: { text: 'hi' } } }] };
          }
          return { messages: [] };
        }
        return {};
      },
    };
    const fakeDb = {
      getLastMessageId: () => 0,
      setLastMessageId: (id) => { savedLastId = id; },
      countEntries: () => 0,
      upsert: () => {},
      reconcileToMessageIds: () => { reconcileCalls += 1; },
    };

    const chOk = new ChannelService(clientOk, fakeDb, { bootTimeoutMs: 30 });
    const count = await chOk.scanHistory(-1001, null, { forceFull: true });
    assert.equal(count, 1);
    assert.equal(attempt, 3); // page 1 timeout + page 1 retry + trailing empty page
    assert.equal(savedLastId, 10);
    assert.equal(reconcileCalls, 1);

    let failReconcileCalls = 0;
    const clientFail = {
      invoke: async (req) => {
        if (req._ === 'getChatHistory') return new Promise(() => {});
        return {};
      },
    };
    const failDb = {
      getLastMessageId: () => 0,
      setLastMessageId: () => {},
      countEntries: () => 0,
      upsert: () => {},
      reconcileToMessageIds: () => { failReconcileCalls += 1; },
    };
    const chFail = new ChannelService(clientFail, failDb, { bootTimeoutMs: 30 });
    await assert.rejects(
      () => chFail.scanHistory(-1001, null, { forceFull: true }),
      (err) => err?.code === 'TDLIB_TIMEOUT',
    );
    assert.equal(failReconcileCalls, 0);
  });
});
