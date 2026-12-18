# Implementation Plan: Shared Vault GDrive Sync Store

1. **Step 1**: Write design spec and implementation plan docs.
2. **Step 2**: Add `isWritableSupergroupStatus` helper, update `ChannelService.findAllVaultChannels`, `SharedVaultManager` (shared root path + legacy migration + `canWriteVault`), `TelegramCoordinator`, and `sessionHandlers` with TDD tests in `sharedVaultManager.test.js`.
3. **Step 3**: Create `electron/lib/gdrive/sharedGDriveStore.js` with TDD tests in `sharedGDriveStore.test.js`; update `GDriveSyncService` (`_accountDb` vs `_sharedDb`, `_switchActiveDb`, `dispose`, auto-attach), `sessionHandlers.js`, and `gdriveHandlers.js`.
4. **Step 4**: Add symmetrical `vi`/`en` i18n keys (`gdriveSharedProgressBadge`, `gdriveSharedProgressTooltip`, `gdriveSyncTargetReadOnly`) and show the shared progress badge in `src/screens/gdrive/index.jsx`.
5. **Step 5**: Inspect `git diff`, verify no unclosed SQLite handles or regressions, and run `npm run build && npm run test:app && git status -sb`.
