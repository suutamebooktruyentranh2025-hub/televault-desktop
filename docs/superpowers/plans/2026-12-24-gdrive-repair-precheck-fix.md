# Implementation Plan: Fix False "Khôi phục tên trong Vault" Error on Scan Drive

**Spec:** `docs/superpowers/specs/2026-12-24-gdrive-repair-precheck-fix-design.md`

1. Write design spec and plan documents.
2. **TDD (RED -> GREEN):** Add tests for `resolvePreScanRepairAction` in `src/utils/__tests__/gdriveWorkspaceState.test.js` and implement it in `src/utils/gdriveWorkspaceState.js`.
3. Update `gdrive:repairPaths` in `electron/lib/ipc/gdriveHandlers.js`, `handleScanNow` in `src/screens/gdrive/useGDriveSyncState.js`, and `gdriveRepairStale` in `src/i18n/locales.js`.
4. Run `npm run test:all && npm run build && git status -sb` and report the summary.
