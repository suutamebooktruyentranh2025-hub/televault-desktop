# Folder & Image Cover Thumbnails (Vault & Google Drive Explorer) — Design Spec

- **Date:** 2026-12-25
- **Status:** Approved (Autonomous `/auto-dev` selection)
- **Reference Prior Art:** Crawler PC Google Drive Library (`gdriveIndexer.js`, `gdriveCoverProtocol.js`, `electron/ipc/gdrive.js`, `GDriveLibraryView.jsx`)

## 1. Intent & Problem Statement

Most folders in the user's library (both synced into Telegram Vaults — Personal & Shared — and scanned in the Google Drive tab) contain a cover image (`cover.jpg`, `poster.png`, `folder.jpg`, or direct/wrapper images alongside `.cbz`, `.mobi`, `.pdf`, `.epub` files). Previously:

1. **No folder cover detection:** Folder listings (`vault:getListing`, `sharedVault:getListing`, `vault:getFlatStories`, `vault:getFoldersDetails`, and `gdrive:queryFolderChildren`) did not identify cover images or volume format badges (`CBZ · MOBI`).
2. **No silent thumbnail pipeline:** Indexed Telegram entries have `local_path = NULL` until downloaded, and `vault:getLocalPath` enqueued noisy full-file jobs into the user-visible Transfer Queue (and did not support Shared Vaults).
3. **Broken `file://` image previews:** `FileGridCard` and `SearchResultsBody` used raw `file://` URLs instead of `tv-local://` (`toTvLocalUrl`) and lacked on-demand thumbnail loading when `localPath` was absent.
4. **No Grid/Cover view in Google Drive Explorer:** `GDriveFolderDetail` rendered only a table view despite already storing every Drive folder, image, and volume node in `gdrive_cache_nodes`.

## 2. Evaluated Approaches

### Approach A — Eager Cover Download During Scan (Rejected)
- **Description:** Download and resize all folder covers during `ChannelService.scanHistory` and `GDriveCacheIndexer.fetchFullIndex`.
- **Trade-offs:** Instant first grid render, but triggers thousands of TDLib / Drive API downloads on 1,600–20,000-folder libraries, causing `FLOOD_WAIT`, slow scans, and wasted disk usage.

### Approach B — Reuse `vault:getLocalPath` & `TransferQueue` (Rejected)
- **Description:** Have each folder card call `vault:getLocalPath(coverMessageId)`.
- **Trade-offs:** Minimal backend code, but pollutes `TransferScreen` with cover downloads, fails on Shared Vaults, downloads full multi-MB images instead of TDLib server thumbnails, and leaves Google Drive Explorer unsupported.

### Approach C — Zero-I/O Cover Index + Silent Bounded Thumbnail Cache + Bookshelf Cover Cards (Selected)
- **Description:**
  1. Pure, single-pass cover & format detection in `@televault/core` (`coverPicker.js`) and batched SQLite cover/format lookup in `indexDb.gdriveCacheFolderChildren`.
  2. Dedicated `CoverCacheService` (`electron/lib/cover/coverCacheService.js`) with bounded concurrency (`4`), in-flight deduplication, negative failure cooldown, TDLib `document.thumbnail` fast-path (`downloadFile` with `synchronous: true`, fallback to image document `<= 20 MB`), Google Drive cover download + manifest cross-check, and `nativeImage` JPEG resizing (`maxWidth: 360`, quality `84`) persisted under `<userData>/covers/`, served via existing `tv-local://`.
  3. Crawler-PC-style `aspect-[2/3]` bookshelf cover cards in `BrowserScreen` Grid view (My Vault, Shared Vaults, Stories scope, Tag filter), lazy `FileGridCard` / `SearchResultsBody` image thumbnails, and a new List/Grid Cover toggle in `GDriveFolderDetail`.
- **Why selected:** Highest visual impact, zero scan overhead, zero Transfer Queue noise, full Personal + Shared Vault + Google Drive parity, and zero new native npm dependencies.

## 3. Architecture & Data Flow

### 3.1 Pure Cover & Format Detection (`packages/televault-core/src/coverPicker.js`)
- **Supported Cover Extensions:** `jpg`, `jpeg`, `png`, `webp`, `gif`, `bmp`, `avif`.
- **Supported Format Badges:** `cbz`, `mobi`, `pdf`, `epub`, `cbr`, `azw3`, `zip`, `rar` (ordered by priority, max 3 displayed).
- **Candidate Scoring (lower score wins):**
  1. Direct file in folder (`depth === 0`) with exact cover stem (`cover`, `poster`, `folder`, `thumb`, `thumbnail`, `front`, `bia`, `bìa`).
  2. Direct file in folder (`depth === 0`) matching folder title stem or containing cover hint keywords.
  3. Direct image file in folder (`depth === 0`), natural-sorted (`001.jpg` before `002.jpg`).
  4. 1-level wrapper/chapter subfolder (`depth === 1` where subfolder matches `isCoverWrapperSubfolder`, e.g., `CBZ`, `MOBI`, `Chap 1`, `Vol 1`, `Tập 1`, `Season 1`, `Trọn bộ`, `<Title> (CBZ)`) with exact/hinted cover or first natural-sorted image.
  - Excludes hidden files, macOS metadata (`._*`, `__MACOSX`, `.DS_Store`), directory markers, 0-byte files, multi-part archives, and files `> 20 MB`.
  - Prevents collection/category folders (e.g., `/Manga/` containing unrelated series subfolders) from hijacking a child series's cover unless `/Manga/` has its own direct cover image.

### 3.2 Listing Enrichment
- **Telegram Vaults (`vaultTree.buildFolderListingMetadata`, `listing.buildListing`, `browseHandlers.buildStories`, `browseHandlers.vault:getFoldersDetails`):**
  - Each folder object includes:
    - `coverMessageId: number | null`
    - `coverLocalPath: string | null` (pre-populated if cached thumbnail in `<userData>/covers/tg/<chatId>/<messageId>.jpg` or valid local file already exists on disk — `0 ms` render!)
    - `formats: string[]`
- **Google Drive Explorer (`indexDb.gdriveCacheFolderChildren`):**
  - For folder items on the current page, queries child nodes in `gdrive_cache_nodes` (ignoring `skippedFilterSql` for cover images so covers still appear even when image extensions are excluded from Telegram sync!) and attaches:
    - `coverDriveFileId: string | null`
    - `formats: string[]`
    - `folderTotalSize: number`

### 3.3 Silent Thumbnail Cache Service (`electron/lib/cover/coverCacheService.js`)
- **Paths:**
  - Telegram: `<userData>/covers/tg/<sanitizedChatId>/<messageId>.jpg` (or original safe ext fallback if `nativeImage` returns empty for exotic formats like `.avif`).
  - Google Drive: `<userData>/covers/gdrive/<driveFileId>.jpg`.
- **Security:**
  - Validates `chatId`, `messageId`, and `driveFileId` against strict allowlist regexes.
  - Verifies path containment inside `<userData>/covers` and rejects symlinks.
  - Writes atomically via temp file + `fs.renameSync` and cleans temp artifacts in `finally`.
- **Concurrency & Resilience:**
  - Max 4 concurrent Telegram cover downloads and 4 concurrent Drive cover downloads.
  - In-flight `Map` deduplicates simultaneous requests for the same cover.
  - Negative cache (`60s` TTL) avoids re-fetching missing/broken covers during rapid scrolling.
- **IPC Endpoints:**
  - `vault:getCoverThumbnail({ chatId, messageId })` -> `{ ok: true, path }` | `{ ok: false, error }`
  - `gdrive:getCoverThumbnail({ driveFileId })` -> `{ ok: true, path }` | `{ ok: false, error }`

### 3.4 Frontend Lazy Loading & UI Components
- **`useCoverThumbnail` (`src/hooks/useCoverThumbnail.js`):**
  - Shared `IntersectionObserver` (`rootMargin: '240px 0px'`) + in-memory LRU cache (`2000` entries).
  - Returns `{ coverUrl, loading, failed }` where `coverUrl` uses `toTvLocalUrl(localPath)`.
- **Vault Grid View (`src/components/BrowserScreen.jsx` & `src/components/SearchResultsBody.jsx`):**
  - `FolderGridCard`: upgraded to Crawler-PC-style `aspect-[2/3]` portrait cover card with format badge (`CBZ · MOBI`), hover/active selection checkbox, quick menu (`⋮`), graceful stylized cover placeholder when no cover exists, 2-line title with conditional truncation tooltip, item count + total size + modified date, and quick footer actions (Open folder, Tags, Download). Preserves single-click select, double-click open, Ctrl/Shift multi-select, drag-and-drop move (`drop-target`), and context menu.
  - `FileGridCard` & `SearchResultsBody` grid cards: use `useCoverThumbnail` + `toTvLocalUrl` so image files in Personal & Shared Vaults render lazy thumbnails reliably in dev and production.
- **Google Drive Explorer (`src/screens/gdrive/components/GDriveFolderDetail.jsx`):**
  - Adds List / Grid view toggle (`televault_gdrive_view_mode` in `localStorage`).
  - Grid mode renders `GDriveCoverGrid` with `aspect-[2/3]` cover cards, `CBZ · MOBI` format badge, sync status pill (`Synced` / `x/y` / `Pending`), file count + total size + modified date, and 3 quick footer actions (Sync to Vault, Open in Vault, Open on Google Drive).

## 4. Non-Goals & Constraints
- **No automatic background full-library cover crawl:** Thumbnails download strictly on-demand as cards enter (or near) the viewport.
- **No extra native npm packages:** Uses Electron's built-in `nativeImage` so macOS and Windows builds require zero native module changes.
- **Strict i18n parity:** Every new UI string and tooltip key must exist identically in both `vi` and `en` inside `src/i18n/locales.js`.
