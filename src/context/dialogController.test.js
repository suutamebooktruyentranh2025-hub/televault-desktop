import test from 'node:test';
import assert from 'node:assert/strict';
import { createDialogController } from './dialogController.js';

test('replaced prompts and confirms cannot affect their successors', async () => {
  let current;
  const dialogs = createDialogController(dialog => { current = dialog; });
  let calls = 0;
  const first = dialogs.confirm('first', { onConfirm: () => { calls++; } });
  const oldConfirm = current;
  const second = dialogs.prompt('second', 'a');
  const oldPrompt = current;
  const third = dialogs.prompt('third', 'b');
  assert.equal(await first, false);
  assert.equal(await second, null);
  oldConfirm.cancel();
  await oldConfirm.submit();
  oldPrompt.cancel();
  await oldPrompt.submit('old');
  assert.equal(calls, 0);
  assert.notEqual(current.id, oldPrompt.id);
  assert.equal(current.defaultValue, 'b');
  await current.submit('new');
  assert.equal(await third, 'new');
  assert.equal(current, null);
});

test('busy confirmation rejects overlap and prevents duplicate actions until settled', async () => {
  let current;
  const dialogs = createDialogController(dialog => { current = dialog; });
  let release;
  let calls = 0;
  const result = dialogs.confirm('save', {
    onConfirm: () => new Promise(resolve => { calls++; release = resolve; }),
  });
  const before = current;
  const pending = before.submit();
  before.cancel();
  await before.submit();
  assert.equal(calls, 1);
  assert.equal(current.busy, true);
  assert.equal(await dialogs.prompt('other'), null);
  assert.equal(await dialogs.confirm('other'), false);
  release();
  await pending;
  assert.equal(await result, true);
  assert.equal(current, null);
});

test('a rejected action releases the dialog and allows a new prompt', async () => {
  let current;
  const notices = [];
  const dialogs = createDialogController(dialog => { current = dialog; }, () => notices.push(current));
  const result = dialogs.confirm('save', {
    onConfirm: async () => { throw new Error('failed'); },
  });
  await current.submit();
  assert.equal(await result, false);
  assert.deepEqual(notices, [null]);
  assert.equal(current, null);
  const next = dialogs.prompt('next');
  current.cancel();
  assert.equal(await next, null);
});
