# Telegram Upload Speed & Quota Optimization — Design Spec

## Context & Verified Root Cause
When uploading hundreds of GB continuously into a Shared Vault on non-Premium Telegram accounts, upload throughput drops severely and hits 120s stall timeouts. Switching to a different Telegram account on the same machine/network immediately restores full speed, confirming **Telegram per-account rolling upload quota / soft throttling** (not local network or IP).

## 3-Stage Layered Architecture (Implemented in Order: 3 → 2 → 1)

### Stage 1 (Hướng 3): Adaptive Upload Pacing, Slow/Stall Detection & TDLib Storage Optimizer
- Enable `use_storage_optimizer: true` in `electron/lib/telegram/bootstrap.js` so TDLib automatically compacts/cleans internal temp file storage after massive uploads.
- Add `UploadHealthMonitor` (`electron/lib/telegram/uploadHealthMonitor.js`):
  - Tracks rolling 24h uploaded bytes, consecutive upload stalls, sustained low-speed windows (`< slowSpeedBps` continuously for `>= 60s` on files `>= 5 MB`), and `FLOOD_WAIT` events.
  - Drops recommended concurrency to `1` while degraded/slow/stalled, restoring after 3 consecutive clean uploads.
  - Escalates cooldown after consecutive stalls (`60s` → `5m` → `15m`) via `UploadGate.defer(...)` instead of hammering Telegram DC immediately after a 120s stall.
  - Scales inter-file pacing (`1.5s` normal, `3s` for files `>= 100 MB`, `5s` while degraded).
- Tag stall errors (`err.isUploadStall = true`) in `VaultService._awaitUploadComplete`, feed progress/completion metrics from `VaultService` & `TransferQueue` into `UploadHealthMonitor`.

### Stage 2 (Hướng 2): Auto-Rotate User Accounts on Shared Vault
- Add `AccountRotationManager` (`electron/lib/auth/accountRotationManager.js`) persisted in `<rootUserDataPath>/upload-rotation.json`:
  - Stores shared config (`smartPacingEnabled`, `autoRotateEnabled`, `dailyBudgetGb`, `slowSpeedKbps`, `cooldownMinutes`).
  - Tracks per-account hourly rolling 24h uploaded byte buckets, active cooldown timestamps, and writable Shared Vault IDs (`recordWritableVaults` updated after `SharedVaultManager.discover()`).
  - `pickNextAccount({ activeAccountId, targetChatId, allAccountIds, now })` selects the eligible alternate account with write access to `targetChatId`, not in cooldown, not over daily budget, and with the lowest 24h uploaded volume. Never rotates for personal vaults (`!targetChatId`).
- Wire into `sessionHandlers.js`: extract `performSwitchAccount(accountId)`, trigger rotation with an anti-reentrancy lock when `onThrottleDetected` fires on a Shared Vault while `autoRotateEnabled` is on. Because `sharedGDriveStore` shares `gdrive-sync.db` per Shared Vault, the switched account automatically resumes syncing the shared queue.

### Stage 3 (Hướng 1): Multi-Bot Upload Worker Pool via TDLib (`checkAuthenticationBotToken`)
- Add `BotPoolStore` (`electron/lib/telegram/botPoolStore.js`) persisted in `<rootUserDataPath>/upload-bots.json`:
  - Validates `<digits>:<secret>` token format, deduplicates tokens, and **strictly masks** tokens (`123456:***`) in all public snapshots and logs.
- Add `BotUploadPool` (`electron/lib/telegram/botUploadPool.js`):
  - Boots lightweight TDLib bot clients (`use_message_database: false`, `use_chat_info_database: false`, `use_secret_chats: false`, `use_file_database: true`, `use_storage_optimizer: true`) under `<rootUserDataPath>/bots/<botId>/td` reusing active account `apiId`/`apiHash` and authenticating via `checkAuthenticationBotToken` (native MTProto 2 GB uploads, zero external server needed).
  - Resolves channel chats via `getChat` with `createSupergroupChat` fallback (`chatIdToSupergroupId`).
  - Schedules across ready, non-cooldown bots using least-busy + lowest 24h bytes + round-robin cursor.
  - On bot `FLOOD_WAIT`, places that bot in cooldown; on permission/access error, marks that bot inaccessible for that `chatId`.
  - Integrated into `VaultService` for Shared Vaults (`isSharedVault: true`): tries eligible bots (up to 2 attempts) and seamlessly falls back to the user's main TDLib client on error so uploads never break.

### UI & IPC Integration
- Unified IPC namespace `uploadBoost:*` (`electron/lib/ipc/uploadBoostHandlers.js`) + `window.televault.uploadBoost` in `electron/preload.js`.
- New `src/components/UploadBoostSettings.jsx` embedded inside `SettingsScreen.jsx` (`storage` tab, preserving the 4 unified settings tabs).
- 100% symmetric `vi` / `en` i18n keys in `src/i18n/locales.js`.
