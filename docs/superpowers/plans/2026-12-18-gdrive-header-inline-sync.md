# Implementation Plan: Inline GDrive Sync/Scan Status in Top Header

1. **Test helper & unit test (TDD)**:
   - Extract a small pure helper `resolveGDriveHeaderSlotTarget(doc, isConnected)` or `getActivityStripVariantClass(inlineHeader)` in `src/utils/gdriveWorkspaceState.js` and add unit tests in `src/utils/__tests__/gdriveWorkspaceState.test.js` covering inline header class/state behavior.
2. **Update `DriveTopBar.jsx` & `VaultShell.jsx`**:
   - Allow `leftContent` in `DriveTopBar` to expand when `showSearch` is false and `centerContent` is not provided, so the inline status pill next to `Google Drive` isn't artificially capped at `max-w-[55%]`.
   - Add `<div id="tv-gdrive-header-slot" ... />` next to `Google Drive` in `VaultShell.jsx` when `navigation.section === 'gdrive'`.
3. **Update `GDriveLiveActivityStrip.jsx` & `src/screens/gdrive/index.jsx`**:
   - Add `inlineHeader` styling to `GDriveLiveActivityStrip.jsx` (compact pill, no outer `border-b`).
   - Portal `GDriveLiveActivityStrip` into `#tv-gdrive-header-slot` when available, with fallback to in-place rendering.
4. **Code Review & Verification**:
   - Inspect `git diff`, fix any Critical/Important issues, and run `npm run build && npm run test:app`.
