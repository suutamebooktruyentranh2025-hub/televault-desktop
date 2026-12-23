# Fix Cross-Account Shared Vault Cache Bleed — Implementation Plan

1. **Regression Tests (RED)**
   - Update `electron/lib/vault/__tests__/sharedVaultManager.test.js` with tests for:
     - Cross-account isolation when `sharedRootPath/shared-vaults/` has other accounts' vault directories.
     - Per-account persistence via `known-shared-vaults.json` without bleeding to another account sharing `sharedRootPath`.
     - Filtering `chatMemberStatusLeft` and `chatMemberStatusBanned` from discovery and removing them from `known-shared-vaults.json`.
     - Unit test for `isRemovedSupergroupStatus`.
   - Run `sharedVaultManager.test.js` and verify RED failure.

2. **Implementation (GREEN)**
   - Export `isRemovedSupergroupStatus` from `electron/lib/vault/sharedVaultPermissions.js`.
   - Update `electron/lib/vault/sharedVaultManager.js`:
     - `_listKnownSharedChatIds()` scans only `this.userDataPath` (`known-shared-vaults.json` + legacy `shared-vaults/`), never `this.sharedRootPath/shared-vaults/`.
     - Add `_saveKnownSharedChatIds(chatIds)` called at the end of `discover()` and when `ensureUploadVault` adds a newly verified direct vault.
     - Reject `isRemovedSupergroupStatus(sg.status)` in `_verifySharedVaultChat(chatId)`.
     - Re-export `isRemovedSupergroupStatus`.
   - Update `electron/lib/telegram/channelService.js`:
     - Import `isRemovedSupergroupStatus` and skip left/banned channels in `findAllVaultChannels`.

3. **Verification & Review**
   - Run `npm run test:all && npm run build`.
   - Inspect `git status -sb`, `git diff --stat`, and `git diff` for edge cases (corrupted JSON, missing `userDataPath`, preserved `sharedRootPath` for `index.db`).
   - Fix any Critical/Important issues and run final `npm run test:all && npm run build && git status -sb`.
