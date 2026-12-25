const test = require('node:test');
const assert = require('node:assert/strict');
const { registerGDriveHandlers } = require('../../ipc/gdriveHandlers');

test('gdrive:getSyncTargets resolves promptly even when waitForSyncTarget and discover hang', async () => {
  const handlers = new Map();
  const ipcMain = {
    handle: (channel, fn) => handlers.set(channel, fn),
  };

  const never = new Promise(() => {});
  registerGDriveHandlers(ipcMain, {
    syncTargetTimeoutMs: 30,
    getPersonalVaultChatId: () => -100123,
    getGDriveSyncService: () => ({
      waitForSyncTarget: () => never,
      getSyncTargetChatId: () => '',
      auth: { isConnected: () => true, email: 'test@example.com' },
      _sharedDbChatId: null,
    }),
    getSharedVaults: () => ({
      getDiscoveredVaults: () => [],
      discover: () => never,
    }),
    isReady: () => true,
  });

  const handler = handlers.get('gdrive:getSyncTargets');
  assert.equal(typeof handler, 'function');

  const start = Date.now();
  const result = await handler();
  const elapsed = Date.now() - start;

  assert.equal(result.ok, true);
  assert.equal(result.targets.length, 1);
  assert.equal(result.targets[0].isPersonal, true);
  assert.ok(elapsed < 500, `expected timeout < 500ms, got ${elapsed}ms`);
});
