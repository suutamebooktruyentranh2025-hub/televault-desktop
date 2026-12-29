# Implementation Plan: Unify TransferScreen UI with Google Drive Activity

1. **TDD State Helper (`src/utils/__tests__/transferViewState.test.js` & `src/utils/transferViewState.js`):**
   - Test `failed`/`history` splits, `kindFilter` (`all | upload | download`), and `downloadSpeedBps`/`uploadSpeedBps`.
   - Implement updates in `summarizeTransferTasks`.
2. **Shared Pagination Component (`src/components/PaginationFooter.jsx`):**
   - Move `GDrivePaginationFooter` implementation to `src/components/PaginationFooter.jsx` and re-export from `GDrivePaginationFooter.jsx`.
3. **i18n & `TransferScreen.jsx`:**
   - Add symmetric `vi` & `en` keys in `src/i18n/locales.js`.
   - Update `TransferScreen.jsx` with 3 tabs, header speed pill (`↓` / `↑` without spin), toolbar with search + `SettingsSelect` direction filter, extension badges, size column, and pinned `PaginationFooter`.
4. **Review & Verification:**
   - Run `npm run test:all` and `npm run build`, inspect `git diff`, and verify cleanly.
