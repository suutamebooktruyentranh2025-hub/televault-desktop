const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AccountManager } = require('../AccountManager');

test('deleteAccount keeps activeId when deleting an inactive account', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-account-mgr-'));
  try {
    const mgr = new AccountManager(tmpDir);
    mgr.addOrUpdateAccount('acc-1', { name: 'One' });
    mgr.addOrUpdateAccount('acc-2', { name: 'Two' });
    mgr.setActiveAccount('acc-1');

    assert.equal(mgr.deleteAccount('acc-2'), true);
    assert.equal(mgr.getActiveAccountId(), 'acc-1');
    assert.deepEqual(mgr.getAccounts().map((a) => a.id), ['acc-1']);
    assert.equal(mgr.deleteAccount('missing'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('deleteAccount promotes next account or null when deleting active account', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-account-mgr-'));
  try {
    const mgr = new AccountManager(tmpDir);
    mgr.addOrUpdateAccount('acc-1', { name: 'One' });
    mgr.addOrUpdateAccount('acc-2', { name: 'Two' });
    mgr.setActiveAccount('acc-1');

    assert.equal(mgr.deleteAccount('acc-1'), true);
    assert.equal(mgr.getActiveAccountId(), 'acc-2');

    assert.equal(mgr.deleteAccount('acc-2'), true);
    assert.equal(mgr.getActiveAccountId(), null);
    assert.deepEqual(mgr.getAccounts(), []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('removeAccountData deletes accounts/<id> and rejects traversal ids', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-account-mgr-'));
  try {
    const mgr = new AccountManager(tmpDir);
    const accDir = path.join(tmpDir, 'accounts', 'acc-1');
    fs.mkdirSync(accDir, { recursive: true });
    fs.writeFileSync(path.join(accDir, 'index.db'), 'dummy');

    assert.equal(mgr.removeAccountData('../evil'), false);
    assert.equal(mgr.removeAccountData('a/b'), false);
    assert.equal(mgr.removeAccountData('a\\b'), false);
    assert.equal(mgr.removeAccountData('.'), false);
    assert.equal(mgr.removeAccountData('..'), false);
    assert.equal(mgr.removeAccountData(''), false);
    assert.equal(fs.existsSync(accDir), true);

    assert.equal(mgr.removeAccountData('acc-1'), true);
    assert.equal(fs.existsSync(accDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('cancelling an unfinished addition restores the exact previous account after restart', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-add-account-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mgr = new AccountManager(dir);
  mgr.addOrUpdateAccount('one');
  mgr.addOrUpdateAccount('two');
  mgr.setActiveAccount('two');
  const draft = mgr.beginAccountAddition();
  const restored = new AccountManager(dir);
  assert.equal(restored.getActiveAccountId(), draft.id);
  assert.equal(restored.cancelAccountAddition(draft.id, 'one'), false);
  assert.equal(restored.cancelAccountAddition('one', 'two'), false);
  assert.equal(restored.cancelAccountAddition(draft.id, 'two'), true);
  assert.equal(new AccountManager(dir).getActiveAccountId(), 'two');
  assert.deepEqual(restored.getAccounts().map(a => a.id), ['one', 'two']);
  assert.equal(restored.cancelAccountAddition(draft.id, 'two'), false);
});

test('first login and completed additions cannot be cancelled', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-add-account-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mgr = new AccountManager(dir);
  mgr.addOrUpdateAccount('one');
  assert.equal(mgr.cancelAccountAddition('one', 'one'), false);
  const draft = mgr.beginAccountAddition();
  mgr.finishAccountAddition();
  assert.equal(new AccountManager(dir).cancelAccountAddition(draft.id, 'one'), false);
  assert.equal(mgr.getActiveAccountId(), draft.id);
});

test('legacy empty entries are excluded from switching and automatic promotion without deleting data', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-legacy-add-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mgr = new AccountManager(dir);
  mgr.addOrUpdateAccount('current', { name: 'Current' });
  mgr.addOrUpdateAccount('empty1', { name: 'Mới' });
  mgr.addOrUpdateAccount('empty2', { name: 'Mới' });
  mgr.addOrUpdateAccount('real', { name: 'Mới', username: '', phone: '' });
  const restored = new AccountManager(dir);
  assert.deepEqual(restored.getAccounts().map(a => a.id), ['current', 'real']);
  assert.equal(restored.setActiveAccount('empty1'), false);
  restored.deleteAccount('current');
  assert.equal(restored.getActiveAccountId(), 'real');
  assert.ok(restored.getAccount('empty1'));
  assert.ok(restored.getAccount('empty2'));
});

test('a completed account remains selectable while its profile is loading', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-complete-add-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mgr = new AccountManager(dir);
  mgr.addOrUpdateAccount('current');
  const draft = mgr.beginAccountAddition();
  mgr.finishAccountAddition();
  mgr.setActiveAccount('current');
  assert.equal(mgr.setActiveAccount(draft.id), true);
});

test('removing the active account never promotes an account that signed out', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-signed-out-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mgr = new AccountManager(dir);
  mgr.addOrUpdateAccount('a', { signedOut: true });
  mgr.addOrUpdateAccount('b');
  mgr.addOrUpdateAccount('c');
  assert.deepEqual(mgr.getAccounts().map(a => a.id), ['b', 'c']);
  mgr.setActiveAccount('b');
  assert.equal(mgr.setActiveAccount('a'), false);
  mgr.deleteAccount('b');
  assert.equal(mgr.getActiveAccountId(), 'c');
  mgr.deleteAccount('c');
  assert.equal(mgr.getActiveAccountId(), null);
  assert.ok(mgr.getAccount('a'));
});
