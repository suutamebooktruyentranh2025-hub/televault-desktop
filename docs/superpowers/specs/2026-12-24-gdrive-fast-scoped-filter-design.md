# Design Spec: Fast Flat-Scan + In-Memory Subtree Filter for Scoped Google Drive Indexing

**Date:** 2026-12-24  
**Scope:** `electron/lib/gdrive/gdriveCacheIndexer.js`, `electron/lib/gdrive/gdriveScanner.js`

## Root Cause

Diagnostic inspection of the user's real Google Drive cache showed:
- `Danh sách 2024` has **1,974 subfolders** (19,740 nodes) and `Danh sách 2025` has **1,620 subfolders** (20,252 nodes) — **3,594 subfolders total**.
- Per-folder BFS (`api.listFolder` per folder) made **~3,594 HTTP requests**, hitting rate limits/timeouts that dropped `Danh sách 2024` (leaving only 1 root node with 0 children).
- By contrast, `api.listAllFilesFlat` fetches all ~54,000 Drive nodes in **~55 HTTP requests (~10–15 seconds)**.

## Selected Architecture

1. **`filterNodesToSubscriptions(formattedNodes, enabledSubs)` (`gdriveCacheIndexer.js`):**
   - Walks `parentId` up to the root (with cycle guard) to keep every node belonging to any enabled subscription (`sub.driveId` or its `shortcutTargetId`).
   - Anchors top-level subscribed nodes (whose parent is not itself in the kept set) at `parentId: 'root'`.
   - Excludes 100% of unsubscribed folders/files (e.g., `Danh sách 2026`) before persisting to SQLite.
2. **Fast Path in `fetchScopedIndex`:**
   - When `typeof api.listAllFilesFlat === 'function'` and `!opts.forceBfs`, fetches all raw nodes in ~55 requests, filters in memory via `filterNodesToSubscriptions`, streams progress, and persists only subscribed subtrees (`cache_scope = 'subscribed'`).
   - Keeps the concurrent BFS `listFolder` path as fallback when `listAllFilesFlat` is unavailable, `opts.forceBfs` is true, or any subscribed folder is missing from the flat listing.
3. **Scanner (`gdriveScanner.js`):**
   - Uses `fetchScopedIndex` whenever `subs.length > 0 && (typeof api.listAllFilesFlat === 'function' || typeof api.listFolder === 'function')`.
