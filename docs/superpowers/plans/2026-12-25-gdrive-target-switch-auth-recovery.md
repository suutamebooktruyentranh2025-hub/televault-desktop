# Implementation Plan: Google Drive Target Vault Switch Auth Reuse & Disconnected Recovery

## Step 1: Shared GDrive Store Read-Only Token Helpers (TDD)
- File: `electron/lib/gdrive/sharedGDriveStore.js`
- Export `hasGDriveAuthTokens(db)`, `readVaultGDriveTokens(rootUserDataPath, vaultChatId)`, `readVaultGDriveAuthSummary(rootUserDataPath, vaultChatId)`, and `writeTokensToDb(tokens, targetDb)` (also reuse `copyTokens` via `writeTokensToDb` or keep consistent).
- Add unit tests in `electron/lib/gdrive/__tests__/sharedGDriveStore.test.js`.

## Step 2: GDriveSyncService Smart Token Reuse & `reuseAuthSessionFromVault` (TDD)
- File: `electron/lib/gdrive/gdriveSyncService.js`
- Track `auth_disconnected` (`'1'` on `disconnect()`, `'0'` on `connect()` success and `reuseAuthSessionFromVault()` success).
- Update `_switchActiveDb(targetChatId, nextVault, { inheritAuthFromCurrent = false })`:
  - When `inheritAuthFromCurrent` is true and switching from a connected DB to a different DB that has no tokens and `auth_disconnected !== '1'`, copy `TOKEN_KEYS` atomically and update `last_connected_email` (clearing stale account data if `last_connected_email` belonged to a different email).
  - Return `{ reusedAuthEmail }`.
- Update `_setSyncTargetChatId(chatId)` to pass `{ inheritAuthFromCurrent: true }` and return `{ syncTargetChatId, connected, reusedAuthEmail }`.
- Add `reuseAuthSessionFromVault(sourceChatId)`:
  - Wait for pending target switch, verify not disposed, verify personal or writable permission on `sourceChatId`, read tokens from active DB or read-only from `sourceChatId`'s `gdrive-sync.db`, apply atomically to `this.db`, clear `auth_disconnected`, guard `last_connected_email` switch, resume queue worker if applicable, emit `onChange`, return `{ ok: true, email }`.
- Add comprehensive tests in `electron/lib/gdrive/__tests__/sharedGDriveStore.test.js`.

## Step 3: IPC Handlers & Preload Exposure (TDD)
- Files: `electron/lib/ipc/gdriveHandlers.js`, `electron/lib/ipc/sessionHandlers.js`, `electron/preload.js`
- Pass `getRootUserDataPath: () => ctx.userDataPath` into `registerGDriveHandlers` in `sessionHandlers.js`.
- Enrich `gdrive:getSyncTargets` entries with `gdriveConnected` and `gdriveEmail` (for personal and writable shared vaults only; read-only targets always `false / ''`).
- Update `gdrive:setSyncTarget` to return `{ ok: true, syncTargetChatId, connected, reusedAuthEmail }` and call `broadcastGDriveChanged(true)`.
- Add `gdrive:reuseSession` handler and expose `window.televault.gdrive.reuseSession(sourceChatId)` in `electron/preload.js`.
- Add handler tests in `electron/lib/gdrive/__tests__/syncTargetVault.test.js` (or dedicated test).

## Step 4: Frontend Pure Helpers (TDD)
- File: `src/utils/gdriveWorkspaceState.js`
- Add `resolveReusableGDriveSessions(syncTargetChatId, syncTargets, personalLabel)` returning deduplicated/ordered list of other writable/personal targets that have `gdriveConnected === true`.
- Add `formatGDriveTargetOptionLabel(target, { personalLabel, readOnlyLabel })` to cleanly include connected email or read-only suffix in target dropdown options.
- Add unit tests in `src/utils/__tests__/gdriveWorkspaceState.test.js`.

## Step 5: Frontend Hook, Auth Form Recovery UI, Explorer Reset & i18n
- Files:
  - `src/i18n/locales.js` (add symmetric `vi` + `en` keys)
  - `src/screens/gdrive/useGDriveFolderExplorer.js` (reset folder navigation on `syncTargetChatId` change)
  - `src/screens/gdrive/useGDriveSyncState.js` (toast on target switch with/without reused auth, add `reuseGDriveSession` & `reusingSession` state)
  - `src/screens/gdrive/tabs/GDriveAuthForm.jsx` (add Target Vault Context + Selector bar and 1-click Reuse Session recovery banner at top)
  - `src/screens/gdrive/tabs/GDriveSettingsTab.jsx` (use `formatGDriveTargetOptionLabel` so dropdown displays connected email cleanly)
  - `src/screens/gdrive/index.jsx` (pass target/reuse props to `GDriveAuthForm`, fix scroll container `my-auto`, close settings drawer when disconnected)

## Step 6: Verification & Code Review
- Run `npm run test:all && npm run build`.
- Perform full structured code review (`requesting-code-review`), fix all Critical/Important findings, and re-run final verification.
