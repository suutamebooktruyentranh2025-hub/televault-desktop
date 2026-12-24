# Implementation Plan: Google Drive Activity Selected-Row Deletion

**Spec:** `docs/superpowers/specs/2026-12-24-gdrive-selected-row-delete-design.md`

1. Write design spec and plan documents.
2. **TDD (RED -> GREEN):** Create `src/utils/__tests__/gdriveSelection.test.js` and implement `src/utils/gdriveSelection.js`.
3. **TDD (RED -> GREEN):** Create `electron/lib/db/__tests__/gdriveBatchDelete.test.js`, implement `deleteByIdChunks` + batch delete methods in `electron/lib/db/indexDb.js`, update `electron/lib/ipc/gdriveHandlers.js`, and expose `removeErrorsBatch` / `removeHistoryBatch` in `electron/preload.js`.
4. Add symmetric `vi` and `en` i18n keys in `src/i18n/locales.js`.
5. Update `src/screens/gdrive/useGDriveSyncState.js` to reconcile selections and provide `deletingSelected` + batch delete handlers.
6. Update `src/screens/gdrive/index.jsx`, `GDriveQueueTab.jsx`, `GDriveQueueRow.jsx`, `GDriveErrorsTab.jsx`, and `GDriveHistoryTab.jsx` to use the unified contextual action bar and clean sticky table headers.
7. Run `npm run test:all && npm run build`, review `git diff` against spec/rules, fix any Critical/Important issues, and run final verification.
