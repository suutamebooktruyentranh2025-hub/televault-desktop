# Fix GDrive Sync Infinite Loop on Permanent Network/Integrity Failure — Implementation Plan

1. **Regression Tests (RED)**
   - Add `electron/lib/gdrive/__tests__/gdriveIntegrityLoop.test.js` covering:
     - Queue worker removes item (does not release back to queue) when `'network'` error exhausts `maxRetries`.
     - Queue worker removes item when `'timeout'` error exhausts `maxRetries`.
     - `_syncFile` refreshes stale `md5Checksum`/`size` via `api.getFile` once on `Download md5 mismatch` and succeeds.
     - `_syncFile` rethrows original error when `api.getFile` returns unchanged `md5Checksum` and `size`.
   - Run test and confirm RED.

2. **Implementation (GREEN)**
   - `electron/lib/gdrive/gdriveQueueWorker.js`: add `permanentFail` flag and guard `else if (!permanentFail && (lastErrorType === 'timeout' || lastErrorType === 'network'))`.
   - `electron/lib/gdrive/gdriveFileUploader.js`: add `isDownloadIntegrityMismatch(err)` and one-shot `api.getFile` metadata refresh + fresh `resultHolder` retry inside `_syncFile`.
   - Re-run test and confirm GREEN.

3. **Verification & Review**
   - Run `npm run test:all && npm run build`.
   - Review `git diff` for edge cases (abort signal, `resultHolder` reset, temp cleanup, error types).
   - Fix any Critical/Important findings and run final verification without committing.
