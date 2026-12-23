# Telegram Upload Speed & Quota Optimization — Implementation Plan

## Stage 1 (Hướng 3): Adaptive Pacing, Stall Cooldown & TDLib Storage Optimizer
1. Add RED tests in `electron/lib/telegram/__tests__/uploadHealthMonitor.test.js`.
2. Implement `electron/lib/telegram/uploadHealthMonitor.js`.
3. Enable `use_storage_optimizer: true` in `electron/lib/telegram/bootstrap.js`.
4. Tag stall errors and report upload speed/bytes in `electron/lib/vault/vaultService.js` and `electron/lib/transfer/transferQueue.js`.
5. Wire `UploadHealthMonitor` into `electron/lib/telegram/telegramCoordinator.js`.

## Stage 2 (Hướng 2): Auto-Rotate User Accounts on Shared Vault
1. Add RED tests in `electron/lib/auth/__tests__/accountRotationManager.test.js`.
2. Implement `electron/lib/auth/accountRotationManager.js`.
3. Wire `AccountRotationManager` + `performSwitchAccount` + throttle/budget auto-rotation into `electron/lib/ipc/sessionHandlers.js`.

## Stage 3 (Hướng 1): Multi-Bot Upload Worker Pool (TDLib)
1. Add RED tests in `electron/lib/telegram/__tests__/botUploadPool.test.js`.
2. Implement `electron/lib/telegram/botPoolStore.js` and `electron/lib/telegram/botUploadPool.js`.
3. Integrate optional `botUploadPool` into `SharedVaultManager`, `VaultService`, `multiPartUpload.js`, and `TelegramCoordinator` with clean fallback to the main user TDLib client.

## Stage 4: IPC, Preload, i18n & Settings UI
1. Implement `electron/lib/ipc/uploadBoostHandlers.js` and wire in `sessionHandlers.js`.
2. Expose `window.televault.uploadBoost` in `electron/preload.js`.
3. Add symmetric `vi` / `en` keys in `src/i18n/locales.js`.
4. Build `src/components/UploadBoostSettings.jsx` and embed in `src/screens/SettingsScreen.jsx` (`storage` tab).

## Stage 5: Verification & Review
1. Run `npm run test:all && npm run build`.
2. Audit diff for secret masking, i18n key parity, resource cleanup, concurrency safety, and UI rules.
3. Fix all Critical/Important findings and run final verification without committing.
