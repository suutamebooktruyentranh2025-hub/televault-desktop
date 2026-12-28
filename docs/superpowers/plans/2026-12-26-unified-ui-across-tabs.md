# Unified UI Across All 7 Tabs — Implementation Plan

1. **Phase 1 — Design Tokens & Shared Primitives (TDD)**
   - Add unit tests in `src/utils/__tests__/workspaceUi.test.js` (RED) and implement `src/utils/workspaceUi.js` (GREEN).
   - Add `--gd-primary-soft`, `--gd-primary-soft-border`, `--gd-danger-soft`, `--gd-danger-soft-border`, `.tv-focus-ring`, thin theme-aware scrollbars, `@layer base` pointer cursor rules, and aligned `.gd-dashboard-*` radii/padding in `src/index.css`.
   - Create `src/components/WorkspaceSubHeader.jsx` and `src/components/BulkSelectionStrip.jsx`.
2. **Phase 2 — Redesign Versions & Duplicates Screens**
   - `src/screens/VersionsScreen.jsx`: Workspace Canvas layout, `WorkspaceSubHeader` filter bar (`h-9 rounded-xl`), Card Table with sticky `<thead>`, `.gd-row-checkbox`, `BulkSelectionStrip`, 2-line path split, and expandable SHA-256 detail panel.
   - `src/screens/DuplicatesScreen.jsx`: Workspace Canvas layout, `WorkspaceSubHeader` (`h-9 rounded-xl` uniform, SVG sort direction + `TooltipButton`), `BulkSelectionStrip` with Semantic Danger batch delete, Tier-2 Soft Primary `Giữ bản này`, `TooltipButton` row actions, and no `hover:underline`.
3. **Phase 3 — Unify Dashboard, GDrive, Transfers, Settings & TopBar Controls**
   - `src/screens/DashboardScreen.jsx`: Tier-2 Soft Primary segmented toggles (`rounded-xl`) and `applyConditionalTruncationTitle`.
   - `src/screens/SettingsScreen.jsx`: `WorkspaceSubHeader` + `getSubTabButtonClass` (`rounded-xl`).
   - `src/screens/TransferScreen.jsx`: `WorkspaceSubHeader`, `.tv-focus-ring`, `TooltipButton` (removing local `FloatingTooltip`).
   - `src/screens/gdrive/index.jsx` & `GDriveSettingsTab.jsx`: `getSubTabButtonClass` (`rounded-xl`), `TooltipButton` (removing local `FloatingTooltip`), SVG section icons replacing emojis.
   - `VaultShell.jsx`, `DriveTopBar.jsx`, `BrowseScopeDropdown.jsx`, `TagSelectDropdown.jsx`, `ViewModeToggle.jsx`: Uniform `h-9 rounded-xl` utility buttons.
4. **Phase 4 — Verification & Code Review**
   - Add any new symmetric `vi`/`en` i18n keys (e.g., `versionsDetails`) and verify 100% locale parity.
   - Run `npm run build && npm run test:all` and inspect `git diff`.
