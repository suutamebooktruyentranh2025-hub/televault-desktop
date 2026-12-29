# Design Spec: AppUpdateModal UI Redesign

**Date:** 2026-12-29
**Component:** `src/components/updater/AppUpdateModal.jsx`

## Problem Statement
The current `AppUpdateModal` ("Bản cập nhật mới") has several visual and UX issues:
1. Raw Markdown `**...**` syntax in changelog items is rendered literally as asterisks.
2. Narrow `max-w-lg` width causes long Vietnamese changelog items to wrap into dense 4–5 line blocks with tiny `text-xs` typography and inconsistent dot/badge alignment.
3. Download progress and "Ready to install" banners sit inside the scrollable changelog container, so they scroll out of view when reading release notes.
4. Header lacks version transition context (`currentVersion → latestVersion`) and status pill, while modal lacks `Escape` / backdrop-click dismissal.

## Chosen Approach
Refactor `AppUpdateModal.jsx` with a dedicated pure helper `src/utils/updateChangelog.js`:
- **Structured Changelog Parsing:** Extract leading `**Title.**` / `**Title:**` and inline bold segments into structured `{ title, body }` / segments so no raw `**` markers appear.
- **Categorized Filter Toolbar:** Add compact filter chips (`All`, `New`, `Improvement`, `Fix`) using `--gd-primary-soft` active styling, shown when multiple categories exist.
- **Pinned Status Banner:** Move downloading progress, downloaded-ready banner, and error alert to a `shrink-0` slot between Header and Changelog Toolbar.
- **Polished Header & Footer:** Expand modal to `max-w-2xl`, add `v{current} → v{latest}` transition chip + file size + status pill, `h-8 w-8` ghost close button, `Escape` + backdrop-click close (when not busy), and consistent Tier 1/Tier 3 CTA hierarchy.
