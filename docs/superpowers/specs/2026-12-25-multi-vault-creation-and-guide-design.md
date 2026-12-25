# Multi-Owned Vaults under "My Vault" & `#televault-v1` Guide — Design Spec

## Goal
Move newly created vaults and every `#televault-v1` channel owned by the current Telegram account (`chatMemberStatusCreator`) under **My Vault**, with full read/write capabilities (upload, create folder, rename, move, trash, tags, duplicates, dashboard) and instant switching — while keeping **Shared with me** strictly for vaults owned by other users (`isOwner !== true`).

## Architecture

### 1. Ownership Classification (`isOwner`)
- Export `isCreatorSupergroupStatus(status)` from `electron/lib/vault/sharedVaultPermissions.js`.
- `ChannelService.findAllVaultChannels(client, excludeChatId)` returns `{ chatId, title, canWrite, isOwner }`.
- `SharedVaultManager._verifySharedVaultChat(chatId)` and `SharedVaultManager.createVault(title)` include `isOwner` (`createVault` always returns `isOwner: true, canWrite: true`).
- Add `SharedVaultManager.ensureOwnedVault(chatId, deps)` which:
  - Verifies the vault is known and `isOwner === true`.
  - Scans the vault and initializes/reuses a full-privilege `VaultService` with `isSharedVault: false`.
  - Wires `onMessageSendSucceeded` and `onMessageSendFailed` on its `ChannelService`.
  - Returns `{ chatId, title, db, channel, vault }`.
- GDrive Sync continues to see all writable vaults (`canWrite: true`) via `sharedVaultManager.getDiscoveredVaults()`.

### 2. Active Personal Vault Switching (`TelegramCoordinator`)
- Track `primaryChatId`, `primaryVaultTitle`, `activeVaultChatId`, and `_activeOwnedVault`.
- Expose `getActiveVault()`, `getActiveVaultDb()`, `getActiveVaultChannel()`, `getActiveVaultChatId()`.
- Guard background `onChange` callbacks so inactive vaults do not overwrite the active vault's `entryCount` or trigger spurious refreshes.
- Expose `listOwnedVaults()` (primary vault first, then discovered `isOwner === true` vaults).
- Expose `switchOwnedVault(chatId)` and `createOwnedVault(title)`.

### 3. IPC Routing & Account-DB Settings Isolation
- `sessionHandlers.js` wires `getAccountDb: () => telegram.db` alongside `getDb: () => telegram.getActiveVaultDb()`, `getVault`, `getChannel`, `getChatId`.
- `transferHandlers.js` reads/writes account-wide settings (`settings:get`, `settings:set`, `saveAsDirectory`) strictly via `getAccountDb() || getDb()`, while entry lookups continue using `ctx.getDb()` (the active vault DB).
- Register `vault:listOwned`, `vault:switchOwned`, `vault:createOwned` in `electron/lib/ipc/vault/index.js` and expose them under `window.televault.vault` in `electron/preload.js`.

### 4. Frontend Sidebar Hierarchy & Help Guide
- `useSharedVaults.js` filters out `v.isOwner === true`, so **Shared with me** only lists vaults owned by others.
- `DriveSidebar.jsx` places `+` (Create New Vault), `?` (Vault Guide), and `Refresh` controls right on the **My Vault** row. When `ownedVaults.length > 1`, owned vaults render as indented sub-items directly under **My Vault** with active Soft Primary styling.
- **Shared with me** renders only when `sharedVaults.length > 0 || hiddenSharedVaults.length > 0`.
- `VaultShell.jsx` manages `ownedVaults`, `activeOwnedVaultId`, switching, creation (with double-click guard), and active vault title in topbar & breadcrumbs.
- `HelpDialog.jsx` documents multi-owned vaults under **My Vault** and read-only shared vaults under **Shared with me**, with 100% `vi`/`en` parity in `src/i18n/locales.js`.
