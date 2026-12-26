# Trash Restore Confirmation & Loading Dialog Design

## Context
The Trash action (`moveToTrash`) uses `DialogContext.confirm` + `ConfirmDialog` with full-screen interaction locking (`busy` disables backdrop click, `Escape`, Cancel, and Confirm buttons, showing an inline spinner + `busyLabel` in the Confirm button, with no progress bar) and refreshes the Vault immediately in `finally`.

Restoring items from Trash (`handleRestoreSelected`, `handleRestoreFile`, `handleRestoreFolder`) previously executed `vaultApi.restore(...)` immediately without a confirmation dialog or screen-locking loading state.

## Decision
Reuse `DialogContext.confirm` + `ConfirmDialog` with an optional `variant: 'danger' | 'primary'` prop rather than building a separate restore dialog component.

### Visual & UX
- **Variant `primary`**: Uses `.gd-dialog-icon--primary` (soft primary tint + primary color), a `rotate-ccw` restore SVG icon, and `.gd-dialog-btn--primary` for the confirm button.
- **No progress bar**: Matches the updated Trash confirm dialog — keeps only the inline spinner + `busyLabel` inside the Confirm button while locking the entire screen.
- **Immediate refresh**: Always runs `await vault?.refresh?.()` in `finally`.
- **Error handling**: Captures failures and surfaces `alert(t('restoreFailedTitle'), restoreError)` after the confirm dialog closes so the user never misses a partial/failed restore.
- **Guard**: Adds `restoreBusy` state in `useVaultActions` and includes it in `SelectionBar` action guards in `VaultShell.jsx`.

## Alternatives Considered
1. **Separate `RestoreConfirmDialog` component**: Duplicated portal/accessibility/locking logic from `ConfirmDialog`. Rejected.
2. **Danger styling for restore**: Restore is constructive/reversible, so `primary` tone matches user expectations better than warning red. Rejected.
