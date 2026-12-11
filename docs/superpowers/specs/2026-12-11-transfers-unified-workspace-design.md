# Transfers Tab — Unified Workspace Redesign (Option A)

Date: 2026-12-11
Repository: `televault-desktop`

## 1. Problem
`TransferScreen.jsx` used a legacy `gd-settings` layout with a fixed `h-[320px]` table container, underline tabs, and a separate summary card, making it visually inconsistent with the redesigned Google Drive and Dashboard screens.

## 2. Solution (Option A — Unified Workspace)
1. **Unified `h-9` Header Bar**: 2 Soft Primary tabs (`Đang truyền tải` / `Lịch sử & Lỗi`) with crisp SVG icons and count badges, plus search input and contextual batch actions (`Retry all failed`, `Clear finished`).
2. **Slim Live Progress Strip**: Shown only when active transfers are running, displaying active count, combined transfer speed, inline progress bar, and average percentage.
3. **Full-Height Transfer Table**: Fills remaining viewport height cleanly with inline progress bars, clean rounded status pills, and Floating Dark Bubble tooltips on row actions.
