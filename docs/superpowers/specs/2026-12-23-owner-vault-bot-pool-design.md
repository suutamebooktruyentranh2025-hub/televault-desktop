# Enable Bot Upload Pool on Owner Vaults & Even Parallel Bot Distribution — Design Spec

## Root Cause
When logged into the channel owner's Telegram account (`kv.vault_chat_id = -1004310533766`, `gdrive_state.sync_target_chat_id = ''`), `TelegramCoordinator` created `this.vault` without passing `botUploadPool` and with `isSharedVault = false`. As a result, `VaultService` skipped the entire 5-bot pool and uploaded 100% through the main user account.

## Solution
1. Pass `botUploadPool` and `getMainAccountLabel` into **both** `this.vault` and `this.sharedVaults` in `TelegramCoordinator`.
2. Remove the `this.isSharedVault &&` gate in `VaultService` so any vault channel where the user added bots as Admins uses the Bot Upload Pool automatically (with automatic fallback to the main user account if a bot lacks access or hits flood limits).
3. Harden `BotUploadPool.ensureChatResolved()` for brand-new bot sessions by adding a `getSupergroup` + `createSupergroupChat(force: true)` fallback.
4. Set `initialConcurrency` to `Math.min(5, Math.max(setting, enabledBots))` when `enabledBots >= 2` so all enabled bots (up to 5) receive files evenly in parallel right away.
5. Propagate `uploaderType` (`'bot'` | `'account'`) alongside `uploaderLabel` so `GDriveQueueRow` always displays who is uploading each file (Soft Primary pill for bots, subtle neutral pill for the main account).
6. Allow `uploadBoost:testBot` to default to `getActiveSharedTargetChatId() ?? telegram?.chatId ?? null`.
