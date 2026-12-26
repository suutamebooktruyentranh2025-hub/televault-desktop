# Folder Search Result Actions Implementation Plan

1. **TDD helper (`buildSearchFolderMenuItems`)**
   - Add unit tests in `src/utils/__tests__/folderSearchActions.test.js` (RED).
   - Implement `src/utils/folderSearchActions.js` (GREEN).
2. **Update `src/components/SearchResultsBody.jsx`**
   - Accept optional folder selection and action props (`selectedFolders`, `onToggleFolderSelect`, `onDownloadFolder`, `onRenameFolder`, `onMoveFolder`, `onFolderTags`, `onTrashFolder`).
   - Render interactive Grid cards and List table rows with `RowQuickActions`, checkbox selection, double-click/Enter open, and full `ContextMenu`.
3. **Wire `src/components/vault/VaultContentArea.jsx`**
   - Pass all folder selection and action handlers to the personal vault `<SearchResultsBody>`.
4. **Verification & review**
   - Run `npm run build && npm run test:all`.
   - Review `git diff` for edge cases (null safety, `stopPropagation`, keyboard support).
