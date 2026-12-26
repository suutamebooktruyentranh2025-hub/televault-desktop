# Confirm & Loading Dialog Rule Audit Design

## Context
`.agents/rules/confirm-loading-dialog.md` standardizes confirmation flows on `DialogContext.confirm` + `ConfirmDialog` with:
- Semantic `variant` (`'danger'` or `'primary'`) and explicit `title` / `confirmLabel`
- Async `onConfirm` with full-screen interaction lock, inline button spinner + `busyLabel`, and NO progress bar
- Immediate `refresh()` in `finally`, deferred `alert(...)` after dialog close, busy guards against duplicate actions
- Full symmetric `vi` / `en` i18n keys in `src/i18n/locales.js`

## Audit Summary (All 17 `confirm(...)` sites)
- **Already compliant (2)**:
  - `useVaultActions.js`: `moveToTrash` (danger), `restoreItems` (primary — add `icon: 'restore'`)
- **Converted to full `onConfirm` screen-locking loading dialogs (12)**:
  1. `useVaultActions.js`: `handleEmptyTrash` (danger)
  2. `useVaultActions.js`: `handleDeleteForeverSelected`, `handleDeleteForeverFile`, `handleDeleteForeverFolder` via unified `deleteForeverItems` (danger)
  3. `DuplicatesScreen.jsx`: `run_delete_forever` (danger)
  4. `useGDriveSyncState.js`: `handleAlignVaultPaths` (primary)
  5. `useGDriveSyncState.js`: `gdriveRepairPrompt` inside `handleScanNow` (primary, deferred `alert`)
  6. `gdrive/index.jsx`: `handleClearQueue` (danger)
  7. `gdrive/index.jsx`: Clear All Errors (danger)
  8. `gdrive/index.jsx`: Clear All History (danger)
  9. `SettingsScreen.jsx`: `handleImportBackup` (danger)
  10. `SettingsScreen.jsx`: `handleSignOutTelegram` (danger)
  11. `TelegramAuthScreen.jsx`: backup import button (danger)
  12. `UploadBoostSettings.jsx`: `handleRemoveBot` (danger)
  13. `DriveSidebar.jsx`: switch account (primary)
  14. `VaultContentArea.jsx`: `handleDeleteTag` (danger)
- **Upgraded to `variant: 'primary'` + explicit `title`/`confirmLabel` WITHOUT screen lock (3 long-running cancellable background jobs)**:
  1. `VaultShell.jsx`: `handlePrefetchCovers`
  2. `GDriveFolderDetail.jsx`: `handlePrefetchDriveCovers`
  3. `VaultShell.jsx`: `handleRescanVault`

## Optional `icon` Prop
`ConfirmDialog` adds optional `icon = null`:
- When `variant === 'primary'` and `icon === 'restore'`, render the `rotate-ccw` SVG.
- When `variant === 'primary'` and no custom `icon`, render an info-circle SVG.
- When `variant === 'danger'`, keep the warning triangle SVG.
