# Design: Unified Vault Index Store & GDrive Sync Data Integrity (Option A)

## Root Cause Summary
Forensic analysis of the user's databases (`TeleVault Storage`, `-1004310533766`) and code revealed 5 coupled architectural weaknesses:
1. **Unprotected `_requeueOrphanManifests()` mass-wipe (`electron/lib/gdrive/gdriveScanner.js`):**
   - Never verifies `this.vault?.chatId === this._sharedDbChatId` before deleting from `gdrive_manifest`.
   - `_vaultEntries()` (`gdriveSyncService.js`) silently falls back to `this.db.getAll()` when `this.vault` or `this.vault.db` is null — and on a per-vault `gdrive-sync.db`, `files` is always empty (`0` rows), returning `[]`.
   - No circuit breaker when `vaultEntries.length === 0` or when an anomalous mass-orphan wipe (≥80% of ≥20 manifests) occurs, and raw string comparison without Unicode NFC normalization falsely flags NFD/NFC paths as orphans.
   - Result: all 22,638 synced manifest rows of `-1004310533766` were deleted and pushed back into `gdrive_sync_queue` in 2 seconds while all 22,699 files remained intact on Telegram.
2. **Split-Brain Vault Index (`accounts/<id>/index.db` vs `shared-vaults/<chatId>/index.db`):**
   - The channel creator opened their primary vault index in `accounts/<id>/index.db` while shared admins opened the same Telegram channel in `shared-vaults/<chatId>/index.db`, causing metadata drift (`folder_tags`, `mtime`, stale listings).
3. **Boot Order & Target-Switch Races:**
   - `TelegramCoordinator._syncVault()` set `syncComplete = true` and emitted `onChange()` *before* `SharedVaultManager.discover()` finished, starting `GDriveSyncService` prematurely.
   - `startPolling()`, `scanNow()`, `rescanSyncTargetVault()`, and `gdrive:reconcileExisting` only awaited `_syncTargetReady`, not `waitForSyncTarget()` (`_targetSwitch`).
4. **Slow & Path-Buggy `reconcileExistingVaultFiles()`:**
   - Compared `node.drivePath` (`'/Danh sách 2025/...'`) against `sub.drivePath` (`'Danh sách 2025'`) without normalizing leading `/` or Unicode NFC, did not reconcile queue items missing from `gdrive_cache_nodes`, and ran ~68,000 individual autocommit SQLite writes without a transaction.
   - No automatic non-destructive self-healing when `gdrive_manifest` is empty (`0`) while `vault.db` already contains matching files.

## Architecture & Key Changes (Option A)

### 1. Single Source of Truth per `vaultChatId` (`electron/lib/vault/vaultIndexStore.js` + `TelegramCoordinator` + `SyncService`)
- Every Telegram vault channel uses `<rootUserDataPath>/shared-vaults/<chatId>/index.db` as its single authoritative file/tag/journal index whether opened as Primary Owned Vault, Secondary Owned Vault, or Shared Vault.
- `accounts/<accountId>/index.db` remains the account-local DB (user settings, `vault_chat_id`, `sync_target_chat_id`, `sync_config`, `sync_manifest`).
- New `electron/lib/vault/vaultIndexStore.js`:
  - `getSharedVaultIndexDbPath(rootUserDataPath, chatId)` with safe-integer validation.
  - `migratePrimaryVaultIndexToShared(accountDb, sharedVaultDb, chatId)`: idempotent, transactional migration/merge (preserves newer `message_id`s, unions `folder_tags`, updates `last_message_id = max`, migrates pending `journal`/`transfers` if shared DB has none). Also re-runs if `sharedVaultDb.countEntries() === 0 && accountDb.countEntries() > 0` (backup restore safety).
- `TelegramCoordinator`:
  - When `this.rootUserDataPath && this.rootUserDataPath !== this.userDataPath`, opens `this.primaryVaultDb` at `shared-vaults/<primaryChatId>/index.db`, runs `migratePrimaryVaultIndexToShared`, and binds `ChannelService` and `VaultService` to `this.primaryVaultDb`.
  - `getActiveVaultDb()` returns `this._activeOwnedVault?.db || this.primaryVaultDb || this.db`.
  - Closes `this.primaryVaultDb` (when distinct from `this.db`) cleanly in `_teardownSessionServices()` and `_shutdownInternal()`.
- `SyncService`: reads vault entries via `(this.vault?.db || this.db).getAll()` instead of `this.db.getAll()`.

### 2. Strict `Vault ↔ GDrive DB` Alignment & Orphan Circuit Breaker
- `GDriveSyncService`:
  - `_isVaultAlignedWithActiveDb()`: when `this._sharedDb` is active, requires `this.vault?.db` AND `this.vault?.chatId != null` AND `String(this.vault.chatId) === String(this._sharedDbChatId)`.
  - `_vaultEntries()`: when `this._sharedDb` is active, NEVER falls back to `this.db.getAll()` (which is `gdrive-sync.db` with 0 `files`). Returns `null` if misaligned/unavailable (callers treat `null` as unavailable, never as an empty vault).
  - `_switchActiveDb(targetChatId, nextVault)`: throws if `!nextVault` or if `effectiveChatId && nextVault.chatId != null && String(nextVault.chatId) !== String(effectiveChatId)`.
  - `_applySavedSyncTarget()`: never passes `null` into `_switchActiveDb`; if personal vault is unavailable during fallback, sets `lastError` without corrupting `this.vault`.
- `gdriveScanner.js`:
  - `_requeueOrphanManifests({ allowMassRequeue = false } = {})`:
    - Aborts (`return 0`) if `_isVaultAlignedWithActiveDb()` is false or `_vaultEntries()` returns `null`.
    - Normalizes both vault paths and `manifest.vaultPath` with Unicode NFC (`nfcPath`).
    - Circuit breaker: if `vaultPaths.size === 0` while `manifests.length >= 5` (and `!allowMassRequeue`), skips and logs warning.
    - Mass-wipe guard: if `manifests.length >= 20` and `orphans.length / manifests.length >= 0.8` (and `!allowMassRequeue`), refuses mass wipe and logs warning.
    - Wraps all manifest deletes and queue inserts in a single `gdriveTransaction` for atomicity and speed.

### 3. Clean Boot Order & Target-Switch Serialization
- `TelegramCoordinator._syncVault()`: constructs `SharedVaultManager` and awaits `this.sharedVaults.discover()` *before* setting `this.syncComplete = true` and emitting `this.onChange()` (wrapped in try/catch so discovery errors never block boot).
- `startPolling()`, `scanNow()`, `rescanSyncTargetVault()`, and `gdrive:reconcileExisting` await `this.waitForSyncTarget?.() ?? this._syncTargetReady`.

### 4. Fast Transactional `reconcileExistingVaultFiles()` & Automatic Self-Healing
- Verifies `_isVaultAlignedWithActiveDb()` first.
- Normalizes `sub.drivePath` (checking cached folder node path + leading/trailing `/`) and compares with Unicode NFC (`nfcPath`).
- Reconciles BOTH `gdriveCacheNodesUnlinkedFiles` AND any remaining `gdriveSyncQueueGetAll` entries (recovering items even if missing from `gdrive_cache_nodes`).
- Wraps all `gdriveManifestUpsert`, `gdriveSyncQueueRemove`, and `gdriveSyncErrorRemove` calls in a single `this.db.gdriveTransaction(...)`.
- Refreshes `this.syncedCount` and `this.pendingCount` directly from DB counts.
- **Auto Self-Heal on Attach:** inside `_switchActiveDb`, when `this._sharedDb` is active and `this.syncedCount === 0` while `(this.pendingCount > 0 || gdriveCacheNodesCount() > 0)` and the aligned vault DB has `> 0` files, automatically triggers `reconcileExistingVaultFiles()` so wiped manifests (like H Ng's `TeleVault Storage` right now) self-heal in <1s on next launch without re-uploading any files.
