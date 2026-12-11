# Dashboard Upload Trend — Compact Bento Hero Design (Option A)

Date: 2026-12-11
Repository: `televault-desktop`

## 1. Problem
`DashboardUploadChart` used a fixed `viewBox="0 0 640 220"` with `height: auto`, causing the chart height to scale proportionally with wide viewports (~400–480px tall), pushing `Top thư mục truyện` and `Top file` below the fold.

## 2. Solution
1. **Responsive Fixed-Height Chart (`DashboardUploadChart.jsx` + `dashboardChartLayout.js`)**:
   - Track container width via `ResizeObserver` so `viewBox` width matches the actual rendered width while keeping `height = 128px` fixed.
   - Prevents aspect-ratio inflation on wide screens and keeps axis labels crisp.
2. **Bento Hero Grid (`DashboardScreen.jsx` + `src/index.css`)**:
   - Place the 2 KPI cards (`Tổng số file`, `Tổng dung lượng`) in a compact left column (`220px–260px`) beside the `Xu hướng upload` card on desktop (`>= 1024px`), stacking cleanly on narrower screens.
   - Reduces vertical hero height by ~65% while preserving all toggles, tooltips, day-detail drilldown, and rank lists.
