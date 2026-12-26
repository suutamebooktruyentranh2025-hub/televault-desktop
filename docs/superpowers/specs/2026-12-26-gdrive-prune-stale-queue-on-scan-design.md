# Prune Stale Queued Items After Google Drive Scan

## Root Cause
When a user deletes or replaces a folder on Google Drive and runs **Quét ngay** (`scanNow({ forceIndex: true })`), `gdriveCacheIndexer.js` clears and rebuilds `gdrive_cache_nodes` cleanly, so the cache reflects the new folder structure. However, `gdrive_sync_queue` retains older `queued` rows from previous scans that no longer exist on Google Drive (observed 19/37 stale rows in `gdrive-sync.db`, e.g. `Kachou Shima Kousaku/Shounen no Abyss (CBZ)/Shounen no Abyss T01..T18.cbz`).

## Design
Add a pure helper `findStaleQueuedDriveFileIds({ queuedItems, scannedSubs, seenDriveFileIds })` in `electron/lib/gdrive/gdriveScanner.js`:
- Tracks `seenDriveFileIds` across all enabled subscriptions scanned during `scanNow()`.
- Tracks `scannedSubs` containing only subscriptions that finished scanning without error (so a failed single-file `getFile` never prunes that subscription).
- After the subscription loop completes, checks `gdriveSyncQueueGetAll()`:
  - Only considers rows with `status === 'queued'` (never touches `running` rows).
  - Only considers rows whose NFC-normalized `vaultPath` belongs to a subscription in `scannedSubs` (`vaultPath === subVaultPath` or `sub.isFolder && vaultPath.startsWith(subVaultPath)`).
  - Never touches manually queued rows outside scanned subscriptions (e.g., `/GoogleDrive/...`).
  - Marks rows for removal when `!seenDriveFileIds.has(driveFileId)`.
- Removes stale IDs with `gdriveSyncQueueRemoveBatch(staleIds)` (falling back to `gdriveSyncQueueRemove`), updates `this.pendingCount`, and calls `this.onChange?.()`.
