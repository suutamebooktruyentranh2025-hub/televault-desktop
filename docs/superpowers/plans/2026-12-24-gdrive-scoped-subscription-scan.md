# Implementation Plan: Scoped Google Drive Scan for Subscribed Folders

**Spec:** `docs/superpowers/specs/2026-12-24-gdrive-scoped-subscription-scan-design.md`

1. Write design spec and plan documents.
2. Update `listFolder(folderId, opts)` in `electron/lib/gdrive/gdriveApi.js` to accept `{ signal }` and include `shortcutDetails` / `shortcutTargetId`.
3. **TDD (RED):** Write `electron/lib/gdrive/__tests__/gdriveScopedScan.test.js` covering multi-level scoped scan, exclusion of unsubscribed folders (`Danh sách 2026`), single-file subscriptions, abort handling, nested duplicate subscriptions, and `scanNow({ forceIndex: true })` scoped vs full-fallback behavior.
4. **TDD (GREEN):** Extract `persistIndexNodes` and implement `fetchScopedIndex` in `electron/lib/gdrive/gdriveCacheIndexer.js`; wire into `scanNow` and the `410` rebuild path in `electron/lib/gdrive/gdriveScanner.js`.
5. Run targeted tests, review `git diff`, and run `npm run test:all && npm run build && git status -sb`.
