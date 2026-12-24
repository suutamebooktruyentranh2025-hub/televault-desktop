# Design Spec: Compact Vertical Spacing in Google Drive Tabs

**Date:** 2026-12-24  
**Scope:** Google Drive workspace header, Activity segmented bar (`Queue` / `Errors` / `History`), Cache Summary Bar, and Folder Detail table headers

## Problem Statement

Stacked vertical padding between the tab bars and table rows creates excess dead space (~24px between the workspace tabs and the content card, plus extra padding inside toolbars and sticky `thead` cells).

## Selected Approach

Tighten vertical padding uniformly across the Google Drive tabs while preserving `h-9` header controls, `h-8` sub-tab pills, sticky headers, and full-width layout:

- **Workspace Header (`src/screens/gdrive/index.jsx`):** `pb-3` → `pb-1.5`
- **Main Workspace Area (`src/screens/gdrive/index.jsx`):** `p-3` → `px-3 pb-2.5 pt-1.5`
- **Activity Segmented Filter Bar (`src/screens/gdrive/index.jsx`):** `py-2` → `py-1.5 border-b border-[var(--gd-border)]/60`
- **Cache Summary Bar (`GDriveCacheSummaryBar.jsx`):** `mb-2.5` → `mb-1.5` (collapsed), `mb-3` → `mb-2` (expanded)
- **Folder Detail Toolbar (`GDriveFolderDetail.jsx`):** remove `min-h-[44px]`, use `gap-2 px-3 py-1.5 border-b border-[var(--gd-border)]/60`, and tighten `thead` cells `py-2.5` → `py-1.5`
- **Queue / Errors / History `thead` cells:** `py-2` → `py-1.5`
