# Design Spec: Scoped Google Drive Scan for Subscribed Folders

**Date:** 2026-12-24  
**Scope:** `electron/lib/gdrive/gdriveApi.js`, `electron/lib/gdrive/gdriveCacheIndexer.js`, `electron/lib/gdrive/gdriveScanner.js`

## Problem Statement

When users enable specific folders in Settings (for example, `Danh sách 2024` and `Danh sách 2025` inside **Shared with me**, leaving `Danh sách 2026` unselected), clicking **Quét Drive** calls `fetchFullIndex`, which queries `trashed = false` across the entire Drive. As a result, `Danh sách 2026` is still downloaded into the cache, shown in the real-time discovery feed, and listed in the Folder Explorer (even though only 2024/2025 are synced).

## Selected Approach

Use a **Scoped Subscription Indexer** (`fetchScopedIndex`) whenever enabled subscriptions exist (`subs.length > 0`) and `api.listFolder` is available, falling back to `fetchFullIndex` when no enabled subscriptions exist:

1. **Abortable `listFolder` (`gdriveApi.js`):**
   - Accepts `{ signal }` and checks `opts.signal?.aborted` before every page request.
   - Includes `shortcutDetails` in `FIELDS_FILE` and maps `shortcutTargetId`.
2. **`fetchScopedIndex(api, db, subs, onProgress, { signal, concurrency = 5 })` (`gdriveCacheIndexer.js`):**
   - Anchors each enabled subscription at `parentId: 'root'`.
   - For folder subscriptions, runs a concurrent BFS worker pool (`concurrency = 5`) with cycle detection (`visited` Set) calling `api.listFolder(folderId, { signal })` to collect every nested subfolder and file at all depths.
   - For single-file subscriptions, fetches metadata via `api.getFile(sub.driveId)`.
   - Deduplicates in a `Map` (`nodesById`). If a subscribed folder is also found inside another subscribed folder, re-parents it to the discovered parent so the tree stays exact without duplicates.
   - Skips inaccessible subfolders (403/404) with a warning while rethrowing abort and auth (401) errors.
   - Streams `onProgress({ phase: 'fetching', loadedCount, currentFolder, recentItems })` per folder.
   - Shares `persistIndexNodes(...)` with `fetchFullIndex` to materialize paths, clear/upsert `gdrive_cache_nodes` in chunks of 2,000, update `changes_page_token`, and record `cache_scope` (`'subscribed'` vs `'full'`).
3. **Scanner integration (`gdriveScanner.js`):**
   - Both `scanNow` (when `shouldFetchIndex` is true) and the delta-poll `410` rebuild path call `fetchScopedIndex` when `subs.length > 0 && typeof this.api?.listFolder === 'function'`, else fall back to `fetchFullIndex`.
