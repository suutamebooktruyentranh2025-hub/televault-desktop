# Design: Google Drive Target Vault Switch Auth Reuse & Disconnected Recovery

## Root Cause
1. **Why switching `Vault đích đồng bộ` triggers the Google Drive login screen:**
   `GDriveSyncService._switchActiveDb()` isolates each Telegram vault's Google Drive sync state into its own SQLite file (`shared-vaults/<effectiveChatId>/gdrive-sync.db`), which stores both vault-specific sync data (subscriptions, queue, manifest, cache) and Google Drive OAuth tokens (`gdrive_tokens`). When a user switches from a connected Vault A to a newly created or previously unused Vault B, `_switchActiveDb` opens Vault B's empty `gdrive-sync.db` and calls `this.auth.setDb(nextSharedDb)`. Because Vault B has no OAuth tokens yet, `auth.isConnected()` immediately becomes `false` and the UI drops out of the workspace into `<GDriveAuthForm />`.
2. **Why there is no way to recover without logging in again:**
   In `src/screens/gdrive/index.jsx`, `<GDriveSettingsDrawer>` (which contains the `Vault đích đồng bộ` dropdown) is only rendered inside the `gdriveConnected === true` branch. Once `gdriveConnected` flips to `false`, the settings drawer unmounts and `<GDriveAuthForm />` provides no target vault selector and no way to switch back to a previously connected vault or reuse an existing Google Drive session. Because `sync_target_chat_id` is persisted in `accountDb`, even restarting the app keeps the user trapped on the login form.

## Goals
- Switching `Vault đích đồng bộ` from a connected vault to a brand-new/never-connected vault seamlessly preserves the active Google Drive OAuth session without prompting for OAuth login again.
- Preserve per-vault isolation for subscriptions, sync queue, manifest, cache nodes, and explicit disconnects (disconnecting Vault B does not disconnect Vault A, and switching back later respects Vault B's explicit disconnect).
- Eliminate the disconnected UI dead-end: always allow switching `Vault đích đồng bộ` and 1-click reusing an active Google Drive session from any writable/personal connected vault directly on `<GDriveAuthForm />` (which also recovers users already trapped on an unconnected target).
- Reset `useGDriveFolderExplorer` navigation state when `syncTargetChatId` changes so stale folder IDs from the previous vault are never retained.

## Non-Goals
- Merging `gdrive_subscriptions`, `gdrive_manifest`, `gdrive_sync_queue`, or `gdrive_cache_nodes` across different Telegram vaults (each target vault must keep its own sync progress).
- Allowing read-only shared vault members to read or reuse Google Drive tokens from read-only shared vaults.

## Approaches Considered
1. **UI-Only Recovery (Target switcher on `GDriveAuthForm` only):** Solves the lockout, but still interrupts the user with an unnecessary OAuth login flow every time they switch to a new destination vault.
2. **Unconditional Silent Token Copy on Every Switch:** Prevents re-login prompts, but ignores explicit disconnects (cannot disconnect one vault cleanly without silently re-inheriting on next visit) and still leaves a dead-end if a user lands on `GDriveAuthForm` for any reason.
3. **Hybrid Smart Session Reuse + Zero-Dead-End Auth Screen (Selected):**
   - Automatically inherit OAuth tokens from the currently connected vault DB when explicitly switching (`setSyncTargetChatId`) to a destination vault that has no tokens and was NOT explicitly disconnected (`auth_disconnected !== '1'`).
   - Mark `auth_disconnected = '1'` in the active vault DB on `disconnect()`, and clear it (`'0'`) on `connect()` or explicit session reuse.
   - Enrich `gdrive:getSyncTargets` with per-target `{ gdriveConnected, gdriveEmail }` (only for personal and writable shared vaults) via read-only SQLite reads.
   - Add `gdrive:reuseSession` IPC (`svc.reuseAuthSessionFromVault(sourceChatId)`) with strict personal/writable permission verification and cross-account cache safety.
   - Add a **Sync Destination Vault selector** + **1-click Reuse Existing Session banner** at the top of `<GDriveAuthForm />` (and reset Settings Drawer open state when `gdriveConnected` becomes `false`).

## Key Decisions & Edge Cases
- **Explicit disconnect respected:** `svc.disconnect()` sets `auth_disconnected = '1'` on the active vault DB. Switching from a connected vault to an explicitly disconnected vault will NOT silently reconnect it; instead, `<GDriveAuthForm />` gives the user 3 clear choices: switch target vault back, 1-click reuse an existing session, or log in with a different Google account.
- **Permission boundary:** `readVaultGDriveAuthSummary` and `reuseAuthSessionFromVault` strictly reject read-only shared vaults (`!isPersonal && !canWriteVault`).
- **Atomic token copy:** Copying tokens writes all present `TOKEN_KEYS` (`client_id`, `client_secret`, `access_token`, `refresh_token`, `expiry`, `email`) and deletes any key absent on source to prevent mismatched `client_id`/`refresh_token` pairs.
- **Cross-account safety on reuse:** If a disconnected vault previously synced under `emailA` (`last_connected_email`) and reuses a session from `emailB`, clear that vault's stale subscriptions, manifest, and cache nodes just like `connect()` does.
- **Immediate IPC broadcast:** `gdrive:setSyncTarget` and `gdrive:reuseSession` call `broadcastGDriveChanged(true)` and return `{ ok, syncTargetChatId, connected, reusedAuthEmail }` / `{ ok, email }`.
- **i18n & UI style:** All new strings added symmetrically to `vi` and `en` in `src/i18n/locales.js`; Tier 2 Soft Primary styling for reuse CTA so it does not compete with Tier 1 Primary `Connect Google Drive`; flex scroll layout uses `my-auto` so tall forms never clip the top recovery bar.
