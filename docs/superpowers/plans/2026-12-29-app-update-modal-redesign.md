# Implementation Plan: AppUpdateModal UI Redesign

1. **Pure Helper & Unit Tests (TDD):**
   - Create `src/utils/__tests__/updateChangelog.test.js` covering:
     - Parsing `**Title.** Body`, `**Title:** Body`, plain text, and inline `**bold**` segments.
     - Filtering by `'all'`, `'new'`, `'improve'`, `'fix'`.
     - Computing category counts.
   - Implement `src/utils/updateChangelog.js` to pass all tests.
2. **i18n Parity (`src/i18n/locales.js`):**
   - Add symmetric `vi` and `en` keys for filter all, status pills, and item count.
3. **UI Implementation (`src/components/updater/AppUpdateModal.jsx`):**
   - Update header with version transition chip, status pill, and `h-8 w-8` ghost close button.
   - Add `Escape` key handler and backdrop click-to-close (disabled while `downloading || installing`).
   - Pin progress, downloaded-ready, and error banners outside the scroll container.
   - Render structured changelog cards with category filter chips and parsed bold titles.
4. **Review & Verification:**
   - Run `npm run test:all` and `npm run build`, inspect `git diff`, fix any review findings, and re-verify.
