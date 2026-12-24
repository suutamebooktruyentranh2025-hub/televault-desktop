# Implementation Plan: Fix Missing Subscribed Folder After Scoped Scan

**Spec:** `docs/superpowers/specs/2026-12-24-gdrive-scoped-scan-missing-folder-fix-design.md`

1. Write design spec and plan documents.
2. **TDD (RED):** Add 4 tests to `electron/lib/gdrive/__tests__/gdriveScopedScan.test.js` covering root folder shortcuts (`isFolder: true` and `false`), nested folder shortcuts, transient `listFolder` retry, and `gdriveCacheFolderTree` keeping subscribed 0-file root folders visible when `hideIgnored: true`.
3. **TDD (GREEN):** Update `electron/lib/gdrive/gdriveApi.js`, `electron/lib/gdrive/gdriveCacheIndexer.js`, and `electron/lib/db/indexDb.js`.
4. Run targeted tests, review `git diff`, and run `npm run test:all && npm run build && git status -sb`.
