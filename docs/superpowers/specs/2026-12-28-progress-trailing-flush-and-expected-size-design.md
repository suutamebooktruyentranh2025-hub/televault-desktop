# Trailing-Flush Progress Throttle & TDLib `expected_size` Fallback

Date: 2026-12-28

## Root Causes

1. **Drop-style shared throttle in `_notifyProgress()` (`electron/lib/gdrive/gdriveFileDownloader.js`)**:
   - All GDrive workers share a single `_lastProgressNotifyAt` with a 200ms threshold. Updates arriving within 200ms are silently dropped with no trailing flush.
   - When a parallel Drive download emits frequent progress events, Telegram upload progress ticks from other workers can fall inside that window and get dropped, causing the UI to sit on stale percentages (e.g. 20% / 30%) until upload completes.

2. **Missing `expected_size` fallback in `_awaitUploadComplete` (`electron/lib/vault/vaultService.js`)**:
   - `updateFile` progress computation only reads `Number(file.size) || 0`. When TDLib reports `file.size === 0` with `file.expected_size > 0` during upload, progress updates are skipped.

## Design

- **`electron/lib/gdrive/gdriveFileDownloader.js`**:
  - Add `_clearProgressNotifyTimer()` helper.
  - Convert `_notifyProgress()` to a leading + trailing 200ms throttle using `_progressNotifyTimer` (with `.unref?.()` and `this._disposed` guard).
- **`electron/lib/gdrive/gdriveSyncService.js`**:
  - Initialize `this._progressNotifyTimer = null` alongside `this._lastProgressNotifyAt`.
  - Clear the timer via `this._clearProgressNotifyTimer?.()` in `disconnect()` and `dispose()`.
- **`electron/lib/vault/vaultService.js`**:
  - In `_awaitUploadComplete` (`case 'updateFile'`), compute `const size = Number(file.size) || Number(file.expected_size) || 0;`.

## Verification

- Unit tests in `electron/lib/gdrive/__tests__/progressNotify.test.js` covering trailing flush emission and timer cleanup on `dispose()` / `_clearProgressNotifyTimer()`.
- Unit test in `electron/lib/vault/__tests__/enqueueUpload.test.js` covering `file.expected_size` fallback when `file.size` is `0`.
- Full check: `npm run build && npm run test:all`.
