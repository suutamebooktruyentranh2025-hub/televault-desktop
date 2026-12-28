# Unified UI Across All 7 Tabs — Design Spec

## Goal
Bring all 7 tabs of TeleVault Desktop (*My Vault*, *Phiên bản*, *Trùng lặp*, *Google Drive*, *Tác vụ tải*, *Tổng quan*, *Cài đặt*) into one cohesive visual system obeying `ui-style.md`, `i18n.md`, `dropdown.md`, `confirm-loading-dialog.md`, and `floating-tooltip.md`.

## Core Architectural Decisions
1. **Two Layout Archetypes**:
   - **Archetype A — Explorer Flush** (*My Vault*, *Shared Vaults*, *Trash*): 56px `DriveTopBar` → 40px Breadcrumb Bar → full-bleed high-density table / 4:5 grid.
   - **Archetype B — Workspace Canvas** (*Versions*, *Duplicates*, *Google Drive*, *Transfers*, *Dashboard*, *Settings*): 56px `DriveTopBar` → unified `WorkspaceSubHeader` (`bg-[var(--gd-surface)] border-b border-[var(--gd-border)] px-4 py-2.5`) → `bg-[var(--gd-bg)] p-3 sm:p-4` wrapping `rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs` card panels/tables.
2. **Uniform `36px` (`h-9`) & `rounded-xl` Controls**:
   - All sub-tab pills, toolbar filter inputs, custom selects, action buttons, and header utility icon buttons use `h-9` (`36px`) and `rounded-xl` (eliminating `32px`/`38px` height drift and `rounded-full`/`rounded-lg` mixing). Compact table row actions use `h-8` (`32px`).
   - Only the global `DriveTopBar` search composer keeps its signature pill shape.
3. **3-Tier Primary Hierarchy & Semantic Danger**:
   - **Tier 1 (Solid Primary)**: Max 1–2 primary CTAs per screen (`Quét ngay`, `Đồng bộ`, `Quét lại`).
   - **Tier 2 (Soft Primary)**: Active sub-tabs, active chart mode/range toggles in *Dashboard*, and secondary constructive row actions like `Giữ bản này` in *Duplicates*.
   - **Semantic Danger**: Destructive batch actions like `Xóa đã chọn` in *Duplicates* and `Xóa vĩnh viễn` in *Versions* use soft danger tint (`--gd-danger-soft`), never solid Primary blue.
4. **Shared Primitives & Zero Duplication**:
   - `src/utils/workspaceUi.js`: Pure helpers (`getSubTabButtonClass`, `getActionButtonClass`, `splitFileDisplayPath`).
   - `src/components/WorkspaceSubHeader.jsx`: Standard sub-toolbar wrapper for Archetype B screens.
   - `src/components/BulkSelectionStrip.jsx`: Standard Soft Primary bulk selection bar with `.gd-row-checkbox`.
   - Remove duplicate local `FloatingTooltip` definitions in `TransferScreen.jsx` and `gdrive/index.jsx` in favor of `TooltipButton`; replace Unicode arrows (`↑/↓`), emoji card headers, and native `title="..."` attributes with crisp `strokeWidth={1.8}` SVGs, `TooltipButton`, and `applyConditionalTruncationTitle`.
