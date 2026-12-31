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

test('a late initial idle response cannot overwrite newer live sync progress', async () => {
  let revision = 0;
  const events = [];
  const load = loadInitialGDriveState({
    getStatus: async () => ({ ok: true, status: 'idle' }),
    getRevision: () => revision,
    onStatus: snapshot => events.push(snapshot.status),
  });
  revision++;
  events.push('syncing');
  await load;
  assert.deepEqual(events, ['syncing']);
});

test('stop releases the UI after success or error and allows a later scan to stop', async () => {
  const { stopGDriveScan } = await import('../gdriveStatusLoader.js');
  const stopping = { current: false };
  const active = { current: true };
  let busy = true;
  const stop = abort => stopGDriveScan({ stopping, active, abort, setBusy: value => { busy = value; } });
  await assert.rejects(stop(async () => ({ ok: false, error: 'failed' })), /failed/);
  assert.deepEqual([stopping.current, busy], [false, false]);
  let calls = 0;
  for (let i = 0; i < 2; i++) {
    active.current = busy = true;
    const abort = async () => { calls++; return { ok: true }; };
    await Promise.all([stop(abort), stop(abort)]);
    assert.deepEqual([stopping.current, active.current, busy], [false, false, false]);
  }
  assert.equal(calls, 2);
});
