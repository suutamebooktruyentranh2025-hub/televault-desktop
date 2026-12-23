# Display Logged-In Telegram Account Username — Implementation Plan

1. **Backend Telegram User Info Extractor (TDD)**
   - Add `electron/lib/telegram/__tests__/telegramUserInfo.test.js` covering TDLib 1.8+ `usernames.active_usernames`, `usernames.editable_username`, legacy `username`, leading `@`/whitespace stripping, missing/cleared username returning `''`, and `extractTelegramAccountInfo(me)` defaults.
   - Implement `electron/lib/telegram/telegramUserInfo.js` exporting `{ extractTelegramUsername, extractTelegramAccountInfo }`.
   - Wire `extractTelegramAccountInfo(me)` into `electron/lib/telegram/telegramCoordinator.js` inside `state === 'ready'` `getMe` handler and update JSDoc.

2. **Frontend Account Display Helper (TDD)**
   - Add `src/utils/__tests__/accountDisplay.test.js` covering `formatTelegramUsername` and `getSidebarAccountSubtitle`.
   - Append `formatTelegramUsername` and `getSidebarAccountSubtitle` to `src/utils/accountDisplay.js` without altering existing exports.

3. **UI Integration**
   - Update `src/components/DriveSidebar.jsx` to show `@username` on the bottom account button (below urgent status priority) and in the account switcher popover, with conditional truncation tooltips and `Escape` close support.
   - Update `src/screens/SettingsScreen.jsx` to show `@username` in the header pill and in the Account tab card, with conditional truncation tooltips.

4. **Verification & Code Review**
   - Run `npm run test:all && npm run build`.
   - Review `git status -sb`, `git diff --stat`, and `git diff` using `requesting-code-review`.
   - Fix any Critical/Important findings and add regression tests if needed.
   - Run final `npm run test:all && npm run build && git status -sb` without committing.
