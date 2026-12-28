# Fix Main-Process Uncaught `ENOENT` on GDrive Pause — Implementation Plan

1. **TDD (`electron/lib/vault/__tests__/streamHash.test.js`)**
   - Add regression tests for pre-aborted `signal` and mid-open abort followed by immediate `fs.unlinkSync`.
   - Run and confirm RED.
2. **Implement fix**
   - Update `electron/lib/vault/streamHash.js` (early abort check, `createHashAbortError()`, attach `error` listener before abort handling).
   - Update `electron/lib/gdrive/gdriveFileUploader.js` (early `if (signal?.aborted) throw createAbortError();` before `fs.statSync(tempPath)`).
   - Re-run `streamHash.test.js` and confirm GREEN.
3. **Verify & review**
   - Run `npm run build && npm run test:all`.
   - Inspect `git diff` across modified files.
