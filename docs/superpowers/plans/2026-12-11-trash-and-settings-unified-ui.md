# Trash & Settings Unified Workspace UI — Implementation Plan

Date: 2026-12-11
Design Spec: `docs/superpowers/specs/2026-12-11-trash-and-settings-unified-ui-design.md`

## Steps
1. Write failing tests in `src/utils/__tests__/settingsTabs.test.js` and implement `src/utils/settingsTabs.js`.
2. Add 5 symmetric `vi`/`en` keys to `src/i18n/locales.js`.
3. Update `src/components/vault/VaultContentArea.jsx` and `src/components/BrowserScreen.jsx` for the unified Trash header, info strip, and empty state.
4. Refactor `src/screens/SettingsScreen.jsx` to the 4-tab unified workspace layout.
5. Run i18n parity audit, `npm run test:all`, `npm run build`, and `git status -sb`.
