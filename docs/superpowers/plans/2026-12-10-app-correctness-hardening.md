# App Correctness, Security & Test Integrity Hardening — Implementation Plan

Date: 2026-12-10
Design Spec: `docs/superpowers/specs/2026-12-10-app-correctness-hardening-design.md`

## Ordered Execution Steps

1. **Workstream 1 — `TelegramCoordinator.logOutTelegram` Deadlock & WAL Cleanup**
   - Write failing tests in `electron/lib/telegram/__tests__/telegramCoordinator.test.js`.
   - Fix `electron/lib/telegram/telegramCoordinator.js`: unlink `-wal`/`-shm` alongside `index.db` and call `this._shutdownInternal()` instead of `this.shutdown()` inside `logOutTelegram`.
   - Verify tests pass under `ELECTRON_RUN_AS_NODE=1`.

2. **Workstream 2 — Secure `tv-local://` Protocol & `PreviewScreen` Hygiene**
   - Write failing tests in `electron/lib/protocol/__tests__/tvLocalProtocol.test.js` and `src/utils/__tests__/localMediaUrl.test.js`.
   - Implement `electron/lib/protocol/tvLocalProtocol.js` and `src/utils/localMediaUrl.js`.
   - Wire `electron/main.js` `protocol.handle('tv-local', ...)` and update `src/screens/PreviewScreen.jsx`.
   - Verify tests pass.

3. **Workstream 3 — Shadowed `ErrorBoundary` & `useSession` Hydrate Hang**
   - Remove `src/ErrorBoundary.jsx` and its import/usage in `src/App.jsx`.
   - Harden `src/components/ErrorBoundary.jsx` (`_copyTimer` cleanup on unmount, clipboard `.catch(() => {})`).
   - Wrap `api.hydrate()` in `try/catch` in `src/hooks/useSession.js`.

4. **Workstream 4 — Session Lifecycle Serialization, Graceful Quit & Dead IPC Cleanup**
   - Add `stopBackgroundServices()`, `runLifecycle()`, and `shutdown()` in `electron/lib/ipc/sessionHandlers.js`.
   - Wire `before-quit` and `win.on('closed')` timer cleanup in `electron/main.js`.
   - Remove dead `signInGoogle` and `forceLogoutExpiredTrial` from `electron/preload.js`, and delete stale root `preload.js`.

5. **Workstream 5 — Fix Failing Tests & Wire `npm run test:all`**
   - Delete orphan `electron/lib/auth/__tests__/freeUserTier.test.js`.
   - Guard `ELECTRON_RUN_AS_NODE` in `electron/lib/db/__tests__/syncDb.test.js` and `electron/lib/sync/__tests__/localWatcher.test.js`.
   - Update `createMockClient` in `electron/lib/telegram/__tests__/scanHistory.test.js` for `openChat`.
   - Add `test:app` and update `test:all` in `package.json`.

6. **Review & Final Verification**
   - Inspect `git diff --stat` and `git diff`, fix any Critical/Important review findings.
   - Run `npm run test:all && npm run build && git status -sb`.
