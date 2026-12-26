# Confirm & Loading Dialog Rule Audit Implementation Plan

1. **TDD helper (`buildDeleteForeverConfirmMessage`)**
   - Add unit tests in `src/utils/__tests__/trashConfirm.test.js` (RED).
   - Implement `buildDeleteForeverConfirmMessage` in `src/utils/trashConfirm.js` reusing `buildConfirmMessage` (GREEN).
2. **Symmetric i18n keys**
   - Add 7 keys (`processing`, `deleteConfirmAction`, `deleteForeverConfirmTitle`, `deleteForeverConfirmFile`, `deleteForeverConfirmFolder`, `deleteForeverConfirmMultiple`, `gdriveAlignVaultRunning`) to both `vi` and `en` in `src/i18n/locales.js`.
3. **Optional `icon` prop in `ConfirmDialog` & `DialogContext`**
   - Support `icon === 'restore'` (`rotate-ccw`) and default info-circle icon for `variant === 'primary'`.
4. **Update all non-compliant `confirm(...)` sites**
   - `useVaultActions.js`, `DuplicatesScreen.jsx`, `useGDriveSyncState.js`, `gdrive/index.jsx`, `SettingsScreen.jsx`, `TelegramAuthScreen.jsx`, `UploadBoostSettings.jsx`, `DriveSidebar.jsx`, `VaultContentArea.jsx`, `VaultShell.jsx`, `GDriveFolderDetail.jsx`.
5. **Verification & review**
   - Verify i18n parity (`vi` vs `en`).
   - Run `npm run build && npm run test:all`.
   - Review `git diff` for edge cases.
