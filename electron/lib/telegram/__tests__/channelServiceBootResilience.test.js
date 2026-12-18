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
});
