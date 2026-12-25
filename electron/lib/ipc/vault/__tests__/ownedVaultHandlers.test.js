const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { registerVaultHandlers } = require('../index');

function createHarness(overrides = {}) {
  const handlers = new Map();
  const ipcMain = {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
  };

  const accountSettings = new Map([['locale', 'vi'], ['theme', 'dark']]);
  const vaultSettings = new Map([['locale', 'en'], ['theme', 'light']]);

  const accountDb = {
    getSetting: (k, d) => (accountSettings.has(k) ? accountSettings.get(k) : d),
    setSetting: (k, v) => accountSettings.set(k, v),
    getAutoResumeTransfers: () => true,
    getSaveAsDirectory: () => '/account-downloads',
    setSaveAsDirectory: () => {},
    clearSaveAsDirectory: () => {},
  };

  const activeVaultDb = {
    getSetting: (k, d) => (vaultSettings.has(k) ? vaultSettings.get(k) : d),
    setSetting: (k, v) => vaultSettings.set(k, v),
    getAutoResumeTransfers: () => false,
    getSaveAsDirectory: () => '/vault-downloads',
    setSaveAsDirectory: () => {},
    clearSaveAsDirectory: () => {},
  };

  registerVaultHandlers(ipcMain, {
    getAccountDb: () => accountDb,
    getDb: () => activeVaultDb,
    getVault: () => ({}),
    getQueue: () => ({ tasks: [], setMaxConcurrent: () => {} }),
    isReady: () => true,
    listOwnedVaults: () => [
      { chatId: -1001, title: 'Primary', isPrimary: true, isOwner: true, canWrite: true },
      { chatId: -1002, title: 'Books', isPrimary: false, isOwner: true, canWrite: true },
    ],
    getActiveVaultChatId: () => -1002,
    getSyncTargetChatId: () => -1002,
    switchOwnedVault: async (chatId) => ({ chatId: Number(chatId), title: 'Books', isPrimary: false, isOwner: true, canWrite: true }),
    createOwnedVault: async (title) => ({
      vault: { chatId: -1003, title, isPrimary: false, isOwner: true, canWrite: true },
      vaults: [],
      activeChatId: -1003,
    }),
    ...overrides,
  });

  return { handlers, accountSettings, vaultSettings };
}

describe('owned vault IPC handlers & settings DB isolation', () => {
  test('vault:listOwned returns owned vaults, activeChatId, and syncTargetChatId', async () => {
    const { handlers } = createHarness();
    const res = await handlers.get('vault:listOwned')();
    assert.equal(res.ok, true);
    assert.equal(res.activeChatId, -1002);
    assert.equal(res.syncTargetChatId, -1002);
    assert.equal(res.vaults.length, 2);
  });

  test('vault:switchOwned switches vault and surfaces errors', async () => {
    const { handlers } = createHarness();
    const ok = await handlers.get('vault:switchOwned')({}, { chatId: -1002 });
    assert.equal(ok.ok, true);
    assert.equal(ok.vault.chatId, -1002);

    const failHarness = createHarness({
      switchOwnedVault: async () => { throw new Error('Owned vault not found'); },
    });
    const fail = await failHarness.handlers.get('vault:switchOwned')({}, { chatId: -999 });
    assert.deepEqual(fail, { ok: false, error: 'Owned vault not found' });
  });

  test('vault:createOwned creates vault and returns payload', async () => {
    const { handlers } = createHarness();
    const res = await handlers.get('vault:createOwned')({}, { title: 'Comics' });
    assert.equal(res.ok, true);
    assert.equal(res.vault.title, 'Comics');
    assert.equal(res.activeChatId, -1003);
  });

  test('settings:get and settings:set use getAccountDb rather than active vault DB', async () => {
    const { handlers, accountSettings, vaultSettings } = createHarness();
    const got = await handlers.get('settings:get')();
    assert.equal(got.locale, 'vi');
    assert.equal(got.theme, 'dark');
    assert.equal(got.saveAsDirectory, '/account-downloads');

    await handlers.get('settings:set')({}, { locale: 'en' });
    assert.equal(accountSettings.get('locale'), 'en');
    assert.equal(vaultSettings.get('locale'), 'en');
    await handlers.get('settings:set')({}, { theme: 'solarized' });
    assert.equal(accountSettings.get('theme'), 'solarized');
    assert.equal(vaultSettings.get('theme'), 'light');
  });
});
