# Design: Inline GDrive Sync/Scan Status in Top Header

## Problem
Currently, `GDriveLiveActivityStrip` renders as a full-width 3rd header row inside `GDriveSyncScreen`, even though the top `DriveTopBar` (`Google Drive ... ?`) has wide unused horizontal space between the `Google Drive` title on the left and the `?` help button on the right.

## Solution
Render `GDriveLiveActivityStrip` as a compact inline pill inside `DriveTopBar` next to the `Google Drive` title via a React Portal slot (`#tv-gdrive-header-slot`).

### Architecture
1. **Slot in `VaultShell.jsx`**: When `navigation.section === 'gdrive'`, `topBarLeftContent` renders the `Google Drive` icon + title alongside `<div id="tv-gdrive-header-slot" className="min-w-0 flex items-center" />`. `DriveTopBar`'s left slot expands (`max-w-none flex-1` when `centerContent` is null / `showSearch` is false) so the inline pill has plenty of horizontal room without wrapping.
2. **Compact Pill Variant (`GDriveLiveActivityStrip.jsx`)**:
   - Accept `inlineHeader = false` prop.
   - When `inlineHeader` is true, render as a compact rounded pill (`px-2.5 py-1 rounded-full bg-[var(--gd-surface-container)] border border-[var(--gd-border)] text-xs flex items-center gap-2 min-w-0`) instead of a full-width `border-b` bar.
   - Keep scanning controls (`Chi tiết quét`, `Dừng quét`), sync summary (`Đang đồng bộ X/Y`), truncated filename, speed, Flood Wait badge, and compact progress bar + percentage.
3. **Portal in `src/screens/gdrive/index.jsx`**:
   - Locate `#tv-gdrive-header-slot` via `useEffect` (re-checking when `gdriveConnected` changes) and portal `<GDriveLiveActivityStrip inlineHeader ... />` into it.
   - Fall back to rendering `<GDriveLiveActivityStrip />` in-place if the slot is not present (e.g. in isolated component tests).
   - Keep `<GDriveLiveScanFeed />` directly at the top of `GDriveSyncScreen` when `isScanning && showLiveScanFeed`.
