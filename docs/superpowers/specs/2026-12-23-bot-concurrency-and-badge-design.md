# Parallel Multi-Bot Concurrency & Per-Row Bot Uploader Badge — Design Spec

## Root Causes
1. **Only 1 upload stream even with 5 bots enabled**:
   - `GDriveSyncService` hardcoded `SyncThrottleController({ minConcurrency: 1, maxConcurrency: 3, scaleUpAfter: 2 })`, ignoring `max_concurrent_transfers` and starting at `1` stream.
   - `TransferQueue._effectiveMaxConcurrent()` throttled `preferBotPool` uploads to `1` whenever the main user account's `healthMonitor` was `degraded`.
2. **No visibility into which bot is uploading a file**:
   - `BotUploadPool.acquireBot()` did not expose `uploaderLabel`, so neither `VaultService` nor `GDriveQueueRow` could show `@bot_username`.

## Solution
- **Parallel concurrency**:
  - Add optional `initialConcurrency` and `setMaxConcurrency(max, { boostTo })` to `SyncThrottleController` (backward-compatible defaults).
  - Add `syncConcurrency()` on `GDriveSyncService` driven by `getDesiredConcurrency()` from `sessionHandlers.js` (respecting `max_concurrent_transfers` and enabled bot count; starts parallel immediately when bot pool has `>= 2` enabled bots).
  - Allow `preferBotPool` tasks in `TransferQueue._pump()` to run up to `this.maxConcurrent` even if the main user account is degraded.
  - Keep `GDriveSyncService` and `TransferQueue` in sync when `maxConcurrentTransfers` changes in Settings or when bot pool config changes.
- **Per-row bot badge**:
  - Expose `uploaderLabel` (`@username` or label/maskedToken) from `BotUploadPool.acquireBot()`.
  - Attach `task.metadata.uploaderLabel` in `VaultService` (and clear on fallback to main user client).
  - Pass `uploaderLabel` via `gdriveFileUploader` → `gdriveFileDownloader._noteUploadProgress` → `activeTasks` snapshot → `GDriveQueueTab` → `GDriveQueueRow` pill next to `Telegram`.
