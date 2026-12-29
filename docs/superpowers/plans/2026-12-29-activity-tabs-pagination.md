# Implementation Plan: Standardized Pagination for GDrive Activity Tabs

1. **Pure Pagination Helper & Unit Tests (TDD):**
   - Create `src/utils/__tests__/pagination.test.js` testing slicing, `startRow`/`endRow`, `totalPages`, empty array, and automatic clamping when `page > totalPages`.
   - Implement `src/utils/pagination.js` (`paginateItems`).
2. **Shared Footer Component:**
   - Create `src/screens/gdrive/components/GDrivePaginationFooter.jsx` reusing `SettingsSelect` and existing `gdrivePagination*` i18n keys.
3. **Wire Into Activity Tabs:**
   - Update `GDriveQueueTab.jsx`, `GDriveErrorsTab.jsx`, and `GDriveHistoryTab.jsx` to paginate via `paginateItems` and render `GDrivePaginationFooter` pinned below the scroll container.
   - Clean up unused `visibleQueueCount`, `visibleErrorsCount`, `visibleHistoryCount` state/props in `useGDriveSyncState.js` and `src/screens/gdrive/index.jsx`.
4. **Review & Verification:**
   - Run `npm run test:all` and `npm run build`, inspect `git diff`, fix any issues, and re-verify.
