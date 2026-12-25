const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { TelegramCoordinator } = require('../telegramCoordinator');

function makeCoordinator() {
  const c = new TelegramCoordinator({ userDataPath: '/tmp/tv-owned-test', onChange: () => {} });
  const primaryDb = { listVisibleFileCount: () => 10, name: 'primaryDb' };
  const primaryVault = { chatId: -1001, name: 'primaryVault' };
  const primaryChannel = { name: 'primaryChannel' };

  const secondaryDb = { listVisibleFileCount: () => 25, name: 'secondaryDb' };
  const secondaryVault = { chatId: -1002, name: 'secondaryVault', isSharedVault: false };
  const secondaryChannel = { name: 'secondaryChannel' };

  const discovered = [
    { chatId: -1002, title: 'Books', canWrite: true, isOwner: true },
    { chatId: -1003, title: 'Friend Vault', canWrite: false, isOwner: false },
  ];

  c.db = primaryDb;
  c.vault = primaryVault;
  c.channel = primaryChannel;
  c.chatId = -1001;
  c.primaryChatId = -1001;
  c.primaryVaultTitle = 'My Primary Vault';
  c.activeVaultChatId = -1001;
  c.queue = { add: async () => {}, tasks: [] };

  c.sharedVaults = {
    getDiscoveredVaults: () => discovered.map((v) => ({ ...v })),
    createVault: async (title) => {
      const v = { chatId: -1004, title, canWrite: true, isOwner: true };
      discovered.push(v);
      return v;
    },
    ensureOwnedVault: async (chatId) => {
      if (Number(chatId) === -1002) {
        return { chatId: -1002, title: 'Books', db: secondaryDb, channel: secondaryChannel, vault: secondaryVault };
      }
      if (Number(chatId) === -1004) {
        return { chatId: -1004, title: 'Created', db: secondaryDb, channel: secondaryChannel, vault: { chatId: -1004, isSharedVault: false } };
      }
      throw new Error('Owned vault not found or not owned by this account');
    },
  };

  return { c, primaryDb, primaryVault, primaryChannel, secondaryDb, secondaryVault, secondaryChannel };
}

describe('TelegramCoordinator owned vault switching', () => {
  test('listOwnedVaults returns primary first and excludes non-owner shared vaults', () => {
    const { c } = makeCoordinator();
    const list = c.listOwnedVaults();
    assert.deepEqual(list.map((v) => [v.chatId, v.isPrimary, v.isOwner]), [
      [-1001, true, true],
      [-1002, false, true],
    ]);
  });

  test('listOwnedVaults marks selected sync_target_chat_id as isPrimary', () => {
    const { c } = makeCoordinator();
    let target = '';
    c.db.gdriveStateGet = (k, d) => (k === 'sync_target_chat_id' ? target : d);

    // Default (empty): primary personal vault is marked isPrimary.
    assert.equal(c.getSyncTargetChatId(), -1001);
    assert.deepEqual(c.listOwnedVaults().map((v) => [v.chatId, v.isPrimary]), [
      [-1001, true],
      [-1002, false],
    ]);

    // Secondary owned vault selected as sync target: that vault is marked isPrimary.
    target = '-1002';
    assert.equal(c.getSyncTargetChatId(), -1002);
    assert.deepEqual(c.listOwnedVaults().map((v) => [v.chatId, v.isPrimary]), [
      [-1001, false],
      [-1002, true],
    ]);

    // Shared (non-owner) vault selected as sync target: no owned vault has isPrimary.
    target = '-1003';
    assert.equal(c.getSyncTargetChatId(), -1003);
    assert.deepEqual(c.listOwnedVaults().map((v) => [v.chatId, v.isPrimary]), [
      [-1001, false],
      [-1002, false],
    ]);
  });

  test('switchOwnedVault switches active vault/db/channel and back to primary', async () => {
    const { c, primaryDb, primaryVault, secondaryDb, secondaryVault } = makeCoordinator();

    const toSecond = await c.switchOwnedVault(-1002);
    assert.equal(toSecond.chatId, -1002);
    assert.equal(toSecond.isPrimary, false);
    assert.equal(c.getActiveVaultDb(), secondaryDb);
    assert.equal(c.getActiveVault(), secondaryVault);
    assert.equal(c.getActiveVaultChatId(), -1002);
    assert.equal(c.entryCount, 25);

    const toPrimary = await c.switchOwnedVault(-1001);
    assert.equal(toPrimary.chatId, -1001);
    assert.equal(toPrimary.isPrimary, true);
    assert.equal(c.getActiveVaultDb(), primaryDb);
    assert.equal(c.getActiveVault(), primaryVault);
    assert.equal(c.getActiveVaultChatId(), -1001);
    assert.equal(c.entryCount, 10);
  });

  test('createOwnedVault creates and immediately activates the new vault', async () => {
    const { c } = makeCoordinator();
    const res = await c.createOwnedVault('Created');
    assert.equal(res.vault.chatId, -1004);
    assert.equal(res.vault.isPrimary, false);
    assert.equal(res.activeChatId, -1004);
    assert.equal(c.getActiveVaultChatId(), -1004);
    assert.equal(res.vaults.length, 3);
  });

  test('listOwnedVaults preserves photoPath for primary and secondary vaults', () => {
    const { c } = makeCoordinator();
    c.primaryVaultPhotoPath = '/tmp/primary.jpg';
    const list = c.listOwnedVaults();
    assert.equal(list[0].photoPath, '/tmp/primary.jpg');
    assert.equal(list[1].photoPath ?? null, null);
  });
});
