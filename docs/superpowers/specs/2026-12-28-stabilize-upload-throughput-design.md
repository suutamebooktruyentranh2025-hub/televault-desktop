# Stabilize Google Drive → Telegram Upload Throughput

## Root Causes
1. **Double full-file disk read on parallel downloads (`>= 20 MB`)**: `gdriveApi.js` streamed the entire downloaded file for MD5 verification in `verifyDownloadedFile()` and then explicitly cleared `resultHolder.sha256 = null`, forcing `gdriveFileUploader.js` to read the whole file a second time for SHA-256 (`Kiểm tra hash...`).
2. **Slow bots favored by `BotUploadPool.acquireBot()`**: Sorting by `activeUploads || bytes24h || order` caused silently-throttled bots (low throughput without `FLOOD_WAIT`) to accumulate fewer `bytes24h` and be picked repeatedly ahead of fast bots.
3. **Bot-pool uploads polluted main-account `UploadHealthMonitor` & held slots during dead sleep**: `TransferQueue._execute()` fed `preferBotPool` progress/errors into the main user account's `healthMonitor` and waited `1.5s–5s` inter-file sleep while holding concurrency slots.
4. **Queue concurrency clamping on settings save**: `onMaxConcurrentChanged` in `sessionHandlers.js` only synced `gdriveSyncService`, leaving `TransferQueue.maxConcurrent` clamped to `settings.maxConcurrentTransfers` instead of scaling with enabled bots.

## Fixes
1. `downloadIntegrity.js` + `gdriveApi.js`: Single-pass `hashFileStream()` computing MD5 and SHA-256 together (with safe abort & `error` listener ordering), passed through `resultHolder`.
2. `botUploadPool.js` + `vaultService.js`: Track `slowCooldownUntil` and `ewmaSpeedBps`; prefer non-slow bots in `acquireBot()`, fall back to least-recently-slow if all bots are slow-cooled, and report real upload speed from `VaultService`.
3. `transferQueue.js`: Skip main-account `healthMonitor` tracking and post-upload inter-file sleep for `preferBotPool` tasks.
4. `sessionHandlers.js`: Share `syncQueueAndGDriveConcurrency()` across `onMaxConcurrentChanged` and `onBoostChanged`.
