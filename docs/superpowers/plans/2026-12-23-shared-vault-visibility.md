# Hide / Show Shared Vaults in Sidebar — Implementation Plan

1. **Pure Visibility Utility (TDD)**
   - Create `src/utils/__tests__/sharedVaultVisibility.test.js` (RED).
   - Implement `src/utils/sharedVaultVisibility.js` (GREEN).

2. **Icons & i18n**
   - Add `IconEye` and `IconEyeOff` to `src/components/DriveIcons.jsx`.
   - Add symmetric `vi` / `en` keys (`hideSharedVault`, `showSharedVault`, `hiddenSharedVaultsCount`, `showAllSharedVaults`) in `src/i18n/locales.js`.

3. **Hook & UI Integration**
   - Update `src/hooks/useSharedVaults.js` to accept `accountId`, persist hidden IDs per account in `localStorage`, expose `visibleVaults`, `hiddenVaults`, `hideVault`, `unhideVault`, `unhideAllVaults`.
   - Update `src/components/VaultShell.jsx` to pass `activeAccountId` and handle hiding the active shared vault cleanly.
   - Update `src/components/DriveSidebar.jsx` with hover hide button, collapsible `Đã ẩn (N)` section, per-vault show button, and `Hiện tất cả` action.

4. **Verification & Review**
   - Run `npm run test:all && npm run build`.
   - Review `git status -sb`, `git diff --stat`, and `git diff` against i18n, UI style, floating tooltip rules, and edge cases.
   - Fix any Critical/Important findings and run final verification without committing.
