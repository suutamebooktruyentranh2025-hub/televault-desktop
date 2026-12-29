# Design Spec: Unify TransferScreen UI with Google Drive Activity

**Date:** 2026-12-29
**Scope:** `src/utils/transferViewState.js`, `src/components/PaginationFooter.jsx`, `src/screens/TransferScreen.jsx`, `src/i18n/locales.js`

## Design
1. **3-Tab Split:** Separate `failed` and `done` tasks into `errors` and `history` tabs alongside `active` (`Đang truyền tải | Lỗi | Lịch sử`), while keeping `finished`/`filteredFinished` in `summarizeTransferTasks` for backward compatibility.
2. **Direction Filter & Separated Speeds:** Filter by `task.kind` (`all | upload | download`) using `SettingsSelect`, and compute separate `downloadSpeedBps` and `uploadSpeedBps` in `summarizeTransferTasks` (no spin icon on header).
3. **Unified Table & Pagination:** Reuse `getFileExtensionBadge` for extension chips, show `totalBytes` size column, and pin shared `PaginationFooter` (`25 / 50 / 100 / 200` rows/page) at the bottom of the table card.
