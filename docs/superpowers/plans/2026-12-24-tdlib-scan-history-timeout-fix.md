# Implementation Plan: Fix `scanHistory` TDLib `getChatHistory` Timeout Crash

**Spec:** `docs/superpowers/specs/2026-12-24-tdlib-scan-history-timeout-fix-design.md`

1. Write design spec and plan documents.
2. **TDD (RED):** Add tests to `electron/lib/telegram/__tests__/channelServiceBootResilience.test.js` covering:
   - `_scanHistoryIncremental` retrying a timed-out page and succeeding.
   - `_scanHistoryIncremental` gracefully falling back when page 2+ (`fromMessageId > 0`) exhausts retries without advancing `lastMessageId`.
   - `_scanHistoryFull` retrying a timed-out page and succeeding, and throwing without calling `reconcileToMessageIds` when all retries time out.
3. **TDD (GREEN):** Implement `_invokeGetChatHistoryWithRetry` and update `_scanHistoryIncremental` / `_scanHistoryFull` in `electron/lib/telegram/channelService.js`.
4. Run targeted tests, review `git diff`, and run `npm run test:all && npm run build && git status -sb`.
