# Code Review Fixes Implementation Plan

1. Fix symmetric `aligning`/`repairing` guards in `electron/lib/ipc/gdriveHandlers.js`.
2. Serialize account transitions and guard disposed `gdriveSyncService` polling restart in `electron/lib/ipc/sessionHandlers.js`.
3. Add monotonic dialog ID, overlap guard, and `catch` safety in `src/context/DialogContext.jsx`.
4. Reuse `td/` file list and tolerate `ENOENT` in `electron/lib/backup/appBackup.js`.
5. Fix 4 minor issues (`DuplicatesScreen.jsx` + `locales.js`, `gdriveScanner.js`, `SearchResultsBody.jsx`, `vaultPathAligner.js`).
6. Add regression tests in `appBackup.test.js` and `vaultPathAligner.test.js`.
7. Verify i18n parity, `npm run build`, and `npm run test:all`.
