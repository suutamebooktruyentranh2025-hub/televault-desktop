# Stabilize Upload Throughput — Implementation Plan

1. **TDD Fix #1**: Add single-pass MD5+SHA-256 tests to `downloadIntegrity.test.js` (RED) → implement `hashFileStream` in `downloadIntegrity.js` and pass `resultHolder`/`signal` in `gdriveApi.js` (GREEN).
2. **TDD Fix #2**: Add slow-bot cooldown & fallback tests to `botUploadPool.test.js` (RED) → implement slow-bot tracking in `botUploadPool.js` and pass upload speed from `vaultService.js` (GREEN).
3. **TDD Fix #3**: Add `preferBotPool` isolation test to `uploadHealthMonitor.test.js` (RED) → skip main-account `healthMonitor` & inter-file sleep for `preferBotPool` in `transferQueue.js` (GREEN).
4. **Fix #4**: Extract and reuse `syncQueueAndGDriveConcurrency()` in `sessionHandlers.js`.
5. **Verify**: Run `npm run build && npm run test:all` and inspect `git diff`.
