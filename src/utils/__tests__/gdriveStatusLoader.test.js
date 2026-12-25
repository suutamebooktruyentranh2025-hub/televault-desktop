import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInitialGDriveState } from '../gdriveStatusLoader.js';

test('loadInitialGDriveState calls onDone immediately after getStatus without waiting for hanging getSyncTargets', async () => {
  const events = [];
  let resolveTargets;
  const pendingTargets = new Promise((resolve) => {
    resolveTargets = resolve;
  });

  await loadInitialGDriveState({
    getStatus: async () => ({ ok: true, connected: true, email: 'user@example.com' }),
    getSyncTargets: () => pendingTargets,
    onStatus: (status) => events.push(['status', status.email]),
    onTargets: (res) => events.push(['targets', res.targets.length]),
    onDone: () => events.push(['done']),
  });

  assert.deepEqual(events, [['status', 'user@example.com'], ['done']]);

  resolveTargets({ ok: true, targets: [{ chatId: '' }], selectedChatId: '' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(events, [['status', 'user@example.com'], ['done'], ['targets', 1]]);
});

test('loadInitialGDriveState calls onDone on getStatus error and swallows getSyncTargets rejection', async () => {
  const errors = [];
  let doneCalled = false;

  await loadInitialGDriveState({
    getStatus: async () => { throw new Error('status failed'); },
    getSyncTargets: async () => { throw new Error('targets failed'); },
    onStatus: () => assert.fail('onStatus should not be called'),
    onTargets: () => assert.fail('onTargets should not be called'),
    onDone: () => { doneCalled = true; },
    onError: (err) => errors.push(err.message),
  });

  await new Promise((r) => setImmediate(r));
  assert.equal(doneCalled, true);
  assert.ok(errors.includes('status failed'));
  assert.ok(errors.includes('targets failed'));
});
