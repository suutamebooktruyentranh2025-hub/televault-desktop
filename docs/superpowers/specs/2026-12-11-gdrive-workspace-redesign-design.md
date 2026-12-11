# Google Drive Tab Redesign (Option A — Workspace + Activity Drawer)

Date: 2026-12-11
Repository: `televault-desktop`

## 1. Problem
The current Google Drive screen (`src/screens/gdrive/index.jsx`) renders 5 top-level tabs and stacks up to 6 banners/panels simultaneously during scanning and syncing (top tab bar, error alert banner, scanning banner, live scan feed, active file sync banner, process inspector, and 4 large summary cards). This consumes over half of the vertical viewport and creates competing primary actions.

## 2. Solution: Option A — Workspace + Activity Drawer
1. **Two Primary Workspace Tabs**:
   - **Kho Drive (`cache`)**: Folder tree + file explorer with a slim default-collapsed summary strip (`GDriveCacheSummaryBar`) that still keeps inline Rescan Vault and Sync All Pending actions accessible.
   - **Hoạt động (`activity`)**: Unified Activity panel with segmented sub-filters (`Hàng đợi`, `Lỗi`, `Lịch sử`) and contextual batch actions.
2. **Unified Header (`h-9` / `36px` controls)**:
   - Left: 2 Soft-Primary active tabs (`Kho Drive`, `Hoạt động`) with crisp SVG icons and tabular count badges.
   - Right: Target Telegram Vault pill (opens Settings Drawer), optional secondary Scan button, **at most 1 solid Tier-1 Primary CTA** (driven by `resolveGDriveHeaderMode`), and a `h-9 w-9` Settings icon button.
3. **Single Slim Live Activity Strip (`GDriveLiveActivityStrip`)**:
   - Replaces the stacked scan/sync/inspector headers with one compact strip showing live phase, progress, flood wait, and a toggle button to expand/collapse the bottom inspector drawer (`GDriveLiveScanFeed` or `GDriveProcessInspector`).
4. **Slide-over Settings Drawer (`GDriveSettingsDrawer`)**:
   - Opens from the gear icon or Target Vault pill, closes on backdrop click or `Escape`, and hosts `GDriveSettingsTab` with all existing settings preserved.
5. **Strict i18n & Visual Compliance**:
   - Zero hardcoded UI strings, 100% symmetric `vi`/`en` keys in `src/i18n/locales.js`, Floating Dark Bubble tooltips on key controls, and zero emojis.
