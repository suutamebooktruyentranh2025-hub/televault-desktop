# Allow Healthy Bots to Keep Uploading When Main Account Is Flood-Limited — Design Spec

## Root Cause
When the main Telegram account hits `FLOOD_WAIT` (or when a single bot's `updateMessageSendFailed` returned `FLOOD_WAIT` and poisoned the shared `queue.uploadGate`), `gdriveFileDownloader._telegramFloodRemainingMs()` paused the entire Google Drive sync queue even while healthy bots were available in `BotUploadPool`.

## Solution
1. Add `BotUploadPool.hasAvailableBot(chatId)` returning `true` if the pool is enabled and at least one enabled bot is healthy (not in cooldown, not inaccessible on `chatId`, not errored).
2. In `VaultService._awaitUploadComplete(..., clientOverride)`: do NOT call `this.queue.uploadGate.defer(wait)` when `clientOverride` is set (a bot client), so a single bot's `FLOOD_WAIT` only cools down that bot and never poisons the main account's `uploadGate`.
3. In `VaultService._runUpload`: try up to `5` distinct bots before falling back to the main account.
4. In `gdriveFileDownloader._telegramFloodRemainingMs()`: return `0` when `this.vault?.botUploadPool?.hasAvailableBot(this.vault?.chatId)` is `true`, so healthy bots keep syncing even while the main account is waiting out a `FLOOD_WAIT`. When no bots are available, existing flood-pause behavior is preserved unchanged.
