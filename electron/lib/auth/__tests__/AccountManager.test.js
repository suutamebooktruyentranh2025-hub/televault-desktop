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
