# Design Spec: Single Stop Scan Button & Redesigned Live Discovery Feed

**Date:** 2026-12-24  
**Scope:** `src/screens/gdrive/components/GDriveLiveActivityStrip.jsx`, `src/screens/gdrive/components/GDriveLiveScanFeed.jsx`, `src/screens/gdrive/index.jsx`, `src/utils/gdriveWorkspaceState.js`

## Problem Statement

1. **Duplicate "Dừng quét" button:** While scanning Google Drive, `Dừng quét` appears twice simultaneously — once inside the Workspace Header (`index.jsx` when `headerMode === 'stop-scan'`) and again inside the top-bar status pill (`GDriveLiveActivityStrip.jsx`).
2. **Dated Live Scan Discovery Feed:** `GDriveLiveScanFeed.jsx` uses raw emoji icons (`📁`, `📦`, `🔍`, `✕`), a full-bleed `shadow-inner` banner misaligned with the rounded workspace card below, a noisy 6-column table repeating identical `"Đã phát hiện"` badges on every row, and unconditional `title` / raw `focus:outline-none` styling.

## Selected Approach

### 1. Single Stop Scan Control
- Remove the duplicate `Dừng quét` button and `onAbortScan` prop from `GDriveLiveActivityStrip.jsx` (and remove `onAbortScan={handleAbortScan}` in `index.jsx`).
- Keep the single `Dừng quét` button in the Workspace Header where `Quét Drive` morphs in-place (consistent with `Start Sync` / `Pause` / `Resume`).

### 2. Pure Live-Scan Helpers (`src/utils/gdriveWorkspaceState.js`)
- `getScanPhaseProgress(phase)`: maps scan phase (`'saving'` → `95`, `'materializing'` → `80`, `'fetching'` → `55`, default → `30`). Reused by both `GDriveLiveActivityStrip` and `GDriveLiveScanFeed`.
- `filterLiveScanItems(items, { query, typeFilter })`: filters live-scanned items by type (`'all' | 'files' | 'folders'`) and case-insensitive trimmed name substring.

### 3. Redesigned `GDriveLiveScanFeed.jsx`
- Framed as a rounded card aligned flush with the workspace card below: `mx-3 mt-1.5 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden flex flex-col max-h-64 shrink-0`.
- Subtle 2px top progress bar driven by `getScanPhaseProgress(scanPhase)`.
- Compact header bar with pulsing emerald live dot, title, tabular-nums count pill, Tier-2 soft-primary type filter chips (`All` / `Files` / `Folders`), smooth-focus-ring SVG search input, and icon-only ghost collapse button (SVG chevron-up).
- Clean 3-column sticky-header table:
  1. **Item**: Crisp SVG icons from `DriveIcons.jsx` (`IconFolder`, `IconPdf`, `IconImage`, `IconVideo`, `IconFile`), filename with conditional truncation tooltip, and compact inline extension/folder badge.
  2. **Size**: Right-aligned monospace size (`—` for folders).
  3. **Modified**: Right-aligned tabular-nums timestamp.
