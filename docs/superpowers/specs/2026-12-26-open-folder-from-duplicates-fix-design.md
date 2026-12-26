# Fix Opening Folders from Duplicates & Same-Named Nested Subfolders

## Root Causes
1. **`src/utils/pathUtils.js` (`sanitizeFolderPath`)**: Collapsed consecutive identical path segments (e.g., `/.../Lão Senpai phiền phức của tôi (CBZ)/Lão Senpai phiền phức của tôi (CBZ)/` → `/.../Lão Senpai phiền phức của tôi (CBZ)/`). Navigating into a real subfolder whose name matches its parent sanitized back to the parent and returned early.
2. **`src/components/vault/VaultContentArea.jsx` (`openFolder` & shared vault `onOpenFolder`)**: Contained a `parts[parts.length - 1] === name` guard that prevented navigating into `${base}${name}/` when a child folder shared its parent's name.
3. **`src/components/vault/VaultContentArea.jsx` (`DuplicatesScreen` `onOpenFolder` & `onHistoryNavigate`)**: Called `setSection('vault')` without `setVaultView?.('files')`, leaving `duplicatesActive` (`section === 'vault' && vaultView === 'duplicates'`) stuck `true`.

## Fix
- Remove consecutive-segment deduplication from `sanitizeFolderPath` while keeping slash/whitespace normalization and leading/trailing slash guarantees.
- Update `pathUtils.test.js` to assert legitimate consecutive identical folder segments are preserved.
- Remove the `parts[parts.length - 1] === name` guard in both `openFolder` and shared vault `onOpenFolder`.
- Call `setVaultView?.('files')` in both `DuplicatesScreen`'s `onOpenFolder` and `onHistoryNavigate`.
