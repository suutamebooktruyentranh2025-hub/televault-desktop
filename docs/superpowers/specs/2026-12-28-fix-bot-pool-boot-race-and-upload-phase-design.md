# Fix Bot Pool Boot Race, Upload Phase Transition, and HTTPS Socket Cap

Date: 2026-12-28

## Root Causes

1. **Bot boot race in `BotUploadPool.acquireBot` (`electron/lib/telegram/botUploadPool.js`)**:
   - `onSyncReady` calls `void botUploadPool.syncClients()`, which synchronously inserts `{ ready: false, status: 'starting', bootPromise }` entries into `this._workers` for all enabled bots.
   - `acquireBot()` only awaited `bots.filter((b) => !this._workers.has(b.id))` (`unbooted`), which is empty while `syncClients()` is authenticating bots.
   - When the first bot finishes booting before the remaining bots, all concurrent uploads see only that single ready bot and stack onto it (`activeUploads > 1`). TDLib serializes large uploads per client, so one file uploads while others wait inside that bot's queue until it completes.

2. **Startup ordering race in `electron/lib/ipc/sessionHandlers.js`**:
   - `telegramCoordinator` triggers `this.onChange()` (which calls `ensureBackgroundServicesStarted()` and starts `GDriveSyncService`) before `this.onSyncReady()` raises `telegram.queue.maxConcurrent` and calls `botUploadPool.syncClients()`.

3. **Stale UI phase & missing upload speed in `electron/lib/gdrive/gdriveFileUploader.js`**:
   - After `downloadFile()` completes with `resultHolder.sha256` populated, `_noteHashProgress` is skipped and `_noteUploadProgress` only runs once `pending_upload.task.onProgress` fires (first TDLib `updateFile`). Tasks waiting in `TransferQueue` or waiting on `sendMessage` remain stuck in `phase: 'download'` (`Drive 100%` / `Chờ tải xong Drive`).
   - `gdriveFileUploader.js` reads `pending_upload.task.speedBps`, which does not exist on `TransferTask` (the live speed comes from `pending_upload.task.speedTracker.getSnapshot().speedBps`).

4. **HTTPS socket cap in `electron/lib/gdrive/gdriveApi.js`**:
   - `sharedHttpsAgent` uses `maxSockets: 16`, whereas 8 concurrent workers with 4 parallel chunks each can use up to 32 sockets.

## Design

- **`electron/lib/telegram/botUploadPool.js` (`acquireBot`)**:
  - Kick off `_bootWorker(b)` for enabled, non-excluded bots not yet in `this._workers` without blocking when an idle ready bot is already available.
  - Collect eligible ready candidates (`worker.ready && worker.client && worker.cooldownUntil <= now && !worker.inaccessibleChats.has(numericId)`).
  - While no idle ready candidate (`activeUploads === 0`) exists, wait on `Promise.race` of pending `bootPromise` instances from enabled, non-excluded booting workers (tracking waited promises in a `Set` to guarantee termination) and re-evaluate immediately when any bot finishes booting.
  - Preserve existing candidate sort order (`activeUploads`, `isSlow`, `slowCooldownUntil`, `bytes24h`, `order`) and `ensureChatResolved` retry behavior.
- **`electron/lib/ipc/sessionHandlers.js`**:
  - In `ensureBackgroundServicesStarted()`, call `syncQueueAndGDriveConcurrency()` and trigger `botUploadPool.syncClients()` (if enabled) before creating/starting `gdriveSyncService`.
  - In `onSyncReady()`, reuse `syncQueueAndGDriveConcurrency()` instead of duplicating `telegram.queue.setMaxConcurrent(...)`.
- **`electron/lib/gdrive/gdriveFileUploader.js`**:
  - Immediately after attaching `active_unsubscribe` for a queued upload task, call `this._noteUploadProgress(0, 0, workerId, uploaderLabel, uploaderType)` so the worker transitions out of `'download'` immediately.
  - Inside `onProgress`, read upload speed from `task.speedBps` or fallback to `task.speedTracker?.getSnapshot?.().speedBps || 0`.
- **`electron/lib/gdrive/gdriveApi.js`**:
  - Increase `sharedHttpsAgent` to `maxSockets: 32, maxFreeSockets: 16`.

## Verification

- Unit tests in `electron/lib/telegram/__tests__/botUploadPool.test.js` covering:
  - Concurrent `acquireBot` while Bot 2 is still booting assigns Bot 1 first and waits for Bot 2 instead of stacking on busy Bot 1.
  - When Bot 2 fails to boot while Bot 1 is busy, the waiting `acquireBot` falls back cleanly to Bot 1.
- Unit test in `electron/lib/gdrive/__tests__/uploadPhaseTransition.test.js` covering:
  - Transition to `phase: 'upload'` (`downloadProgress: 1`, `uploadProgress: 0`, `speedBps: 0`) before `task.onProgress` fires when `resultHolder.sha256` is present.
  - Reading `speedBps` from `task.speedTracker.getSnapshot().speedBps` inside `task.onProgress`.
- Full check: `npm run build && npm run test:all`.
