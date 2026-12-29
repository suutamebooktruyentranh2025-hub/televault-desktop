# Design Spec: Standardized Pagination for GDrive Activity Tabs

**Date:** 2026-12-29
**Scope:** `GDriveQueueTab`, `GDriveErrorsTab`, `GDriveHistoryTab`

## Problem
The 3 GDrive Activity tabs (`Hàng đợi`, `Lỗi`, `Lịch sử`) currently use incremental `"Hiển thị thêm"` (`+50` rows), which:
1. Accumulates thousands of DOM rows when viewing 10k–33k items, hurting render performance during live sync updates.
2. Is inconsistent with `GDriveCacheTable`, `GDriveFolderDetail`, and `BrowserScreen`, which use a pinned Pagination Footer.

## Design
- Extract a pure `paginateItems(items, page, pageSize)` helper in `src/utils/pagination.js` that clamps `page` to `[1, totalPages]` (preventing empty pages when live queue items drain).
- Extract a shared `GDrivePaginationFooter` component in `src/screens/gdrive/components/GDrivePaginationFooter.jsx` matching `GDriveCacheTable`'s layout, `SettingsSelect` page-size picker (`25, 50, 100, 200`), and existing `gdrivePagination*` i18n keys.
- Replace `"Hiển thị thêm"` in `GDriveQueueTab`, `GDriveErrorsTab`, and `GDriveHistoryTab` with `paginateItems` + pinned `GDrivePaginationFooter`, resetting `page` to `1` when search/filter changes.
