# Trash & Settings Unified Workspace UI — Design Spec

Date: 2026-12-11
Repository: `televault-desktop`

## 1. Problem
- **Trash view** (`VaultContentArea.jsx` + `BrowserScreen.jsx`) lacked a unified `gd-surface` header, item count badge, slim info strip, and a modern empty state.
- **SettingsScreen** (`SettingsScreen.jsx`) rendered all 7 sections in a single long scrolling column with collapsible accordions, hardcoded hex colors on `syncVaultFolder`, and browser-default `title="..."` attributes.

## 2. Solution
1. **Trash UI**: Unified `gd-surface` header with item count pill, `h-9` Empty Trash button with Floating Dark Bubble tooltip, slim info strip, and a modern Trash empty state with `IconTrash` badge + hint.
2. **Settings UI**: Full-height unified workspace with an `h-9` Soft Primary tab bar (`Appearance`, `Storage & Sync`, `Backup & Updates`, `Account & Support`), account/version pill, and responsive 2-column card grids using theme variables and Floating Dark Bubble tooltips.
