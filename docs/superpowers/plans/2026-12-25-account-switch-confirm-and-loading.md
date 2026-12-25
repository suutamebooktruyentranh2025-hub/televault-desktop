# Account Switch Confirmation & Loading Overlay — Implementation Plan

1. Create `src/utils/accountSwitch.js` and `src/utils/__tests__/accountSwitch.test.js`.
2. Add `switchingAccount` state and `switchingRef` guard in `src/hooks/useSession.js`.
3. Add confirmation dialog in `src/components/DriveSidebar.jsx`.
4. Render full-screen switching overlay in `src/App.jsx`.
5. Add `switchAccountConfirm`, `switchingAccountTitle`, `switchingAccountSubtitle` to `src/i18n/locales.js` and `src/i18n/__tests__/localesParity.test.js`.
6. Run `npm run test:all && npm run build && git status -sb`.
