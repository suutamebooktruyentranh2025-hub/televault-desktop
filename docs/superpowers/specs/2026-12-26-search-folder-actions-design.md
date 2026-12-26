# Folder Search Result Actions Design

## Context
When searching with "Folder names only" in the personal vault, `SearchResultsBody` previously rendered bare `<button>` elements that only supported clicking to open the folder. Users had no way to rename, move, download, tag, select, or move a searched folder to Trash directly from the search results.

## Decision
Bring folder search results in `SearchResultsBody` up to full parity with file search results and `BrowserScreen`:
- **Menu builder helper (`src/utils/folderSearchActions.js`)**: Pure function `buildSearchFolderMenuItems` returning the ordered menu descriptors (`open`, `download`, `rename`, `move`, `tags`, `trash`) filtered to handlers that are actually provided, with `trash` marked `danger: true`.
- **List view**: Matches the file search table (`gd-row`, checkbox column, folder icon + name/path, `RowQuickActions` with Open folder, Download, Rename, and More menu).
- **Grid view**: Matches grid cards (`gd-grid`, `gd-grid-folder` / card styling, selection highlight, `TooltipButton` `IconMoreVert`).
- **Interaction model**: Single-click selects (with Ctrl/Cmd/Shift multi-select via `applyItemSelection`), double-click or Enter opens, right-click or More button opens the full `ContextMenu`.
- **Wiring (`VaultContentArea.jsx`)**: Passes `selectedFolders`, `onToggleFolderSelect`, `onDownloadFolder`, `onRenameFolder`, `onMoveFolder`, `onFolderTags`, and `onTrashFolder` from existing `useVaultActions` handlers (all of which already comply with `confirm-loading-dialog.md` and refresh `vault` / `folderIndex` automatically).
- **i18n**: Reuses existing symmetric keys (`open`, `download`, `rename`, `move`, `addTags`, `trash`, `colName`, `moreActions`).
