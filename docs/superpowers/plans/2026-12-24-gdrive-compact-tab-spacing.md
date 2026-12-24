# Implementation Plan: Compact Vertical Spacing in Google Drive Tabs

**Spec:** `docs/superpowers/specs/2026-12-24-gdrive-compact-tab-spacing-design.md`

1. Write spec and plan documents.
2. Tighten vertical padding in:
   - `src/screens/gdrive/index.jsx`
   - `src/screens/gdrive/components/GDriveCacheSummaryBar.jsx`
   - `src/screens/gdrive/components/GDriveFolderDetail.jsx`
   - `src/screens/gdrive/tabs/GDriveQueueTab.jsx`
   - `src/screens/gdrive/tabs/GDriveErrorsTab.jsx`
   - `src/screens/gdrive/tabs/GDriveHistoryTab.jsx`
3. Inspect `git diff` and run `npm run test:all && npm run build && git status -sb`.
