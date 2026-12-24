# Implementation Plan: Fast Flat-Scan + In-Memory Subtree Filter

**Spec:** `docs/superpowers/specs/2026-12-24-gdrive-fast-scoped-filter-design.md`

1. Write design spec and plan documents.
2. **TDD (RED -> GREEN):** Add tests for `filterNodesToSubscriptions` and the `fetchScopedIndex` fast flat-filter path in `electron/lib/gdrive/__tests__/gdriveScopedScan.test.js` (keeping BFS tests via `listAllFilesFlat`-less mocks / `forceBfs`).
3. Implement `filterNodesToSubscriptions` and update `fetchScopedIndex` in `electron/lib/gdrive/gdriveCacheIndexer.js` + `useScoped` check in `electron/lib/gdrive/gdriveScanner.js`.
4. Run targeted tests, review `git diff`, and run `npm run test:all && npm run build && git status -sb`.
