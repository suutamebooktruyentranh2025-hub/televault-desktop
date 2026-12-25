import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveUploadContext } from '../sharedVaultUpload.js';

describe('resolveUploadContext', () => {
  test('writable shared vault enables upload and drop when not searching', () => {
    assert.deepEqual(
      resolveUploadContext({
        section: 'shared-vault',
        isSearching: false,
        isTrash: false,
        vaultView: 'files',
        activeSharedVault: { chatId: -1001, canWrite: true },
      }),
      { target: 'shared', canUpload: true, canDrop: true, disabledReason: null },
    );
  });

  test('writable shared vault disables drop while searching', () => {
    assert.deepEqual(
      resolveUploadContext({
        section: 'shared-vault',
        isSearching: true,
        isTrash: false,
        vaultView: 'files',
        activeSharedVault: { chatId: -1001, canWrite: true },
      }),
      { target: 'shared', canUpload: true, canDrop: false, disabledReason: null },
    );
  });

  test('read-only or missing shared vault disables upload and drop', () => {
    assert.deepEqual(
      resolveUploadContext({
        section: 'shared-vault',
        isSearching: false,
        isTrash: false,
        vaultView: 'files',
        activeSharedVault: { chatId: -1001, canWrite: false },
      }),
      { target: 'none', canUpload: false, canDrop: false, disabledReason: 'readonly_shared' },
    );

    assert.deepEqual(
      resolveUploadContext({
        section: 'shared-vault',
        isSearching: false,
        isTrash: false,
        vaultView: 'files',
        activeSharedVault: null,
      }),
      { target: 'none', canUpload: false, canDrop: false, disabledReason: 'readonly_shared' },
    );
  });

  test('personal vault enables upload and toggles drop based on view state', () => {
    assert.deepEqual(
      resolveUploadContext({
        section: 'vault',
        isSearching: false,
        isTrash: false,
        vaultView: 'files',
        activeSharedVault: null,
      }),
      { target: 'vault', canUpload: true, canDrop: true, disabledReason: null },
    );

    assert.deepEqual(
      resolveUploadContext({
        section: 'vault',
        isSearching: false,
        isTrash: true,
        vaultView: 'files',
        activeSharedVault: null,
      }),
      { target: 'vault', canUpload: true, canDrop: false, disabledReason: null },
    );

    assert.deepEqual(
      resolveUploadContext({
        section: 'vault',
        isSearching: true,
        isTrash: false,
        vaultView: 'files',
        activeSharedVault: null,
      }),
      { target: 'vault', canUpload: true, canDrop: false, disabledReason: null },
    );

    assert.deepEqual(
      resolveUploadContext({
        section: 'vault',
        isSearching: false,
        isTrash: false,
        vaultView: 'duplicates',
        activeSharedVault: null,
      }),
      { target: 'vault', canUpload: true, canDrop: false, disabledReason: null },
    );
  });

  test('other sections target personal vault with drop disabled', () => {
    for (const section of ['gdrive', 'dashboard', 'transfers', 'settings', 'duplicates']) {
      assert.deepEqual(
        resolveUploadContext({
          section,
          isSearching: false,
          isTrash: false,
          vaultView: 'files',
          activeSharedVault: { chatId: -1001, canWrite: false },
        }),
        { target: 'vault', canUpload: true, canDrop: false, disabledReason: null },
      );
    }
  });
});
