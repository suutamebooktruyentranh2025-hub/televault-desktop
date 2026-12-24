# Fix GDrive Header Progress Bar Disappearing After Switching Tabs — Design Spec

## Root Cause
- `VaultContentArea.jsx` keeps `<GDriveSyncScreen />` mounted across section switches (hiding it with CSS `invisible`), while `VaultShell.jsx` unmounts `<div id="tv-gdrive-header-slot" />` when leaving `gdrive` and mounts a **brand-new** DOM node when returning.
- `GDriveSyncScreen` cached the initial `headerSlotEl` in React state and only refreshed it when `gdriveConnected` changed.
- After switching away from **Google Drive** and coming back, `createPortal(liveActivityNode, headerSlotEl)` continued rendering the progress pill into the old **detached** DOM node (`isConnected === false`), making the header progress bar disappear permanently until the app restarted.

## Solution
1. Add `resolveLiveGDriveHeaderSlot(currentEl, doc, slotId)` in `src/utils/gdriveWorkspaceState.js` to validate `isConnected !== false` and always rebind to the live DOM slot element.
2. Pass `isActive={section === 'gdrive'}` from `VaultContentArea.jsx` into `<GDriveSyncScreen isActive={section === 'gdrive'} />`.
3. In `GDriveSyncScreen` (`src/screens/gdrive/index.jsx`), re-sync `headerSlotEl` whenever `[isActive, gdriveConnected]` changes and observe `<header>` mutations while `isActive` is true (properly disconnecting on cleanup). Render/portal `liveActivityNode` only when `isActive` is true and never into a detached node.
