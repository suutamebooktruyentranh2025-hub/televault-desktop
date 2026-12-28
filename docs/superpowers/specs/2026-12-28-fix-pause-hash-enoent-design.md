# Fix Main-Process Uncaught `ENOENT` on GDrive Pause During Hashing

## Root Cause
In `electron/lib/vault/streamHash.js`:
1. `sha256Stream(filePath, { onProgress, signal })` calls `fs.statSync(filePath)` and `fs.createReadStream(filePath)` before checking `signal?.aborted`.
2. When `signal.aborted` is already `true`, `if (signal?.aborted) { onAbort(); return; }` destroys the stream and returns **before** `readStream.on('error', ...)` is attached.
3. `gdriveFileUploader.js` catches the rejection and immediately deletes `tempPath` via `fs.unlinkSync(tempPath)` in its `finally` block.
4. On the next libuv tick, the already-queued `fs.open(tempPath)` fails with `ENOENT` and emits `'error'` on `readStream` with no listener attached, triggering an **Uncaught Exception** dialog in the Electron main process.

## Fix
1. Check `if (signal?.aborted) throw createHashAbortError()` at the top of `sha256Stream`, before touching the filesystem.
2. Attach `readStream.on('error', ...)` immediately after `fs.createReadStream(...)`, before attaching the abort listener or calling `onAbort()`.
3. Return an `AbortError`-named error (`err.name = 'AbortError'`) from `sha256Stream` on abort.
4. Add an early `if (signal?.aborted) throw createAbortError();` guard in `gdriveFileUploader.js` right after `downloadFile()` returns.
