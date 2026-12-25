# Auto-Prune Permanently Inaccessible Ghost Shared Vaults — Design Spec

## Root Cause
When a previously cached shared vault channel (e.g. `-1004360325905`) no longer exists on Telegram or the current account lost access to it, TDLib rejects `getChat` / `getSupergroupFullInfo` with a permanent error (`Chat not found`, `CHANNEL_PRIVATE`, `CHANNEL_INVALID`, `400`/`403`/`404`). Previously:
1. `_verifySharedVaultChat` caught all errors unconditionally and resurrected `{ chatId, title: 'Vault <id>', canWrite: false }` whenever the ID existed in `_listKnownSharedChatIds()`.
2. `_listKnownSharedChatIds()` always merged legacy `userDataPath/shared-vaults/<chatId>` directories even after `known-shared-vaults.json` already existed, causing pruned vaults to come back on restart.
3. `discover()` skipped disposing `_instances` for pruned vaults when `knownOnDisk.has(chatId)` was true.

## Design
- Add `isPermanentChatInaccessibleError(err)` in `electron/lib/vault/sharedVaultPermissions.js` that rejects transient errors (timeouts, network errors, flood wait / 429, 5xx) and returns `true` only for permanent inaccessibility codes/messages (`400`, `403`, `404`, `chat not found`, `channel_private`, `channel_invalid`, `user_not_participant`, `forbidden`, `kicked`, `banned`, etc.).
- In `SharedVaultManager._verifySharedVaultChat(chatId)`, return `null` on permanent errors so the ghost vault is pruned from `this._vaults` and `known-shared-vaults.json`, while still preserving vaults on transient offline/timeout errors.
- Treat `known-shared-vaults.json` as authoritative once it exists and parses as an array; only scan legacy `userDataPath/shared-vaults/` when the manifest file does not yet exist.
- Dispose any `_instances` entry no longer present in `by_id` after `discover()`.
