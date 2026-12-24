# Design Spec: Fix Missing Subscribed Folder After Scoped Scan

**Date:** 2026-12-24  
**Scope:** `electron/lib/gdrive/gdriveApi.js`, `electron/lib/gdrive/gdriveCacheIndexer.js`, `electron/lib/db/indexDb.js`

## Problem Statement

When a user subscribes to two folders (e.g., `Danh sách 2024` and `Danh sách 2025`), scanning can end up showing only `Danh sách 2025` while `Danh sách 2024` is missing.

## Root Causes
1. **Google Drive folder shortcuts not resolved:** A folder shortcut (`mimeType: 'application/vnd.google-apps.shortcut'`, `shortcutDetails.targetMimeType: 'application/vnd.google-apps.folder'`) is not traversed into `shortcutDetails.targetId`, returning `[]`.
2. **No retry on transient `listFolder` / `5xx` / timeout errors:** `GDriveApi._get` only retries `429`, and `fetchScopedIndex` silently skips a folder on any non-401 error.
3. **`hideIgnored` hides 0-file subscribed root folders:** In `gdriveCacheFolderTree('root', { hideIgnored: true })`, `if (hideIgnored && totalFiles === 0) continue;` hides even explicitly subscribed root folders when empty or when all files match ignored rules.
4. **BFS worker pool exits prematurely:** Workers exit when `queue.length === 0` even if another worker is still awaiting `listFolder` and will enqueue more subfolders.

## Selected Approach
- Resolve folder shortcuts in both `gdriveApi.listFolder` and `fetchScopedIndex` (root subscriptions with `isFolder: true` or `false`, plus nested child shortcuts) with cycle detection on `targetId || id`.
- Retry transient `500`/`502`/`503`/`504`/timeout errors in both `GDriveApi._get` (up to 2 retries) and `fetchScopedIndex` (abort-aware, up to 2 retries).
- Keep the concurrent BFS pool alive using an `inFlight` counter + waiter callbacks until `queue.length === 0 && inFlight === 0`.
- Keep explicitly subscribed root folders visible in `gdriveCacheFolderTree('root', { hideIgnored: true })` even when `totalFiles === 0`, while continuing to hide unsubscribed 0-file folders.
