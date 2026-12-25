# Folder & Image Cover Thumbnails — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `test-driven-development` (RED-GREEN-REFACTOR) for every logic/service task and `verification-before-completion` before final sign-off.

**Goal:** Enable Crawler-PC-style folder cover thumbnails and lazy image thumbnails across Telegram Vaults (Personal, Multi-Vault, Shared Vaults, Stories view, Tag filter, Search grid) and the Google Drive Explorer tab.

**Architecture:** Pure single-pass cover & format detection in `@televault/core` + SQLite batch cover lookup for Google Drive cache nodes, backed by a silent bounded-concurrency `CoverCacheService` (`nativeImage` resize to `<userData>/covers/`, served via `tv-local://`) and viewport-lazy `aspect-[2/3]` bookshelf cards in React.

---

### Task 1: Pure Cover & Format Picker in `@televault/core`
- **Files:**
  - Create: `packages/televault-core/src/coverPicker.js`
  - Modify: `packages/televault-core/src/vaultTree.js`
  - Modify: `packages/televault-core/src/index.js`
  - Test: `packages/televault-core/__tests__/coverPicker.test.js`
- **Steps (TDD):**
  1. Write failing unit tests in `coverPicker.test.js` covering:
     - Direct cover stem priority (`cover.jpg` > `poster.png` > `001.jpg`).
     - Wrapper/chapter subfolder cover fallback (`Series/CBZ/cover.jpg`, `Series/Chap 1/01.webp`).
     - Non-hijacking of collection folders (`Manga/Midnight/cover.jpg` must NOT become `Manga/`'s cover when `Manga/` has multiple unrelated series subfolders, while `Midnight/` DOES get `cover.jpg`).
     - Exclusion of hidden/macOS metadata (`._cover.jpg`, `.DS_Store`), 0-byte files, multi-part files, and files `> 20 MB`.
     - Volume format extraction (`['cbz', 'mobi']` ordered by `FORMAT_ORDER`).
     - Single-pass integration in `buildFolderListingMetadata` returning `coverMessageId`, `coverLocalPath`, and `formats`.
  2. Run `npm test` -> verify RED.
  3. Implement `coverPicker.js`, wire into `buildFolderListingMetadata` and export from `@televault/core`.
  4. Run `npm test` -> verify GREEN.

### Task 2: Silent Thumbnail Cache Service (`CoverCacheService`)
- **Files:**
  - Create: `electron/lib/cover/coverCacheService.js`
  - Test: `electron/lib/cover/__tests__/coverCacheService.test.js`
- **Steps (TDD):**
  1. Write failing unit tests in `coverCacheService.test.js` covering:
     - Immediate disk cache hit without network calls (`getCachedVaultCoverPath`, `getCachedGDriveCoverPath`).
     - Local `entry.localPath` fast-path resizing without TDLib download.
     - TDLib `document.thumbnail` preference over full document download, fallback to full document when `thumbnail` is absent, rejection of files `> 20 MB` or multi-part entries.
     - Concurrency limiting (`maxConcurrency`), in-flight request deduplication, and negative failure cooldown cache.
     - Google Drive cover download + `gdrive_manifest` cross-check fast-path + path traversal rejection for invalid IDs.
  2. Run test file with Electron node test runner -> verify RED.
  3. Implement `CoverCacheService` with injectable `imageProcessor` (defaulting to Electron `nativeImage` resize `width <= 360`, JPEG `84`, with safe raw image copy fallback when `nativeImage` returns empty).
  4. Re-run tests -> verify GREEN.

### Task 3: Vault & Google Drive Listing + Cover IPC Integration
- **Files:**
  - Modify: `electron/lib/vault/listing.js`
  - Modify: `electron/lib/ipc/vault/browseHandlers.js`
  - Modify: `electron/lib/ipc/vault/index.js`
  - Modify: `electron/lib/ipc/sessionHandlers.js`
  - Modify: `electron/lib/db/indexDb.js`
  - Modify: `electron/lib/ipc/gdriveHandlers.js`
  - Modify: `electron/preload.js`
  - Test: `electron/lib/vault/__tests__/browseCoverListing.test.js`
  - Test: `electron/lib/gdrive/__tests__/gdriveCoverChildren.test.js`
- **Steps (TDD):**
  1. Write failing tests verifying:
     - `vault:getListing`, `sharedVault:getListing`, `vault:getFlatStories`, and `vault:getFoldersDetails` return `coverMessageId`, `coverLocalPath` (resolved against cached cover store; Shared Vault does not leak raw uploader `localPath` unless verified on local disk/cover cache), and `formats`.
     - `vault:getCoverThumbnail` resolves covers for both Personal Vault (`chatId: null`) and Shared Vault (`chatId: -100...`).
     - `indexDb.gdriveCacheFolderChildren` attaches `coverDriveFileId`, `formats`, and `folderTotalSize` to folder items EVEN when `hideIgnored = true` and `ignored_extensions = 'jpg, png'`.
     - `gdrive:getCoverThumbnail` downloads and caches Drive cover thumbnails.
  2. Run tests -> verify RED.
  3. Implement listing enrichment, SQLite batch cover/format rollup in `gdriveCacheFolderChildren`, IPC handlers, and `preload.js` bridge methods (`vault.getCoverThumbnail`, `gdrive.getCoverThumbnail`).
  4. Run tests -> verify GREEN.

### Task 4: Frontend Lazy Cover Hook, i18n, Vault Bookshelf Grid & GDrive Cover Grid
- **Files:**
  - Create: `src/utils/coverUrl.js`
  - Create: `src/utils/__tests__/coverUrl.test.js`
  - Create: `src/hooks/useCoverThumbnail.js`
  - Modify: `src/i18n/locales.js`
  - Modify: `src/index.css`
  - Modify: `src/components/BrowserScreen.jsx`
  - Modify: `src/components/SearchResultsBody.jsx`
  - Modify: `src/components/vault/VaultContentArea.jsx`
  - Modify: `src/screens/gdrive/components/GDriveFolderDetail.jsx`
- **Steps (TDD):**
  1. Write failing unit tests in `src/utils/__tests__/coverUrl.test.js` for cover cache key formatting, format badge formatting (`['cbz', 'mobi'] -> 'CBZ · MOBI'`), image extension detection, and LRU cache helpers; update/run `localesParity.test.js`.
  2. Run tests -> verify RED.
  3. Implement `coverUrl.js`, `useCoverThumbnail.js` (shared `IntersectionObserver` + LRU cache), symmetrical `vi`/`en` keys in `locales.js`, theme-aware cover card styles in `src/index.css`, Crawler-PC-style `FolderGridCard` + lazy `FileGridCard` in `BrowserScreen.jsx` & `SearchResultsBody.jsx`, and List/Grid Cover view toggle + `GDriveCoverGrid` in `GDriveFolderDetail.jsx`.
  4. Run `npm run test:all` and `npm run build` -> verify GREEN.

### Task 5: Structured Code Review & Final Verification
- Review full `git diff` via `requesting-code-review`, fix any Critical/Important findings with regression tests, and run chained `npm run test:all && npm run build && git status -sb`.
