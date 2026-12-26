# Code Review Fixes (`cb5f772..bc6d76c`)

Fixes all 4 Important and 4 Minor issues surfaced by the Senior Code Reviewer subagent.

## Important Fixes
1. **`electron/lib/ipc/gdriveHandlers.js`**: Add symmetric `aligning`/`repairing` concurrency guards to `gdrive:repairPaths`, `gdrive:scanNow`, and `gdrive:startSync`.
2. **`electron/lib/ipc/sessionHandlers.js`**: Serialize `session:addAccount`, `session:cancelAddAccount`, and `session:resetTelegramApi` via `runAccountTransition` (also checking `signingOut`). Guard `backup:export`'s `finally` polling restart on `driveService && driveService === gdriveSyncService && !driveService._disposed`.
3. **`src/context/DialogContext.jsx`**: Use monotonic `dialogIdRef` / `activeDialogIdRef` so closing an older dialog can never dismiss a newer one, reject overlapping `prompt`/`confirm` calls while `busyRef.current` is true (resolving replaced non-busy dialogs safely), and catch unexpected errors in `handleConfirm`.
4. **`electron/lib/backup/appBackup.js`**: Reuse the precollected `td/` file list instead of scanning twice and skip transient `ENOENT` files during live `td/` async copy.

## Minor Fixes
1. **`src/screens/DuplicatesScreen.jsx` & `src/i18n/locales.js`**: Replace hardcoded `(${unique_ids.length} file)` with symmetric `duplicatesDeleteConfirmBodyMultiple` i18n key.
2. **`electron/lib/gdrive/gdriveScanner.js`**: Record `scannedSubs.push(sub)` before the early `continue` in the cached single-file subscription branch.
3. **`src/components/SearchResultsBody.jsx`**: Guard `history?.current?.()` and `history?.remember?.(...)` with optional chaining.
4. **`electron/lib/gdrive/vaultPathAligner.js`**: Set `manifestDriveFileId: manifest?.driveFileId || node.id` so `(name, size)` fallback matches update stale manifest rows on apply.
