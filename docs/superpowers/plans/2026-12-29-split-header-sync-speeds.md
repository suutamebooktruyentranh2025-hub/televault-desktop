# Implementation Plan: Separate Download & Upload Speeds on Header Strip

1. **TDD Helper (`src/utils/__tests__/gdriveActivityView.test.js` & `src/utils/gdriveActivityView.js`):**
   - Update `summarizeQueueTelemetry` tests to assert `downloadSpeedBps` and `uploadSpeedBps` for both `gdriveActiveTasks` and `fallbackSync`.
   - Implement `downloadSpeedBps` and `uploadSpeedBps` calculation in `summarizeQueueTelemetry`.
2. **Header Strip UI (`src/screens/gdrive/components/GDriveLiveActivityStrip.jsx` & `src/screens/gdrive/index.jsx`):**
   - Pass `gdriveSyncPhase` to `GDriveLiveActivityStrip`.
   - Render `↓ <downloadSpeed>` and `↑ <uploadSpeed>` separately in `GDriveLiveActivityStrip`.
3. **Review & Verification:**
   - Run `npm run test:all` and `npm run build`, inspect `git diff`, and verify cleanly.
