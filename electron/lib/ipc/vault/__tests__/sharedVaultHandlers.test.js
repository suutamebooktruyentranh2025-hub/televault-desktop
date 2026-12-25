const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { registerSharedVaultHandlers } = require('../sharedVaultHandlers');

function createHarness(mgr) {
  const handlers = new Map();
  const ipcMain = {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
  };
  registerSharedVaultHandlers(ipcMain, {
    getSharedVaults: () => mgr,
  });
  return handlers;
}

describe('sharedVault:create IPC handler', () => {
  test('returns not_ready when shared vault manager is unavailable', async () => {
    const handlers = createHarness(null);
    const res = await handlers.get('sharedVault:create')({}, { title: 'Books' });
    assert.deepEqual(res, { ok: false, error: 'not_ready' });
  });

  test('calls mgr.createVault and returns vault plus updated list', async () => {
    const vault = { chatId: -100999, title: 'Books', canWrite: true };
    const mgr = {
      createVault: async (title) => {
        assert.equal(title, 'Books');
        return vault;
      },
      getDiscoveredVaults: () => [vault],
    };
    const handlers = createHarness(mgr);
    const res = await handlers.get('sharedVault:create')({}, { title: 'Books' });
    assert.deepEqual(res, { ok: true, vault, vaults: [vault] });
  });

  test('returns ok:false with error message when createVault throws', async () => {
    const mgr = {
      createVault: async () => {
        throw new Error('Vault name is required');
      },
      getDiscoveredVaults: () => [],
    };
    const handlers = createHarness(mgr);
    const res = await handlers.get('sharedVault:create')({}, { title: '' });
    assert.deepEqual(res, { ok: false, error: 'Vault name is required' });
  });
});
