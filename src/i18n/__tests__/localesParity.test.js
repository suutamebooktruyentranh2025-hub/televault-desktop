import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { vi, en } from '../locales.js';

const REQUIRED_MULTI_VAULT_KEYS = [
  'createSharedVaultTooltip',
  'sharedVaultGuideTooltip',
  'sharedVaultSidebarEmptyHint',
  'createSharedVaultPrompt',
  'createSharedVaultNameRequired',
  'createSharedVaultNameTooLong',
  'createSharedVaultSuccess',
  'createSharedVaultFailed',
  'switchOwnedVaultFailed',
  'primaryVaultBadge',
  'unknownError',
  'helpVaultItem8Title',
  'helpVaultItem8Desc',
  'helpSharedVaultItem5Title',
  'helpSharedVaultItem5Desc',
  'switchAccountConfirm',
  'switchingAccountTitle',
  'switchingAccountSubtitle',
  'coverSelectFolder',
  'coverDeselectFolder',
  'coverOpenFolder',
  'coverDownloadFolder',
  'coverManageTags',
  'gdriveViewList',
  'gdriveViewGrid',
  'coverPrefetchButton',
  'coverPrefetchTooltip',
  'coverPrefetchConfirm',
  'coverPrefetchRunning',
  'coverPrefetchCancel',
  'coverPrefetchProgressText',
  'coverPrefetchDone',
  'coverPrefetchEmpty',
  'coverPrefetchCancelled',
  'coverPrefetchError',
];

describe('i18n locales parity', () => {
  it('has identical keys in vi and en dictionaries', () => {
    const viKeys = Object.keys(vi).sort();
    const enKeys = Object.keys(en).sort();
    assert.deepEqual(enKeys, viKeys);
  });

  it('defines all multi-vault creation and guide keys as non-empty strings', () => {
    for (const key of REQUIRED_MULTI_VAULT_KEYS) {
      assert.equal(typeof vi[key], 'string', `vi.${key} missing`);
      assert.ok(vi[key].trim().length > 0, `vi.${key} empty`);
      assert.equal(typeof en[key], 'string', `en.${key} missing`);
      assert.ok(en[key].trim().length > 0, `en.${key} empty`);
    }
  });

  it('mentions #televault-v1 in both vi and en vault guidance', () => {
    assert.ok(vi.helpVaultNote.includes('#televault-v1'));
    assert.ok(en.helpVaultNote.includes('#televault-v1'));
    assert.ok(vi.helpSharedVaultItem5Desc.includes('#televault-v1'));
    assert.ok(en.helpSharedVaultItem5Desc.includes('#televault-v1'));
  });
});
