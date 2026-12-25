const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { SharedVaultManager, isWritableSupergroupStatus, isRemovedSupergroupStatus } = require('../sharedVaultManager');
const { openIndexDb } = require('../../db/indexDb');

describe('SharedVaultManager', () => {
  let tmpDir;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sv-test-'));
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function makeMockClient(chatIds, chatMap, supergroupMap, statusMap = {}) {
    return {
      invoke: async (req) => {
        if (req._ === 'getChats') return { chat_ids: chatIds };
        if (req._ === 'getChat') return chatMap[req.chat_id] || {};
        if (req._ === 'getSupergroupFullInfo') return supergroupMap[req.supergroup_id] || {};
        if (req._ === 'getSupergroup') return { status: statusMap[req.supergroup_id] };
        return {};
      },
      on: () => {},
      off: () => {},
    };
  }

  test('discover stores shared vaults list', async () => {
    const client = makeMockClient(
      [200],
      { 200: { id: 200, title: 'Friend Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 20 } } },
      { 20: { description: '#televault-v1' } },
    );

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await mgr.discover();
    const vaults = mgr.getDiscoveredVaults();
    assert.equal(vaults.length, 1);
    assert.equal(vaults[0].chatId, 200);
    assert.equal(vaults[0].title, 'Friend Vault');

    mgr.dispose();
  });

  test('getDiscoveredVaults returns empty when none found', async () => {
    const client = makeMockClient([], {}, {});

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await mgr.discover();
    assert.deepStrictEqual(mgr.getDiscoveredVaults(), []);
    mgr.dispose();
  });

  test('seeds discovered vaults from existing shared-vaults directories when network discover is empty', async () => {
    const shared_dir = path.join(tmpDir, 'shared-vaults', '-1004310533766');
    fs.mkdirSync(shared_dir, { recursive: true });
    fs.writeFileSync(path.join(shared_dir, 'index.db'), '');

    const client = makeMockClient([], {}, {});
    client.invoke = async (req) => {
      if (req._ === 'getChats') return { chat_ids: [] };
      if (req._ === 'getChat' && req.chat_id === -1004310533766) {
        return {
          id: -1004310533766,
          title: 'TeleVault Storage',
          type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 99 },
        };
      }
      if (req._ === 'getSupergroupFullInfo') {
        return { description: '#televault-v1' };
      }
      return {};
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: -1004360325905,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await mgr.discover();
    const vaults = mgr.getDiscoveredVaults();
    assert.equal(vaults.length, 1);
    assert.equal(vaults[0].chatId, -1004310533766);
    assert.equal(vaults[0].title, 'TeleVault Storage');
    mgr.dispose();
  });

  test('discover does not wipe previously known vaults when getChats returns none', async () => {
    const client = makeMockClient(
      [200],
      { 200: { id: 200, title: 'Friend Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 20 } } },
      { 20: { description: '#televault-v1' } },
    );
    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });
    await mgr.discover();
    assert.equal(mgr.getDiscoveredVaults().length, 1);

    client.invoke = async (req) => {
      if (req._ === 'getChats') return { chat_ids: [] };
      if (req._ === 'getChat' && req.chat_id === 200) {
        return { id: 200, title: 'Friend Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 20 } };
      }
      if (req._ === 'getSupergroupFullInfo') return { description: '#televault-v1' };
      return {};
    };
    await mgr.discover();
    assert.equal(mgr.getDiscoveredVaults().length, 1);
    assert.equal(mgr.getDiscoveredVaults()[0].chatId, 200);
    mgr.dispose();
  });

  test('ensureUploadVault returns VaultService for discovered shared chat', async () => {
    const client = makeMockClient(
      [200],
      { 200: { id: 200, title: 'Friend Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 20 } } },
      { 20: { description: '#televault-v1' } },
      { 20: { _: 'chatMemberStatusCreator' } },
    );

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });
    await mgr.discover();

    const fake_db = { getAll: () => [], close: () => {} };
    const fake_channel = { listenUpdates: () => {}, dispose: () => {}, onChange: () => {} };
    mgr.scanVault = async (chatId) => {
      const id = Number(chatId);
      if (!mgr._instances.has(id)) {
        mgr._instances.set(id, { db: fake_db, channel: fake_channel, scanned: true });
      } else {
        mgr._instances.get(id).scanned = true;
      }
    };

    const queue = { add: () => Promise.resolve(), cancel: () => {}, onStatusChange: null };
    const vault = await mgr.ensureUploadVault(200, { queue });
    assert.equal(vault.chatId, 200);
    assert.equal(typeof vault.enqueueUpload, 'function');
    assert.equal(vault.db, fake_db);

    const again = await mgr.ensureUploadVault(200, { queue });
    assert.equal(again, vault);

    mgr.dispose();
  });

  test('ensureUploadVault recovers via direct verification when chat was omitted from getChats', async () => {
    // getChats returns empty, but direct getChat(300) succeeds and is a vault channel.
    const client = makeMockClient(
      [],
      { 300: { id: 300, title: 'Direct Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 30 } } },
      { 30: { description: '#televault-v1' } },
      { 30: { _: 'chatMemberStatusCreator' } },
    );

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });
    // Initial discover finds nothing
    await mgr.discover();
    assert.equal(mgr.getDiscoveredVaults().length, 0);

    const fake_db = { getAll: () => [], close: () => {} };
    const fake_channel = { listenUpdates: () => {}, dispose: () => {}, onChange: () => {} };
    mgr.scanVault = async (chatId) => {
      const id = Number(chatId);
      mgr._instances.set(id, { db: fake_db, channel: fake_channel, scanned: true });
    };

    const queue = { add: () => Promise.resolve(), cancel: () => {}, onStatusChange: null };
    // ensureUploadVault should directly verify chat 300 and succeed
    const vault = await mgr.ensureUploadVault(300, { queue });
    assert.equal(vault.chatId, 300);
    assert.equal(mgr.getDiscoveredVaults().length, 1);
    assert.equal(mgr.getDiscoveredVaults()[0].title, 'Direct Vault');

    mgr.dispose();
  });

  test('isWritableSupergroupStatus evaluates creator and post-capable admin accurately', () => {
    assert.equal(isWritableSupergroupStatus({ _: 'chatMemberStatusCreator' }), true);
    assert.equal(
      isWritableSupergroupStatus({
        _: 'chatMemberStatusAdministrator',
        rights: { can_post_messages: true },
      }),
      true,
    );
    assert.equal(
      isWritableSupergroupStatus({
        _: 'chatMemberStatusAdministrator',
        rights: { can_post_messages: false },
      }),
      false,
    );
    assert.equal(isWritableSupergroupStatus({ _: 'chatMemberStatusMember' }), false);
    assert.equal(isWritableSupergroupStatus({ _: 'chatMemberStatusRestricted' }), false);
    assert.equal(isWritableSupergroupStatus({ _: 'chatMemberStatusLeft' }), false);
    assert.equal(isWritableSupergroupStatus({ _: 'chatMemberStatusBanned' }), false);
    assert.equal(isWritableSupergroupStatus({ _: 'chatMemberStatusAdministrator' }), false);
    assert.equal(isWritableSupergroupStatus(null), false);
  });

  test('cached Vault cannot open for sync when write permission cannot be confirmed', async () => {
    const client = makeMockClient([], {}, {});
    client.invoke = async (request) => {
      if (request._ === 'getChats') return { chat_ids: [] };
      throw new Error('TDLib unavailable');
    };
    const mgr = new SharedVaultManager({ client, ownChatId: 100, userDataPath: tmpDir, onChange: () => {} });
    const cachedDir = path.join(tmpDir, 'shared-vaults', '200');
    fs.mkdirSync(cachedDir, { recursive: true });
    try {
      await mgr.discover();
      assert.equal(mgr.canWriteVault(200), false);
      assert.equal(mgr.canWriteVault(999), false);
      await assert.rejects(mgr.ensureUploadVault(200, { queue: {} }), /write permission/);
      assert.equal(fs.existsSync(path.join(cachedDir, 'index.db')), false);
    } finally {
      mgr.dispose();
    }
  });

  test('canWriteVault reflects supergroup member status from getSupergroup', async () => {
    const client = {
      invoke: async (req) => {
        if (req._ === 'getChats') return { chat_ids: [201, 202] };
        if (req._ === 'getChat') {
          if (req.chat_id === 201) {
            return { id: 201, title: 'Admin Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 21 } };
          }
          if (req.chat_id === 202) {
            return { id: 202, title: 'ReadOnly Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 22 } };
          }
        }
        if (req._ === 'getSupergroupFullInfo') {
          return { description: '#televault-v1' };
        }
        if (req._ === 'getSupergroup') {
          if (req.supergroup_id === 21) return { id: 21, status: { _: 'chatMemberStatusAdministrator', rights: { can_post_messages: true } } };
          if (req.supergroup_id === 22) return { id: 22, status: { _: 'chatMemberStatusMember' } };
        }
        return {};
      },
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await mgr.discover();
    assert.equal(mgr.canWriteVault(201), true);
    assert.equal(mgr.canWriteVault(202), false);
    mgr.dispose();
  });

  test('uses sharedRootPath for shared-vaults index.db and migrates legacy account index.db once', () => {
    const accountDir = path.join(tmpDir, 'accounts', 'acc-1');
    const sharedRoot = tmpDir;
    const legacyDir = path.join(accountDir, 'shared-vaults', '-100777');
    fs.mkdirSync(legacyDir, { recursive: true });
    const legacyDb = openIndexDb(path.join(legacyDir, 'index.db'));
    legacyDb.upsert({
      messageId: 42,
      path: '/Shared/book.cbz',
      size: 1234,
      sha256: 'abc',
      mtime: new Date(),
    });
    legacyDb.close();

    const mgr = new SharedVaultManager({
      client: makeMockClient([], {}, {}),
      ownChatId: 100,
      userDataPath: accountDir,
      sharedRootPath: sharedRoot,
      onChange: () => {},
    });

    const inst = mgr._ensureInstance(-100777);
    const sharedDbPath = path.join(sharedRoot, 'shared-vaults', '-100777', 'index.db');
    assert.equal(fs.existsSync(sharedDbPath), true);
    assert.equal(inst.db.getAll().length, 1);
    assert.equal(inst.db.getAll()[0].path, '/Shared/book.cbz');

    mgr.dispose();
  });

  test('isRemovedSupergroupStatus returns true only for left and banned statuses', () => {
    assert.equal(typeof isRemovedSupergroupStatus, 'function');
    assert.equal(isRemovedSupergroupStatus({ _: 'chatMemberStatusLeft' }), true);
    assert.equal(isRemovedSupergroupStatus({ _: 'chatMemberStatusBanned' }), true);
    assert.equal(isRemovedSupergroupStatus({ _: 'chatMemberStatusCreator' }), false);
    assert.equal(isRemovedSupergroupStatus({ _: 'chatMemberStatusAdministrator', rights: { can_post_messages: true } }), false);
    assert.equal(isRemovedSupergroupStatus({ _: 'chatMemberStatusMember' }), false);
    assert.equal(isRemovedSupergroupStatus({ _: 'chatMemberStatusRestricted' }), false);
    assert.equal(isRemovedSupergroupStatus(null), false);
    assert.equal(isRemovedSupergroupStatus(undefined), false);
  });

  test('does not leak other accounts shared-vaults directories from sharedRootPath', async () => {
    const sharedRoot = tmpDir;
    const otherVault1 = path.join(sharedRoot, 'shared-vaults', '-1004310533766');
    const otherVault2 = path.join(sharedRoot, 'shared-vaults', '-1004360325905');
    fs.mkdirSync(otherVault1, { recursive: true });
    fs.mkdirSync(otherVault2, { recursive: true });
    fs.writeFileSync(path.join(otherVault1, 'index.db'), '');
    fs.writeFileSync(path.join(otherVault2, 'index.db'), '');

    const newAccountDir = path.join(sharedRoot, 'accounts', 'acc-new');
    fs.mkdirSync(newAccountDir, { recursive: true });

    const client = {
      invoke: async (req) => {
        if (req._ === 'getChats') return { chat_ids: [] };
        if (req._ === 'getChat') throw new Error('Chat not found');
        return {};
      },
      on: () => {},
      off: () => {},
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: -1006061123419,
      userDataPath: newAccountDir,
      sharedRootPath: sharedRoot,
      onChange: () => {},
    });

    await mgr.discover();
    assert.deepStrictEqual(mgr.getDiscoveredVaults(), []);
    mgr.dispose();
  });

  test('persists known shared vaults per account without bleeding to another account on the same sharedRootPath', async () => {
    const sharedRoot = tmpDir;
    const accADir = path.join(sharedRoot, 'accounts', 'acc-a');
    const accBDir = path.join(sharedRoot, 'accounts', 'acc-b');
    fs.mkdirSync(accADir, { recursive: true });
    fs.mkdirSync(accBDir, { recursive: true });

    const clientA = makeMockClient(
      [200],
      { 200: { id: 200, title: 'Shared A', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 20 } } },
      { 20: { description: '#televault-v1' } },
      { 20: { _: 'chatMemberStatusMember' } },
    );

    const mgrA1 = new SharedVaultManager({
      client: clientA,
      ownChatId: 100,
      userDataPath: accADir,
      sharedRootPath: sharedRoot,
      onChange: () => {},
    });
    await mgrA1.discover();
    assert.equal(mgrA1.getDiscoveredVaults().length, 1);
    assert.equal(fs.existsSync(path.join(accADir, 'known-shared-vaults.json')), true);
    mgrA1.dispose();

    // Account A on restart: getChats omits 200, direct getChat(200) succeeds -> still discovered.
    const clientA2 = makeMockClient(
      [],
      { 200: { id: 200, title: 'Shared A', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 20 } } },
      { 20: { description: '#televault-v1' } },
      { 20: { _: 'chatMemberStatusMember' } },
    );
    const mgrA2 = new SharedVaultManager({
      client: clientA2,
      ownChatId: 100,
      userDataPath: accADir,
      sharedRootPath: sharedRoot,
      onChange: () => {},
    });
    await mgrA2.discover();
    assert.equal(mgrA2.getDiscoveredVaults().length, 1);
    assert.equal(mgrA2.getDiscoveredVaults()[0].chatId, 200);
    mgrA2.dispose();

    // Account B shares sharedRootPath but never belonged to 200 -> must not see it.
    const clientB = {
      invoke: async (req) => {
        if (req._ === 'getChats') return { chat_ids: [] };
        if (req._ === 'getChat') throw new Error('Chat not found');
        return {};
      },
      on: () => {},
      off: () => {},
    };
    const mgrB = new SharedVaultManager({
      client: clientB,
      ownChatId: 300,
      userDataPath: accBDir,
      sharedRootPath: sharedRoot,
      onChange: () => {},
    });
    await mgrB.discover();
    assert.deepStrictEqual(mgrB.getDiscoveredVaults(), []);
    mgrB.dispose();
  });

  test('removes left and banned vaults from discovery and known-shared-vaults.json', async () => {
    const manifestPath = path.join(tmpDir, 'known-shared-vaults.json');
    fs.writeFileSync(manifestPath, JSON.stringify([201, 202]), 'utf8');

    const client = makeMockClient(
      [],
      {
        201: { id: 201, title: 'Left Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 21 } },
        202: { id: 202, title: 'Banned Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 22 } },
      },
      {
        21: { description: '#televault-v1' },
        22: { description: '#televault-v1' },
      },
      {
        21: { _: 'chatMemberStatusLeft' },
        22: { _: 'chatMemberStatusBanned' },
      },
    );

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await mgr.discover();
    assert.deepStrictEqual(mgr.getDiscoveredVaults(), []);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), []);
    mgr.dispose();
  });

  test('createVault creates a channel with #televault-v1, persists it, and notifies onChange', async () => {
    const calls = [];
    let changeCount = 0;
    const client = {
      invoke: async (req) => {
        calls.push(req);
        if (req._ === 'createNewSupergroupChat') {
          return { id: -100555666, title: req.title };
        }
        return {};
      },
      on: () => {},
      off: () => {},
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => { changeCount += 1; },
    });

    const created = await mgr.createVault('  Backup Photos  ');
    assert.deepStrictEqual(created, {
      chatId: -100555666,
      title: 'Backup Photos',
      canWrite: true,
      isOwner: true,
      photoPath: null,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]._ , 'createNewSupergroupChat');
    assert.equal(calls[0].title, 'Backup Photos');
    assert.equal(calls[0].is_channel, true);
    assert.ok(String(calls[0].description).includes('#televault-v1'));

    assert.deepStrictEqual(mgr.getDiscoveredVaults(), [created]);
    const manifestPath = path.join(tmpDir, 'known-shared-vaults.json');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), [-100555666]);
    assert.equal(changeCount, 1);

    mgr.dispose();
  });

  test('createVault rejects empty/whitespace and overlong titles without calling TDLib', async () => {
    let called = false;
    const client = {
      invoke: async () => {
        called = true;
        return { id: -1001 };
      },
      on: () => {},
      off: () => {},
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await assert.rejects(() => mgr.createVault(''), /required/i);
    await assert.rejects(() => mgr.createVault('   '), /required/i);
    await assert.rejects(() => mgr.createVault('a'.repeat(129)), /128/);
    assert.equal(called, false);
    mgr.dispose();
  });

  test('createVault throws when TDLib returns missing or invalid chat id', async () => {
    const client = {
      invoke: async () => ({ title: 'No Id Vault' }),
      on: () => {},
      off: () => {},
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await assert.rejects(() => mgr.createVault('No Id Vault'), /valid channel id/i);
    assert.deepStrictEqual(mgr.getDiscoveredVaults(), []);
    mgr.dispose();
  });

  test('discover sets isOwner true only for chatMemberStatusCreator', async () => {
    const client = makeMockClient(
      [201, 202, 203],
      {
        201: { id: 201, title: 'My 2nd Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 21 } },
        202: { id: 202, title: 'Admin Shared', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 22 } },
        203: { id: 203, title: 'Member Shared', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 23 } },
      },
      {
        21: { description: '#televault-v1' },
        22: { description: '#televault-v1' },
        23: { description: '#televault-v1' },
      },
      {
        21: { _: 'chatMemberStatusCreator' },
        22: { _: 'chatMemberStatusAdministrator', rights: { can_post_messages: true } },
        23: { _: 'chatMemberStatusMember' },
      },
    );

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await mgr.discover();
    const byId = new Map(mgr.getDiscoveredVaults().map((v) => [v.chatId, v]));
    assert.equal(byId.get(201).isOwner, true);
    assert.equal(byId.get(201).canWrite, true);
    assert.equal(byId.get(202).isOwner, false);
    assert.equal(byId.get(202).canWrite, true);
    assert.equal(byId.get(203).isOwner, false);
    assert.equal(byId.get(203).canWrite, false);
    mgr.dispose();
  });

  test('ensureOwnedVault returns full writable VaultService for owner and rejects non-owner', async () => {
    const client = makeMockClient(
      [201, 202],
      {
        201: { id: 201, title: 'My 2nd Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 21 } },
        202: { id: 202, title: 'Friend Vault', type: { _: 'chatTypeSupergroup', is_channel: true, supergroup_id: 22 } },
      },
      {
        21: { description: '#televault-v1' },
        22: { description: '#televault-v1' },
      },
      {
        21: { _: 'chatMemberStatusCreator' },
        22: { _: 'chatMemberStatusAdministrator', rights: { can_post_messages: true } },
      },
    );
    const origInvoke = client.invoke;
    client.invoke = async (req) => {
      if (req._ === 'getChatHistory') return { messages: [] };
      return origInvoke(req);
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });
    await mgr.discover();

    const fakeQueue = { add: async () => {}, tasks: [] };
    const owned = await mgr.ensureOwnedVault(201, { queue: fakeQueue });
    assert.equal(owned.chatId, 201);
    assert.equal(owned.title, 'My 2nd Vault');
    assert.equal(owned.vault.isSharedVault, false);
    assert.equal(owned.vault.chatId, 201);
    assert.ok(owned.db);
    assert.ok(owned.channel);

    await assert.rejects(
      () => mgr.ensureOwnedVault(202, { queue: fakeQueue }),
      /not owned/i,
    );
    mgr.dispose();
  });

  test('prunes ghost shared vaults on permanent TDLib errors and does not resurrect from legacy folder', async () => {
    const manifestPath = path.join(tmpDir, 'known-shared-vaults.json');
    fs.writeFileSync(manifestPath, JSON.stringify([-1004360325905, -1004360325906]), 'utf8');
    // Leftover legacy folder that must NOT resurrect pruned vaults once manifest exists.
    fs.mkdirSync(path.join(tmpDir, 'shared-vaults', '-1004360325905'), { recursive: true });

    const client = {
      invoke: async (req) => {
        if (req._ === 'getChats') return { chat_ids: [] };
        if (req._ === 'getChat' && req.chat_id === -1004360325905) {
          throw new Error('Chat not found');
        }
        if (req._ === 'getChat' && req.chat_id === -1004360325906) {
          const err = new Error('CHANNEL_PRIVATE');
          err.code = 400;
          throw err;
        }
        return {};
      },
      on: () => {},
      off: () => {},
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await mgr.discover();
    assert.deepStrictEqual(mgr.getDiscoveredVaults(), []);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), []);

    // Second discover must still not resurrect from the leftover legacy folder.
    await mgr.discover();
    assert.deepStrictEqual(mgr.getDiscoveredVaults(), []);
    mgr.dispose();
  });

  test('preserves known shared vault when getChat fails with a transient timeout or network error', async () => {
    const manifestPath = path.join(tmpDir, 'known-shared-vaults.json');
    fs.writeFileSync(manifestPath, JSON.stringify([-100777888]), 'utf8');

    const client = {
      invoke: async (req) => {
        if (req._ === 'getChats') return { chat_ids: [] };
        if (req._ === 'getChat' && req.chat_id === -100777888) {
          const err = new Error('Request timed out');
          err.code = 'TDLIB_TIMEOUT';
          throw err;
        }
        return {};
      },
      on: () => {},
      off: () => {},
    };

    const mgr = new SharedVaultManager({
      client,
      ownChatId: 100,
      userDataPath: tmpDir,
      onChange: () => {},
    });

    await mgr.discover();
    assert.equal(mgr.getDiscoveredVaults().length, 1);
    assert.equal(mgr.getDiscoveredVaults()[0].chatId, -100777888);
    assert.equal(mgr.getDiscoveredVaults()[0].canWrite, false);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), [-100777888]);
    mgr.dispose();
  });
});
