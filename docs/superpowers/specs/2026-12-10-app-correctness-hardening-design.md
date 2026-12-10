# App Correctness, Security & Test Integrity Hardening — Design Spec

Date: 2026-12-10
Repository: `televault-desktop`

## 1. Context & Problem Statement

An audit of `televault-desktop` uncovered several correctness, security, lifecycle, and test-integrity issues:

1. **Deadlock & Leftover WAL Files on Telegram Logout (`electron/lib/telegram/telegramCoordinator.js`)**:
   - `logOutTelegram(creds)` runs inside `this._enqueue(...)` on `this._lifecycle`. When `creds` is missing, it calls `await this.shutdown()`, which re-enqueues `_shutdownInternal()` onto `this._lifecycle` — causing a permanent self-deadlock.
   - `logOutTelegram` also unlinks `index.db` without removing `index.db-wal` and `index.db-shm`, leaving stale SQLite WAL state behind.
2. **Unsafe `tv-local://` Protocol & `PreviewScreen` Async Hygiene (`electron/main.js`, `src/screens/PreviewScreen.jsx`)**:
   - `protocol.handle('tv-local', ...)` naively slices `'tv-local://'.length` and prepends `'file://'`, which breaks paths containing `#`, `?`, `%`, or spaces, and lacks path-containment checks against arbitrary local filesystem reads.
   - `PreviewScreen.jsx` does not reset `localPath`/`text`/`error` when `file.messageId` changes, lacks a cancellation check after `readFileText`, and ignores `textResult.ok === false`.
3. **Shadowed `ErrorBoundary` & `useSession` Hydrate Hang (`src/App.jsx`, `src/ErrorBoundary.jsx`, `src/components/ErrorBoundary.jsx`, `src/hooks/useSession.js`)**:
   - `src/App.jsx` imports the bare legacy `src/ErrorBoundary.jsx`, shadowing the i18n-aware `src/components/ErrorBoundary.jsx` in `src/main.jsx`.
   - `src/components/ErrorBoundary.jsx` does not clear its copy timer on unmount or guard clipboard rejection.
   - `useSession.js` calls `await api.hydrate()` without `try/catch`, leaving the app stuck on `BootScreen` if the IPC call rejects.
4. **Session Service Lifecycle Races, Missing App Quit Shutdown, & Dead IPCs (`electron/lib/ipc/sessionHandlers.js`, `electron/main.js`, `electron/preload.js`, root `preload.js`)**:
   - `onChange` and `onSyncReady` in `sessionHandlers.js` run unserialized async blocks that can race and double-start `syncService`/`gdriveSyncService`.
   - `session:resetTelegramApi` does not stop background services before shutting down Telegram.
   - `electron/main.js` does not invoke session/TDLib shutdown on `before-quit`, nor clear `retryTimer` on window close.
   - `electron/preload.js` exposes two dead IPC methods (`signInGoogle`, `forceLogoutExpiredTrial`) with no `ipcMain.handle` counterparts, and a stale root `preload.js` exists alongside `electron/preload.js`.
5. **Failing & Disconnected Test Suite (`package.json` & `__tests__/`)**:
   - `npm run test:all` only runs `@televault/core` (59 tests), leaving ~348 `src/` and `electron/` tests unexecuted in CI/local runs.
   - 4 test files currently fail under `ELECTRON_RUN_AS_NODE=1`:
     - `electron/lib/auth/__tests__/freeUserTier.test.js` (orphan test for deleted module).
     - `electron/lib/db/__tests__/syncDb.test.js` and `electron/lib/sync/__tests__/localWatcher.test.js` (call `require('electron').app.quit()` even under `ELECTRON_RUN_AS_NODE=1`).
     - `electron/lib/telegram/__tests__/scanHistory.test.js` (mock client rejects `openChat` added to `scanHistory`).

## 2. Evaluated Options

- **Option A — Minimal Test-Only Fix**: Only patch the 4 failing test files and wire `test:all`. Leaves real runtime deadlock, protocol path-traversal/encoding bugs, shadowed `ErrorBoundary`, and shutdown races intact.
- **Option B — Focused Correctness, Security & Test Integrity Hardening (Selected)**: Fix all 5 concrete correctness/security/lifecycle/test issues cleanly with TDD, without speculative refactoring of unrelated subsystems. Highest impact with minimal blast radius.
- **Option C — Full Architectural Rewrite of Session & Sync Services**: Rewrite `sessionHandlers.js` and `TelegramCoordinator` into a state-machine class hierarchy. High regression risk for little extra correctness gain over Option B.

## 3. Architecture & Workstreams (Option B)

1. **Workstream 1**: Fix `TelegramCoordinator.logOutTelegram` deadlock (`_shutdownInternal()` instead of `shutdown()`) and unlink `-wal`/`-shm` files.
2. **Workstream 2**: Extract `electron/lib/protocol/tvLocalProtocol.js` (`resolveTvLocalFilePath`) with `realpathSync` + `path.relative` containment checks against `[app.getPath('userData'), os.tmpdir()]`, add `src/utils/localMediaUrl.js` (`toTvLocalUrl`), and harden `PreviewScreen.jsx`.
3. **Workstream 3**: Remove `src/ErrorBoundary.jsx`, unwrap redundant boundary in `src/App.jsx`, harden `src/components/ErrorBoundary.jsx` timer/clipboard cleanup, and add `try/catch` to `useSession.js` hydrate.
4. **Workstream 4**: Serialize `sessionHandlers.js` service lifecycle, add `shutdown()` wired to `app.on('before-quit')` in `electron/main.js`, clear `retryTimer` on `win.on('closed')`, remove dead IPCs from `electron/preload.js`, and remove stale root `preload.js`.
5. **Workstream 5**: Remove orphan `freeUserTier.test.js`, guard `app.quit()` in `syncDb.test.js` & `localWatcher.test.js`, update `scanHistory.test.js` mock for `openChat`, and wire `test:app` into `npm run test:all`.
