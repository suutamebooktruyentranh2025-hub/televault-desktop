# Design Spec: Google Drive Activity Selected-Row Deletion

**Date:** 2026-12-24  
**Scope:** Google Drive Activity workspace (`queue`, `errors`, `history`) in `televault-desktop`

## Problem Statement

When users tick rows in the Google Drive Activity workspace (`GDriveQueueTab`, `GDriveErrorsTab`, `GDriveHistoryTab`):
1. **Confusing primary action slot:** The top Activity segmented bar in `src/screens/gdrive/index.jsx` always displays **Clear all** (`Xóa tất cả`) and **Retry all** (`Thử lại tất cả`) even when specific rows are selected on Errors/History, while Queue renders a second redundant header bar underneath.
2. **Stale selection state:** `selectedQueueIds`, `selectedErrorIds`, and `selectedHistoryIds` are never reconciled when underlying lists shrink or after `clearErrors` / `clearHistory`, causing stale counts and inaccurate select-all / indeterminate checkbox states.
3. **Inefficient & silent batch deletion:** Deleting selected rows in Errors and History loops over unawaited per-item IPC calls (`removeErrorItem` / `removeHistoryItem`), triggering N broadcasts with no toast feedback, error handling, or batch DB transaction. In `electron/lib/db/indexDb.js`, `gdriveSyncQueueRemoveBatch` does not chunk arrays larger than SQLite's bind parameter limit.
4. **Row checkbox & memo edge cases:** Checkboxes lack consistent `cursor-pointer accent-[var(--gd-primary)]` styling, and `GDriveQueueRow`'s custom `memo` comparator omits `onClick`, risking stale `orderedKeys` during Shift-click range selection.

## Options Evaluated

- **Option A — Unified contextual action bar in the Activity segmented bar (Selected):**
  - Replace the right side of the Activity segmented bar with a single contextual area shared across `queue`, `errors`, and `history`.
  - When rows are selected (`selectedCount > 0`), hide `Clear all` / `Retry all` and show selected count, `Deselect`, optional `Retry {count} selected` (Errors), and `Remove {count} selected` with busy state.
  - Remove duplicate inner selection toolbars from all three tabs, keeping sticky `thead` headers with zero layout shift.
  - Add pure selection reconciliation utilities and chunked transactional batch delete IPC/DB methods.
- **Option B — Floating bottom pill bar:** Adds extra visual chrome inside a compact sub-tab panel and competes with scroll content.
- **Option C — Keep per-tab inner toolbars and only patch buttons:** Still leaves `Clear all` visible in the top bar right above `Remove selected` and duplicates layout logic across three tabs.

## Architecture (Option A)

### 1. Pure Selection Utilities (`src/utils/gdriveSelection.js`)
- `reconcileSelection(selectedSet, items, getKey)`: prunes IDs absent from `items`, returning the same `Set` reference if nothing changed.
- `getSelectionSummary(selectedSet, items, getKey)`: computes `{ selectedIds, selectedCount, totalCount, allSelected, someSelected }`, ignoring stale IDs and deduplicating keys.
- `toggleSelectAll(selectedSet, items, getKey)`: toggles between selecting all valid keys and clearing to an empty `Set`.
- `chunkIds(ids, chunkSize = 500)`: deduplicates, filters falsy values, and splits arrays into chunks of `chunkSize`.

### 2. Chunked Transactional Batch Delete (DB / IPC / Preload)
- `electron/lib/db/indexDb.js`:
  - Internal `deleteByIdChunks(table, column, ids, chunkSize = 500)` wrapped in `db.transaction(...)`.
  - Refactor `gdriveSyncQueueRemoveBatch` to use `deleteByIdChunks`.
  - Add `gdriveSyncErrorsRemoveBatch` and `gdriveManifestDeleteBatch` (calling `invalidateFolderRollupCache()` once).
- `electron/lib/ipc/gdriveHandlers.js`:
  - Update `gdrive:removeQueueBatch` to deduplicate IDs and return `{ ok: true, removedCount }`.
  - Add `gdrive:removeErrorsBatch` and `gdrive:removeHistoryBatch` returning `{ ok: true, removedCount }`.
- `electron/preload.js`:
  - Expose `window.televault.gdrive.removeErrorsBatch` and `removeHistoryBatch`.

### 3. State & Handlers (`src/screens/gdrive/useGDriveSyncState.js`)
- Reconcile `selectedQueueIds`, `selectedErrorIds`, and `selectedHistoryIds` whenever their source arrays change, resetting the matching `lastSelected*Ref` when emptied.
- Add `deletingSelected` busy state and async handlers:
  - `handleDeleteSelectedQueue(ids)`
  - `handleDeleteSelectedErrors(ids)`
  - `handleDeleteSelectedHistory(ids)`
- Each awaits the batch IPC call (with per-item fallback), shows a localized success or error toast, and resets selection on completion.

### 4. Unified Contextual Action Bar & Clean Tabs
- `src/screens/gdrive/index.jsx`:
  - Computes `queueSel`, `errorSel`, `historySel` via `getSelectionSummary`.
  - Listens for `Escape` to clear selection in the active Activity sub-tab.
  - Clears selection state when `clearErrors` / `clearHistory` run.
  - Renders contextual `h-8` controls with no `hover:underline` (following project UI rules).
- `GDriveQueueTab.jsx`, `GDriveErrorsTab.jsx`, `GDriveHistoryTab.jsx`:
  - Remove redundant selection toolbars.
  - Use `getSelectionSummary` and `toggleSelectAll` for header checkboxes.
  - Keep `sticky top-0 z-10` on `thead` and `gd-list-has-selection` on the scroll container.
- `GDriveQueueRow.jsx`:
  - Consistent `cursor-pointer accent-[var(--gd-primary)] align-middle` checkbox.
  - Stable `onSelectRow(e, driveFileId)` callback so `memo` never retains stale `orderedKeys`.
