# Multi-Owned Vaults under "My Vault" — Implementation Plan

1. **Step 1 (TDD): `isOwner` classification & `SharedVaultManager.ensureOwnedVault`**
   - Export `isCreatorSupergroupStatus` in `sharedVaultPermissions.js`.
   - Include `isOwner` in `ChannelService.findAllVaultChannels` and `SharedVaultManager`.
   - Add `SharedVaultManager.ensureOwnedVault(chatId, deps)`.
2. **Step 2 (TDD): Active Personal Vault Switching in `TelegramCoordinator`**
   - Track `primaryChatId`, `primaryVaultTitle`, `activeVaultChatId`, `_activeOwnedVault`.
   - Add `getActiveVault*`, `listOwnedVaults`, `switchOwnedVault`, `createOwnedVault`.
3. **Step 3 (TDD): IPC Routing, Account-DB Settings Isolation & Preload**
   - Add `getAccountDb` to `transferHandlers.js` for account-wide settings.
   - Add `vault:listOwned`, `vault:switchOwned`, `vault:createOwned` IPC handlers and preload bridge.
   - Wire `sessionHandlers.js` to route vault IPC calls to the active owned vault.
4. **Step 4: Frontend State, Sidebar Hierarchy & Help Guide**
   - Filter `isOwner !== true` in `useSharedVaults.js`.
   - Add owned vault controls & indented sub-list under **My Vault** in `DriveSidebar.jsx`.
   - Wire owned vault state, creation, and switching in `VaultShell.jsx`.
   - Update `HelpDialog.jsx`, `src/i18n/locales.js`, and `src/i18n/__tests__/localesParity.test.js`.
5. **Step 5: Code Review, Auto-Fix & Final Verification**
   - Inspect `git diff --stat` and `git diff`, fix any Critical/Important issues.
   - Run `npm run test:all && npm run build && git status -sb`.
