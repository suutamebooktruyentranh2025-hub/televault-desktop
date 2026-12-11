# Transfers Tab Unified Workspace — Implementation Plan

Date: 2026-12-11
Design Spec: `docs/superpowers/specs/2026-12-11-transfers-unified-workspace-design.md`

## Steps
1. Write failing tests in `src/utils/__tests__/transferViewState.test.js` and implement `src/utils/transferViewState.js`.
2. Add 6 symmetric `vi`/`en` keys to `src/i18n/locales.js`.
3. Refactor `src/screens/TransferScreen.jsx` to the full-height Option A Unified Workspace layout.
4. Run i18n parity audit, `npm run test:all`, `npm run build`, and `git status -sb`.
