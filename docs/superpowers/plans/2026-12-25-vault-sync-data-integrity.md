# Implementation Plan: Unified Vault Index Store & GDrive Sync Data Integrity (Option A)

## Step 1: Unified Vault Index Store Helper (TDD)
- Create `electron/lib/vault/vaultIndexStore.js` with `getSharedVaultIndexDbPath` and `migratePrimaryVaultIndexToShared`.
- Create `electron/lib/vault/__tests__/vaultIndexStore.test.js` covering:
  - Safe integer chatId validation (rejecting traversal/0/NaN).
  - Full one-time migration into empty shared DB (`files`, `file_tags`, `folder_tags`, `last_message_id`, `journal`, `transfers`).
  - Non-destructive merge into an existing shared DB (preserves newer entries, unions `folder_tags`, takes `max(last_message_id)`).
  - Re-migration safety if shared DB is empty after backup restore even when flag was set.

## Step 2: TelegramCoordinator Single Source of Truth + Boot Order + SyncService Fix (TDD)
- Update `electron/lib/telegram/telegramCoordinator.js`:
  - Add `this.primaryVaultDb = null`.
  - In `_syncVault()`: open `shared-vaults/<chatId>/index.db` via `vaultIndexStore` when `rootUserDataPath !== userDataPath`, migrate once, pass `primaryVaultDb` to `ChannelService` and `VaultService`, update `getActiveVaultDb()`, close cleanly in teardown/shutdown.
  - Move `SharedVaultManager` creation + `await discover()` BEFORE `this.syncComplete = true; this.onChange();`.
- Update `electron/lib/sync/syncService.js`: read vault entries from `(this.vault?.db || this.db).getAll()`.
- Update/add tests in `electron/lib/telegram/__tests__/ownedVaultSwitching.test.js` and `electron/lib/telegram/__tests__/telegramCoordinator.test.js`.

## Step 3: Ironclad GDrive Sync Alignment, Orphan Circuit Breaker & Fast Auto-Reconcile (TDD)
- Update `electron/lib/gdrive/gdriveSyncService.js`:
  - Add `_isVaultAlignedWithActiveDb()` and harden `_vaultEntries()` (never fall back to `this.db.getAll()` when `this._sharedDb` is active; return `null` when misaligned).
  - Guard `_switchActiveDb` against null `nextVault` or mismatched `nextVault.chatId`.
  - Guard `_applySavedSyncTarget` fallback when `getPersonalVault()` returns null.
  - Upgrade `reconcileExistingVaultFiles()`: alignment check, normalized `sub.drivePath` with leading `/`, NFC comparison, reconcile both `unlinkedNodes` and remaining `syncQueue` items, single `gdriveTransaction`, accurate count refresh from DB.
  - Trigger automatic self-healing `reconcileExistingVaultFiles()` in `_switchActiveDb` when `this._sharedDb && this.syncedCount === 0` and queue/cache is non-empty and vault has entries.
- Update `electron/lib/gdrive/gdriveScanner.js`:
  - Await `this.waitForSyncTarget?.() ?? this._syncTargetReady` in `startPolling`, `scanNow`, `rescanSyncTargetVault`.
  - Upgrade `_requeueOrphanManifests()`: alignment check, NFC path normalization, empty-vault & mass-wipe circuit breakers, single `gdriveTransaction`.
- Update `electron/lib/ipc/gdriveHandlers.js`: await `svc.waitForSyncTarget?.()` and immediate `broadcastGDriveChanged(true)` in `gdrive:reconcileExisting`.
- Add comprehensive TDD tests in `electron/lib/gdrive/__tests__/vaultSyncIntegrity.test.js`.

## Step 4: Verification, Structured Code Review, Auto-Fix & Final Verification
- Run `npm run test:all && npm run build`.
- Dispatch Senior Code Reviewer subagent (`requesting-code-review`), fix all Critical & Important issues + add regression tests, and run final chained verification.
