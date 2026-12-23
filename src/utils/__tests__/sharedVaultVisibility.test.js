import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hiddenSharedVaultsStorageKey,
  parseHiddenSharedVaultIds,
  toggleHiddenSharedVaultId,
  partitionSharedVaults,
} from '../sharedVaultVisibility.js';

describe('hiddenSharedVaultsStorageKey', () => {
  it('scopes key by account id', () => {
    assert.equal(hiddenSharedVaultsStorageKey('acc-1'), 'televault_hidden_shared_vaults:acc-1');
  });

  it('falls back to default when account id is missing or empty', () => {
    assert.equal(hiddenSharedVaultsStorageKey(null), 'televault_hidden_shared_vaults:default');
    assert.equal(hiddenSharedVaultsStorageKey(''), 'televault_hidden_shared_vaults:default');
    assert.equal(hiddenSharedVaultsStorageKey('   '), 'televault_hidden_shared_vaults:default');
  });
});

describe('parseHiddenSharedVaultIds', () => {
  it('parses numeric arrays and numeric strings into deduplicated finite numbers', () => {
    assert.deepEqual(
      parseHiddenSharedVaultIds('[-1001, "-1002", -1001, "abc", null, 0]'),
      [-1001, -1002, 0],
    );
  });

  it('returns empty array for empty, null, malformed, or non-array inputs', () => {
    assert.deepEqual(parseHiddenSharedVaultIds(null), []);
    assert.deepEqual(parseHiddenSharedVaultIds(''), []);
    assert.deepEqual(parseHiddenSharedVaultIds('{not-json'), []);
    assert.deepEqual(parseHiddenSharedVaultIds('{"a":1}'), []);
  });
});

describe('toggleHiddenSharedVaultId', () => {
  it('adds id when hidden=true without duplicates and does not mutate input', () => {
    const input = [-1001];
    assert.deepEqual(toggleHiddenSharedVaultId(input, -1002, true), [-1001, -1002]);
    assert.deepEqual(toggleHiddenSharedVaultId(input, -1001, true), [-1001]);
    assert.deepEqual(input, [-1001]);
  });

  it('removes id when hidden=false', () => {
    assert.deepEqual(toggleHiddenSharedVaultId([-1001, -1002], -1001, false), [-1002]);
    assert.deepEqual(toggleHiddenSharedVaultId([-1001], -1003, false), [-1001]);
  });

  it('toggles id presence when hidden is omitted', () => {
    assert.deepEqual(toggleHiddenSharedVaultId([-1001], -1002), [-1001, -1002]);
    assert.deepEqual(toggleHiddenSharedVaultId([-1001, -1002], -1001), [-1002]);
  });

  it('ignores non-finite chat ids', () => {
    assert.deepEqual(toggleHiddenSharedVaultId([-1001], 'invalid', true), [-1001]);
    assert.deepEqual(toggleHiddenSharedVaultId([-1001], NaN, true), [-1001]);
  });
});

describe('partitionSharedVaults', () => {
  it('splits vaults into visible and hidden preserving order', () => {
    const vaults = [
      { chatId: -1001, title: 'One' },
      { chatId: -1002, title: 'Two' },
      { chatId: -1003, title: 'Three' },
    ];
    const result = partitionSharedVaults(vaults, ['-1002']);
    assert.deepEqual(result.visible, [
      { chatId: -1001, title: 'One' },
      { chatId: -1003, title: 'Three' },
    ]);
    assert.deepEqual(result.hidden, [
      { chatId: -1002, title: 'Two' },
    ]);
  });

  it('handles empty inputs cleanly', () => {
    assert.deepEqual(partitionSharedVaults([], [-1001]), { visible: [], hidden: [] });
    assert.deepEqual(partitionSharedVaults(null, null), { visible: [], hidden: [] });
  });
});
