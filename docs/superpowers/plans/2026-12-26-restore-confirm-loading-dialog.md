# Trash Restore Confirmation & Loading Dialog Implementation Plan

1. **TDD helper (`buildRestoreConfirmMessage`)**
   - Add unit tests in `src/utils/__tests__/trashConfirm.test.js` (RED).
   - Implement `buildRestoreConfirmMessage` in `src/utils/trashConfirm.js` sharing `folderNameFromPath` (GREEN).
2. **Symmetric i18n keys**
   - Add 8 keys (`restoreProgress`, `restoreSuccess`, `restoreFailedTitle`, `restoreConfirmTitle`, `restoreConfirmAction`, `restoreConfirmFile`, `restoreConfirmFolder`, `restoreConfirmMultiple`) to both `vi` and `en` in `src/i18n/locales.js`.
3. **Dialog `variant` support**
   - Add `.gd-dialog-icon--primary` in `src/index.css`.
   - Add `variant = 'danger'` prop, primary restore icon, and button class switching in `src/components/ConfirmDialog.jsx`.
   - Pass `variant` through `src/context/DialogContext.jsx`.
4. **Restore action integration**
   - Add `restoreBusy` and unified `restoreItems` helper in `src/hooks/vault/useVaultActions.js`.
   - Route `handleRestoreSelected`, `handleRestoreFile`, and `handleRestoreFolder` through `restoreItems`.
   - Guard `SelectionBar` actions with `actions.restoreBusy` in `src/components/VaultShell.jsx`.
5. **Verification & review**
   - Check i18n parity (`vi` vs `en`).
   - Run `npm run build && npm run test:all`.
   - Review `git diff` for edge cases and cleanliness.
