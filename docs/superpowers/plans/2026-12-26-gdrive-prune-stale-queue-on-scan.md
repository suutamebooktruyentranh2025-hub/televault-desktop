# Prune Stale Queued Items After Google Drive Scan — Implementation Plan

1. **TDD (`electron/lib/gdrive/__tests__/staleQueuePrune.test.js`)**
   - Unit tests for `findStaleQueuedDriveFileIds` (stale pruning, preserving live/running/manual/unscanned-sub rows, NFC normalization).
   - Integration test with `GDriveSyncService.scanNow({ forceIndex: true })` and `openIndexDb`.
   - Run and confirm RED.
2. **Implement in `electron/lib/gdrive/gdriveScanner.js`**
   - Export `findStaleQueuedDriveFileIds`.
   - Track `seenDriveFileIds` and `scannedSubs` across all 4 scan branches in `scanNow()`.
   - Prune stale `queued` rows after the subscription loop finishes.
   - Re-run test and confirm GREEN.
3. **Verify & review**
   - Run `npm run build && npm run test:all`.
   - Review `git diff` for edge cases.
