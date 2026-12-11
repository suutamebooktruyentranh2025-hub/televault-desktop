# Google Drive Tab Redesign (Option A) — Implementation Plan

Date: 2026-12-11
Design Spec: `docs/superpowers/specs/2026-12-11-gdrive-workspace-redesign-design.md`

## Steps
1. Write failing tests in `src/utils/__tests__/gdriveWorkspaceState.test.js` and implement `src/utils/gdriveWorkspaceState.js` (`resolveGDriveTargetLabel`, `resolveGDriveHeaderMode`, `mapTabToWorkspace`).
2. Add symmetric `vi` and `en` keys in `src/i18n/locales.js` and verify parity.
3. Create `src/screens/gdrive/components/GDriveSettingsDrawer.jsx` and `src/screens/gdrive/components/GDriveLiveActivityStrip.jsx`.
4. Streamline `src/screens/gdrive/components/GDriveCacheSummaryBar.jsx` (default slim strip with inline Rescan Vault + Sync All Pending actions, zero emojis).
5. Refactor `src/screens/gdrive/index.jsx` to the Option A Workspace + Activity Drawer layout, preserving all existing hooks and child component props.
6. Run i18n parity audit, diff review, `npm run test:all`, and `npm run build`.
