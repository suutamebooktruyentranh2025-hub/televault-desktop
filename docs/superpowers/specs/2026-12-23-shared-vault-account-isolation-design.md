# Fix Cross-Account Shared Vault Cache Bleed — Design Spec

## Problem & Root Cause
When a new Telegram account is added on a machine that already has other accounts logged in, **Chia sẻ với tôi (Shared with me)** displays vaults belonging to the other accounts.

Root cause in `SharedVaultManager` (`electron/lib/vault/sharedVaultManager.js`):
1. `TelegramCoordinator` sets `sharedRootPath: this.rootUserDataPath` so multiple accounts that legitimately share the same vault can reuse one SQLite `index.db` under `<rootUserDataPath>/shared-vaults/<chatId>/`.
2. `_listKnownSharedChatIds()` scanned `this.sharedRootPath/shared-vaults/`, pulling every other account's cached `chatId` into `candidate_ids` during `discover()`.
3. `_verifySharedVaultChat(chatId)` caught `getChat` errors for inaccessible channels and checked `this._listKnownSharedChatIds().includes(chatId)`, returning `{ chatId, title: 'Vault <chatId>', canWrite: false }` — leaking vaults the current account never belonged to.
4. Neither `_verifySharedVaultChat` nor `ChannelService.findAllVaultChannels` filtered out `chatMemberStatusLeft` or `chatMemberStatusBanned`.

## Evaluated Approaches

### Approach A (Selected): Separate Shared Storage from Per-Account Membership
- Keep `sharedRootPath/shared-vaults/<chatId>/index.db` strictly as a shared SQLite index cache once a vault is verified for the active account.
- Persist each account's discovered shared vault IDs in its own `userDataPath/known-shared-vaults.json` (plus legacy per-account `userDataPath/shared-vaults/`).
- `_listKnownSharedChatIds()` reads **only** from `this.userDataPath` (never `this.sharedRootPath`).
- Add `isRemovedSupergroupStatus(status)` in `sharedVaultPermissions.js` and reject `chatMemberStatusLeft` / `chatMemberStatusBanned` in both `SharedVaultManager._verifySharedVaultChat` and `ChannelService.findAllVaultChannels`.
- **Trade-off**: Minimal, clean separation of concerns; preserves shared `index.db` caching and offline recovery per account with zero cross-account leak.

### Approach B (Rejected): Move `index.db` back into per-account directories
- Loses shared SQLite index deduplication when multiple accounts legitimately access the same shared vault.

### Approach C (Rejected): Remove disk seeding entirely
- Breaks recovery when Telegram's `getChats` omits a vault the active account legitimately belongs to.
