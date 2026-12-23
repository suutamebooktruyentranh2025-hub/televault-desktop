# Allow Healthy Bots to Keep Uploading When Main Account Is Flood-Limited — Implementation Plan

1. Add failing tests in `electron/lib/telegram/__tests__/botUploadPool.test.js` and `electron/lib/gdrive/__tests__/syncConcurrency.test.js`.
2. Implement `hasAvailableBot(chatId)` in `botUploadPool.js`, isolate bot flood in `vaultService.js` (and bump bot attempts to `5`), and bypass main flood gate in `gdriveFileDownloader.js` when a healthy bot is available.
3. Run `npm run test:all && npm run build && git status -sb` (no commit).
