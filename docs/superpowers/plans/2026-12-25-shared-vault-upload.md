# Shared Vault Upload & Folder Creation Implementation Plan

## Checklist

1. **Multi-vault `TransferQueue` & `VaultService` isolation (TDD)**
   - Add `addStatusListener` to `electron/lib/transfer/transferQueue.js`.
   - Update `electron/lib/vault/vaultService.js` to register via `addStatusListener`, tag `task.metadata` with `targetChatId` and `isSharedVault`, namespace shared task IDs, scope dedupe & `clearFinishedTransfers`, and guard status/`onUploadDone` callbacks.
   - Update `electron/lib/ipc/vault/transferHandlers.js` to route `retryTransfer`, `resumeTransfer`, and `clearFinishedTransfers` for shared vault tasks.
   - Add tests in `electron/lib/vault/__tests__/sharedVaultUploadQueue.test.js`.

2. **Shared Vault upload & createFolder IPC + Preload (TDD)**
   - Pass `guardUpload` to `registerSharedVaultHandlers` in `electron/lib/ipc/sessionHandlers.js`.
   - Add `sharedVault:uploadPaths` and `sharedVault:createFolder` in `electron/lib/ipc/vault/sharedVaultHandlers.js`.
   - Expose `uploadPaths` and `createFolder` on `window.televault.sharedVault` in `electron/preload.js`.
   - Add tests in `electron/lib/ipc/vault/__tests__/sharedVaultHandlers.test.js`.

3. **Frontend helper & UI integration (TDD)**
   - Add `src/utils/sharedVaultUpload.js` and `src/utils/__tests__/sharedVaultUpload.test.js`.
   - Add symmetric `vi` and `en` keys in `src/i18n/locales.js`.
   - Wire `VaultShell.jsx`, `DriveSidebar.jsx`, `VaultContentArea.jsx`, and `BrowserScreen.jsx`.

4. **Review, auto-fix & verify**
   - Review `git diff` against spec, i18n rules, UI rules, security, and edge cases.
   - Fix all Critical/Important issues and add regression tests if needed.
   - Run `npm run test:all && npm run build && git status -sb`.
