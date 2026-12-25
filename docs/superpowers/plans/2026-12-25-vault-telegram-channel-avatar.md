# Telegram Channel Avatars for Vaults — Implementation Plan

1. Write `electron/lib/telegram/chatPhoto.js` with TDD (`chatPhoto.test.js`).
2. Attach `photoPath` in `channelService.js`, `sharedVaultManager.js`, `telegramCoordinator.js`, `sharedVaultHandlers.js`, and `sessionHandlers.js`.
3. Create `src/utils/vaultAvatar.js` + `src/utils/__tests__/vaultAvatar.test.js` and `src/components/VaultAvatar.jsx`.
4. Wire `<VaultAvatar>` into `src/components/DriveSidebar.jsx` and `src/components/VaultShell.jsx`.
5. Review diff, remove any unused imports, and run `npm run test:all && npm run build && git status -sb`.
