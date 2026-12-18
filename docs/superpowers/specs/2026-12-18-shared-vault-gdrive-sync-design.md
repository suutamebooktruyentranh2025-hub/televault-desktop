# Design: Shared Vault GDrive Sync Store

## Problem
Currently, each Telegram account stores its own `index.db` (including `gdrive_manifest`, `gdrive_sync_queue`, `gdrive_cache_nodes`, `gdrive_subscriptions`, `gdrive_state`, `gdrive_sync_errors`, `gdrive_tokens`) and `shared-vaults/<chatId>/index.db` inside `accounts/<accountId>/`. When Account 1 hits a Telegram Flood Wait while uploading to a Shared Vault (e.g. at file 201/5000) and the user switches to Account 2, Account 2 cannot resume the queue or reuse the scanned Drive/TeleVault indices.

## Solution
Move both the Shared Vault file index and the GDrive sync store for writable Shared Vaults to the root `userDataPath`:

```text
userData/
├── accounts/<accountId>/
│   ├── td/
│   └── index.db                    # Personal vault + personal GDrive sync
└── shared-vaults/<vaultChatId>/    # Shared across writable accounts
    ├── index.db                    # Shared Vault file index
    └── gdrive-sync.db              # Shared GDrive queue, manifest, cache, tokens, state
```

### Key Behaviors
1. **Write Permission Check (`canWrite`)**:
   - `ChannelService.findAllVaultChannels` and `SharedVaultManager._verifySharedVaultChat` query `getSupergroup` to check `status` (`chatMemberStatusCreator` or `chatMemberStatusAdministrator` with `can_post_messages !== false`).
   - Only writable accounts (`canWrite !== false`) can attach to `<rootUserDataPath>/shared-vaults/<vaultChatId>/gdrive-sync.db`.
2. **Seamless Handoff & Auto-Attach**:
   - On account switch / shutdown, `GDriveSyncService` releases running queue items (`gdriveSyncQueueReleaseAllRunning`) and closes any open `_sharedDb` handle.
   - When Account 2 boots and has not explicitly chosen a sync target (`sync_target_explicit !== '1'`), if a writable Shared Vault already has active `gdrive-sync.db` data, Account 2 automatically attaches to it and resumes from the exact next queued item without re-scanning Google Drive or TeleVault.
3. **One-Time Migration**:
   - Legacy `accounts/<id>/shared-vaults/<chatId>/index.db` is copied to `userData/shared-vaults/<chatId>/index.db` if not already present.
   - Account-local GDrive tables/tokens are migrated to `gdrive-sync.db` on first attach if `gdrive-sync.db` is empty.
