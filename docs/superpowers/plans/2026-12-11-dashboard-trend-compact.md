# Dashboard Upload Trend Compact Redesign — Implementation Plan

Date: 2026-12-11
Design Spec: `docs/superpowers/specs/2026-12-11-dashboard-trend-compact-design.md`

## Steps
1. Write failing tests in `src/utils/__tests__/dashboardChartLayout.test.js` and implement `src/utils/dashboardChartLayout.js` (`computeChartLayout`).
2. Update `src/components/DashboardUploadChart.jsx` to use `ResizeObserver` + `computeChartLayout` at fixed `128px` height.
3. Update `src/screens/DashboardScreen.jsx` and `src/index.css` to the `.gd-dashboard-hero` Bento layout.
4. Run `npm run test:all && npm run build && git status -sb`.
