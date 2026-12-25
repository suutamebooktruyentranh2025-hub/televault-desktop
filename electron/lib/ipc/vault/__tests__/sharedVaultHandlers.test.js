const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { registerSharedVaultHandlers } = require('../sharedVaultHandlers');

function createHarness(mgr, extraCtx = {}) {
  const handlers = new Map();
  const ipcMain = {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
  };
  registerSharedVaultHandlers(ipcMain, {
    getSharedVaults: () => mgr,
    ...extraCtx,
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

describe('sharedVault:uploadPaths IPC handler', () => {
  test('returns not_ready when manager, queue, or chatId is missing', async () => {
    const handlersNoMgr = createHarness(null, { getQueue: () => ({}) });
    assert.deepEqual(
      await handlersNoMgr.get('sharedVault:uploadPaths')({}, { chatId: -1001, localPaths: [] }),
      { ok: false, error: 'not_ready' },
    );

    const handlersNoQueue = createHarness({}, { getQueue: () => null });
    assert.deepEqual(
      await handlersNoQueue.get('sharedVault:uploadPaths')({}, { chatId: -1001, localPaths: [] }),
      { ok: false, error: 'not_ready' },
    );
  });

  test('propagates write permission rejection from ensureUploadVault', async () => {
    const mgr = {
      onChange: () => {},
      ensureUploadVault: async () => {
        throw new Error('Shared vault write permission could not be confirmed');
      },
    };
    const handlers = createHarness(mgr, { getQueue: () => ({}) });
    const res = await handlers.get('sharedVault:uploadPaths')({}, {
      chatId: -100123,
      localPaths: ['/tmp/nonexistent.txt'],
      destFolder: '/',
    });
    assert.deepEqual(res, {
      ok: false,
      error: 'Shared vault write permission could not be confirmed',
    });
  });

  test('queues files and nested folder entries, counting skipped duplicates', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-sv-up-'));
    try {
      const single = path.join(tmp, 'a.txt');
      fs.writeFileSync(single, 'a');
      const subDir = path.join(tmp, 'folder');
      fs.mkdirSync(path.join(subDir, 'nested'), { recursive: true });
      fs.writeFileSync(path.join(subDir, 'b.txt'), 'b');
      fs.writeFileSync(path.join(subDir, 'nested', 'c.txt'), 'c');

      const queued = [];
      const sharedVault = {
        enqueueUpload: async (full, dest) => {
          queued.push({ full, dest });
          return { skipped: dest.endsWith('b.txt') };
        },
      };
      const mgr = {
        onChange: () => {},
        ensureUploadVault: async (chatId) => {
          assert.equal(chatId, -100555);
          return sharedVault;
        },
      };
      const handlers = createHarness(mgr, { getQueue: () => ({}) });
      const res = await handlers.get('sharedVault:uploadPaths')({}, {
        chatId: -100555,
        localPaths: [single, subDir],
        destFolder: '/Comics/',
      });
      assert.deepEqual(res, { ok: true, count: 2, skipped: 1 });
      const dests = queued.map((q) => q.dest).sort();
      assert.deepEqual(dests, ['/Comics/a.txt', '/Comics/folder/b.txt', '/Comics/folder/nested/c.txt']);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('respects guardUpload returning false', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-sv-guard-'));
    try {
      const file = path.join(tmp, 'blocked.txt');
      fs.writeFileSync(file, 'x');
      const mgr = {
        onChange: () => {},
        ensureUploadVault: async () => ({ enqueueUpload: async () => ({ skipped: false }) }),
      };
      const handlers = createHarness(mgr, {
        getQueue: () => ({}),
        guardUpload: async () => false,
      });
      const res = await handlers.get('sharedVault:uploadPaths')({}, {
        chatId: -100555,
        localPaths: [file],
        destFolder: '/',
      });
      assert.deepEqual(res, { ok: false, error: 'free_trial_expired', count: 0, skipped: 0 });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('sharedVault:createFolder IPC handler', () => {
  test('rejects empty or slash-only names', async () => {
    const mgr = { onChange: () => {}, ensureUploadVault: async () => ({ createFolder: async () => {} }) };
    const handlers = createHarness(mgr, { getQueue: () => ({}) });
    assert.deepEqual(
      await handlers.get('sharedVault:createFolder')({}, { chatId: -100555, parentFolder: '/', name: '  /\\ ' }),
      { ok: false, error: 'invalid_name' },
    );
  });

  test('verifies write permission, creates folder, and triggers onChange', async () => {
    const created = [];
    let changed = 0;
    const mgr = {
      onChange: () => { changed += 1; },
      ensureUploadVault: async (chatId) => {
        assert.equal(chatId, -100555);
        return {
          createFolder: async (folderPath) => {
            created.push(folderPath);
          },
        };
      },
    };
    const handlers = createHarness(mgr, { getQueue: () => ({}) });
    const res = await handlers.get('sharedVault:createFolder')({}, {
      chatId: -100555,
      parentFolder: '/Comics/',
      name: '2026',
    });
    assert.deepEqual(res, { ok: true });
    assert.deepEqual(created, ['/Comics/2026/']);
    assert.equal(changed, 1);
  });

  test('propagates permission error when ensureUploadVault throws', async () => {
    const mgr = {
      onChange: () => {},
      ensureUploadVault: async () => {
        throw new Error('Shared vault write permission could not be confirmed');
      },
    };
    const handlers = createHarness(mgr, { getQueue: () => ({}) });
    const res = await handlers.get('sharedVault:createFolder')({}, {
      chatId: -100555,
      parentFolder: '/',
      name: 'NewDir',
    });
    assert.deepEqual(res, {
      ok: false,
      error: 'Shared vault write permission could not be confirmed',
    });
  });
});
