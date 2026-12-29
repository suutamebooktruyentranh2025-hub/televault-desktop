# Design Spec: Separate Download & Upload Speeds on GDrive Header Strip

**Date:** 2026-12-29
**Scope:** `src/utils/gdriveActivityView.js`, `src/screens/gdrive/components/GDriveLiveActivityStrip.jsx`, `src/screens/gdrive/index.jsx`

## Root Cause
`gdriveCurrentSyncSpeedBps` sums `task.speedBps` across all active workers regardless of whether `task.phase` is `'download'` (Drive → local) or `'upload'` (local → Telegram). `GDriveLiveActivityStrip` renders that single summed number on the header, making it appear as if download and upload speeds are combined.

## Design
1. Extend `summarizeQueueTelemetry(gdriveActiveTasks, fallbackSync)` in `src/utils/gdriveActivityView.js` to return `downloadSpeedBps` and `uploadSpeedBps` alongside `totalSpeedBps`, `activeCount`, and `botCount`.
2. Pass `gdriveSyncPhase` to `GDriveLiveActivityStrip` in `src/screens/gdrive/index.jsx` for accurate fallback attribution when `gdriveActiveTasks` is empty.
3. Update `GDriveLiveActivityStrip.jsx` to render `↓ <downloadSpeed>` and `↑ <uploadSpeed>` separately whenever each direction is > 0 (falling back to single speed only if phase is unknown/other).
