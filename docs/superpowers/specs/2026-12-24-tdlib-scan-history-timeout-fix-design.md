# Design Spec: Fix `scanHistory` TDLib `getChatHistory` Timeout Crash

**Date:** 2026-12-24  
**Scope:** `electron/lib/telegram/channelService.js`

## Problem Statement

During app boot, `TelegramCoordinator._runSync()` can crash with:
```text
[TeleVault sync] Error: scanHistory failed: TDLib request timed out after 20000ms (getChatHistory)
```

### Root Causes
1. `_scanHistoryIncremental` calls `invokeWithTimeout(..., 20000)` with **no retry** on `TDLIB_TIMEOUT`, even when TDLib stalls transiently during startup.
2. Its graceful fallback only checks `fromMessageId === 0`. If page 1 succeeds and page 2+ (`fromMessageId > 0`) times out, it throws and crashes boot.
3. `_scanHistoryFull` has no per-page timeout or retry, so a stalled page can hang indefinitely.

*(Note: `Receive inconsistent chatPhoto and chatPhotoInfo for user ...` is a harmless internal TDLib log about Telegram avatar metadata and is unrelated to the timeout.)*

## Selected Approach

Add an abort-aware retry helper `_invokeGetChatHistoryWithRetry(chatId, fromMessageId, { timeoutMs, maxRetries, retryDelayMs, signal })` in `ChannelService`:
- Retries up to `maxRetries` (default `2`) on `TDLIB_TIMEOUT` with short backoff (`retryDelayMs`), aborting immediately when `signal?.aborted`.
- In `_scanHistoryIncremental`:
  - Uses `timeoutMs = this._bootTimeoutMs < 15000 ? this._bootTimeoutMs : 20000`, `maxRetries = 2`.
  - If all retries time out and `db.countEntries() > 0` on **any** page (`fromMessageId === 0` or `> 0`), logs a warning, emits change if `scanned > 0`, **does not advance `lastMessageId`**, and returns `scanned` cleanly.
- In `_scanHistoryFull`:
  - Uses `timeoutMs = this._bootTimeoutMs < 15000 ? this._bootTimeoutMs : 30000`, `maxRetries = 2`, `signal`.
  - Throws on exhausted retries without calling `reconcileToMessageIds`, avoiding accidental pruning of unvisited DB rows.
