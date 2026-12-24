# Design Spec: Fix False "Khôi phục tên trong Vault" Error on Scan Drive

**Date:** 2026-12-24  
**Scope:** `electron/lib/ipc/gdriveHandlers.js`, `src/utils/gdriveWorkspaceState.js`, `src/screens/gdrive/useGDriveSyncState.js`, `src/i18n/locales.js`

## Problem Statement

After opening the app and clicking **Quét Drive**, users can hit a confusing popup:
> **Khôi phục tên trong Vault** — *Dữ liệu đã thay đổi. Hãy quét lại Drive.*

### Root Cause
In `electron/lib/ipc/gdriveHandlers.js`, `gdrive:repairPaths` collapses three unrelated states into `{ busy: true }`:
```js
if (!svc?.vault || svc._syncInProgress || repairing) return { busy: true };
```
Then `handleScanNow()` in `src/screens/gdrive/useGDriveSyncState.js` turns **any** `plan?.busy` into `throw new Error(t('gdriveRepairStale'))`, aborting the scan the user just pressed and telling them to "scan Drive again".

## Selected Approach

1. **Return explicit status reasons from `gdrive:repairPaths`:**
   - `!svc` → `{ skipped: true, reason: 'service_unavailable' }`
   - `!svc.vault` → `{ skipped: true, reason: 'vault_not_ready' }`
   - `repairing` → `{ busy: true, reason: 'repairing' }`
   - `svc._syncInProgress` → `{ busy: true, reason: 'sync_in_progress' }`
2. **Pure decision helper `resolvePreScanRepairAction(plan)` (`src/utils/gdriveWorkspaceState.js`):**
   - `!plan || plan.skipped || (!plan.busy && !plan.count)` → `{ action: 'proceed' }`
   - `plan.busy && plan.reason === 'repairing'` → `{ action: 'abort', toastKey: 'gdriveRepairBusy' }`
   - `plan.busy` → `{ action: 'abort', toastKey: 'gdriveScanDisabledSyncing' }`
   - `plan.count > 0` → `{ action: 'prompt' }`
3. **Update `handleScanNow()`:**
   - On `abort`: show an accurate info toast and refresh state via `await load()` instead of showing the misleading repair modal.
   - On unexpected pre-check failure (before user confirmation): log a warning and proceed to `scanNow({ forceIndex: true })`.
4. **Clarify `gdriveRepairStale` copy (`vi` & `en`)** so if data truly changes mid-repair, the message points directly to the **Quét Drive / Scan Drive** button at the top right.
