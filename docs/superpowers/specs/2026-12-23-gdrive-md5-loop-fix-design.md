# Fix GDrive Sync Infinite Loop on Permanent Network/Integrity Failure — Design Spec

## Problem & Root Causes
When a queued Google Drive file fails with `Download md5 mismatch: expected <old>, got <actual>`, the worker logs:
```
[GDriveSyncService] Permanent fail ... (network): Download md5 mismatch: ...
```
repeatedly every 5 seconds in an infinite loop until the user manually stops and retries.

Two root causes:
1. **Infinite loop in `gdriveQueueWorker.js`**: When `shouldRetry(attempt, errorType)` returns `{ retry: false }` for `'network'` or `'timeout'`, the worker breaks out of the retry `for` loop, but the post-loop `else if (lastErrorType === 'timeout' || lastErrorType === 'network')` branch unconditionally calls `gdriveSyncQueueReleaseToQueued()` instead of `gdriveSyncQueueRemove()`.
2. **Stale queued metadata in `gdriveFileUploader.js`**: When a file is modified/overwritten on Google Drive after being queued, its queued `md5Checksum` / `size` becomes stale. Manual `retryFile()` succeeds only because it calls `api.getFile(driveFileId)` first to fetch fresh metadata.

## Evaluated Approaches

### Approach A (Selected): `permanentFail` Guard + One-Shot Metadata Refresh
1. Track `permanentFail = true` when `shouldRetry` returns `{ retry: false }` in `gdriveQueueWorker.js`; exclude `permanentFail` from the `gdriveSyncQueueReleaseToQueued` branch so exhausted `'network'`/`'timeout'` items are removed from `gdrive_sync_queue` (preserving the record in `gdrive_sync_errors`).
2. Inside `_syncFile` (`gdriveFileUploader.js`), when `api.downloadFile` throws `Download md5 mismatch` or `Download size mismatch`, call `api.getFile(driveFileId)` once. If `md5Checksum` or `size` changed on Drive, update metadata, reset `resultHolder`, and retry the download once automatically.
- **Trade-off**: Stops all infinite loops for exhausted network/timeout failures AND automatically heals stale Drive metadata without losing transient-corruption retries.

### Approach B (Rejected): Fix Only the Infinite Loop
- Stops the loop, but still needlessly fails files modified on Drive while queued.

### Approach C (Rejected): Classify `Download md5 mismatch` as `'permanent'`
- Loses automatic retry on genuine transient download corruption.
