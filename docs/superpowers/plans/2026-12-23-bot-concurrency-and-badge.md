# Parallel Multi-Bot Concurrency & Per-Row Bot Uploader Badge — Implementation Plan

1. **Tests (RED)**:
   - Update `electron/lib/telegram/__tests__/botUploadPool.test.js` for `uploaderLabel` on lease and fallback clear.
   - Update `electron/lib/telegram/__tests__/uploadHealthMonitor.test.js` for `preferBotPool` bypassing degraded user concurrency.
   - Create `electron/lib/gdrive/__tests__/syncConcurrency.test.js` for `SyncThrottleController.setMaxConcurrency` / `initialConcurrency` and `uploaderLabel` in `getProgressSnapshot().activeTasks`.
2. **Backend (GREEN)**:
   - `botUploadPool.js`, `vaultService.js`, `transferQueue.js`, `syncThrottleController.js`, `gdriveSyncService.js`, `gdriveFileDownloader.js`, `gdriveFileUploader.js`, `sessionHandlers.js`, `transferHandlers.js`.
3. **Frontend**:
   - Pass `uploaderLabel` in `GDriveQueueTab.jsx` and render pill in `GDriveQueueRow.jsx` (updating `memo` comparator).
4. **Verification**:
   - `npm run test:all && npm run build && git status -sb` (no commit).
