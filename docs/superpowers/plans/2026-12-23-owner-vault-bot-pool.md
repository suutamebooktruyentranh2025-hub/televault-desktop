# Enable Bot Upload Pool on Owner Vaults & Even Parallel Bot Distribution — Implementation Plan

1. Add failing tests in `electron/lib/telegram/__tests__/botUploadPool.test.js` and `electron/lib/gdrive/__tests__/syncConcurrency.test.js`.
2. Implement backend changes in `vaultService.js`, `botUploadPool.js`, `sharedVaultManager.js`, `telegramCoordinator.js`, `sessionHandlers.js`, `uploadBoostHandlers.js`, `gdriveFileDownloader.js`, `gdriveFileUploader.js`, `gdriveSyncService.js`.
3. Update `GDriveQueueTab.jsx` and `GDriveQueueRow.jsx` to render both bot and main account badges.
4. Run `npm run test:all && npm run build && git status -sb` (no commit).
