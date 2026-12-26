# Fix Opening Folders from Duplicates Implementation Plan

1. **TDD `sanitizeFolderPath` (`pathUtils.test.js` -> `pathUtils.js`)**
   - Update `src/utils/__tests__/pathUtils.test.js` to assert consecutive identical folder segments are preserved (RED).
   - Remove deduplication loop in `src/utils/pathUtils.js` and update JSDoc (GREEN).
2. **Fix `src/components/vault/VaultContentArea.jsx`**
   - Remove `parts[parts.length - 1] === name` guard from `openFolder` and shared vault `onOpenFolder`.
   - Call `setVaultView?.('files')` in `onHistoryNavigate` (when leaving duplicates/search) and in `<DuplicatesScreen onOpenFolder>`.
3. **Verify & review**
   - Run `npm run build && npm run test:all`.
   - Inspect `git diff` and report summary.
