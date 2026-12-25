# Telegram Channel Avatars for Vaults — Design Spec

## Goal
Replace repeated `IconHome` icons on individual vault items under **My Vault** (and `IconSharedDrive` on shared vaults) with each Telegram channel's real avatar (`chat.photo.small` served via `tv-local://`), with a deterministic Telegram-style colored circular monogram fallback when no photo exists or loading fails. Keep `IconHome` exclusively on the top-level **My Vault** navigation item.

## Architecture
- **Backend helper** (`electron/lib/telegram/chatPhoto.js`):
  - `resolveChatPhotoPath(client, chat, timeoutMs = 4000)`: returns existing local photo path if complete & present on disk, otherwise requests `downloadFile` (`synchronous: true`, `priority: 16`) with timeout guard. Never throws or blocks discovery/boot.
- **Data propagation**:
  - `ChannelService.findAllVaultChannels` includes `photoPath`.
  - `SharedVaultManager._verifySharedVaultChat` and `createVault` include `photoPath`.
  - `TelegramCoordinator` tracks `primaryVaultPhotoPath`, exposes `refreshPrimaryVaultInfo()`, and includes `photoPath` in `listOwnedVaults()`.
  - `sharedVault:discover` refreshes primary vault info alongside `mgr.discover()`.
- **Frontend**:
  - Pure helpers in `src/utils/vaultAvatar.js` (`VAULT_AVATAR_COLORS`, `vaultAvatarInitial`, `vaultAvatarColorClass`).
  - Reusable `<VaultAvatar>` component in `src/components/VaultAvatar.jsx` with `toTvLocalUrl(photoPath)` and `onError` fallback (resetting on `photoPath` change).
  - Wired into `DriveSidebar.jsx` (owned sub-items, shared items, hidden shared items) and `VaultShell.jsx` topbar header.
