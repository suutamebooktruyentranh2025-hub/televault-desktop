# Implementation Plan: Single Stop Scan Button & Redesigned Live Discovery Feed

**Spec:** `docs/superpowers/specs/2026-12-24-gdrive-live-scan-redesign-design.md`

1. Write design spec and plan documents.
2. **TDD (RED -> GREEN):** Add tests for `getScanPhaseProgress` and `filterLiveScanItems` in `src/utils/__tests__/gdriveWorkspaceState.test.js`, then implement them in `src/utils/gdriveWorkspaceState.js`.
3. Add symmetric `vi` and `en` i18n keys (`gdriveLiveFeedFilterAll`, `gdriveLiveFeedEmptyType`) in `src/i18n/locales.js`.
4. Remove duplicate `Dừng quét` button and `onAbortScan` prop from `GDriveLiveActivityStrip.jsx` and its call site in `src/screens/gdrive/index.jsx`.
5. Redesign `GDriveLiveScanFeed.jsx` with rounded card framing, 2px top progress bar, SVG icons, type filter chips, smooth-ring search, and clean 3-column sticky-header table.
6. Verify i18n parity, review `git diff`, and run `npm run test:all && npm run build && git status -sb`.
