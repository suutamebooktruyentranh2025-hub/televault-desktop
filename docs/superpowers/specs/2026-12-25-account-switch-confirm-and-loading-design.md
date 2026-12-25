# Account Switch Confirmation & Loading Overlay — Design Spec

## Goal
Prevent accidental Telegram account switches and provide clear visual feedback during the transition:
1. Clicking the currently active account simply closes the account dropdown.
2. Clicking a different account asks for confirmation via `useDialog().confirm`.
3. Once confirmed, show a full-screen loading overlay with an animated spinner and the target account name until `api.switchAccount(accountId)` resolves or rejects (always cleared in `finally`).

## Implementation
- Pure helper `shouldConfirmAccountSwitch(activeAccountId, targetAccountId)` in `src/utils/accountSwitch.js` + unit tests in `src/utils/__tests__/accountSwitch.test.js`.
- `useSession.js` adds `switchingAccount` state and `switchingRef` concurrency guard; clears in `finally`.
- `DriveSidebar.jsx` checks `shouldConfirmAccountSwitch` and calls `confirm(t('switchAccountConfirm', { name: accDisplayName }))`.
- `App.jsx` renders the full-screen loading overlay whenever `switchingAccount` is non-null.
- Symmetric `vi`/`en` keys added to `src/i18n/locales.js` and enforced in `src/i18n/__tests__/localesParity.test.js`.
