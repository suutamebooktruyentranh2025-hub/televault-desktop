# Fix GDrive Header Progress Bar Disappearing After Switching Tabs — Implementation Plan

1. Add failing unit tests for `resolveLiveGDriveHeaderSlot` in `src/utils/__tests__/gdriveWorkspaceState.test.js` (RED).
2. Implement `resolveLiveGDriveHeaderSlot` in `src/utils/gdriveWorkspaceState.js`.
3. Pass `isActive={section === 'gdrive'}` in `src/components/vault/VaultContentArea.jsx`.
4. Rebind `headerSlotEl` on `[isActive, gdriveConnected]` + `MutationObserver` in `src/screens/gdrive/index.jsx`.
5. Run `npm run test:all && npm run build && git status -sb` (no commit).
