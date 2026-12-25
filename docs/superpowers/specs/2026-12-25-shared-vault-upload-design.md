# Shared Vault Upload & Folder Creation Design

## Overview

In **Chia sẻ với tôi** (Shared with me), TeleVault previously allowed only browsing and downloading even when the signed-in Telegram account held channel creator or administrator (`can_post_messages`) rights.

This design enables **Upload File**, **Upload Folder**, **Drag & Drop**, and **Create Folder** inside writable Shared Vaults (`canWrite === true`), while keeping item-level destructive/edit operations (rename, move, trash, delete forever, folder tags) disabled because `can_post_messages` does not guarantee edit or delete permissions on other admins' messages.

## Architecture

### 1. Permission Model
- Reuse `isWritableSupergroupStatus` (`chatMemberStatusCreator` or `chatMemberStatusAdministrator` with `rights.can_post_messages === true`).
- Renderer uses `activeVault.canWrite` strictly for UX state (badge, `+ Mới` button, empty-area context menu, drag & drop overlay).
- Main process always re-verifies write permission on every `sharedVault:uploadPaths` and `sharedVault:createFolder` call via `SharedVaultManager.ensureUploadVault(chatId, { queue, onChange })`.

### 2. Multi-Vault TransferQueue & VaultService Isolation
Personal Vault and Shared Vaults share a single `TransferQueue`. Previously, each `VaultService` overwrote `queue.onStatusChange`, used colliding `up:<persistId>` task IDs, and deduped uploads without checking `targetChatId`.

To isolate vaults safely:
- `TransferQueue` adds `this._statusListeners = new Set()` and `addStatusListener(fn)` returning an unsubscribe function, invoking all registered listeners alongside the legacy `this.onStatusChange` hook.
- `VaultService` registers via `queue.addStatusListener` (falling back to `queue.onStatusChange` for minimal mocks), attaches `targetChatId` and `isSharedVault` to `task.metadata`, namespaces shared vault task IDs as `up:shared:<chatId>:<id>`, scopes `activeTask` deduplication by `targetChatId`, and guards status/completion/cleanup callbacks by `targetChatId`.
- `vault:retryTransfer`, `vault:resumeTransfer`, and `vault:clearFinishedTransfers` route shared vault tasks to the corresponding shared vault instance by `task.metadata.targetChatId`.

### 3. IPC & Preload API
- `sharedVault:uploadPaths` (`{ chatId, localPaths, destFolder }`): verifies write permission via `ensureUploadVault`, walks files/directories with `walkFilesEntries`, enforces `guardUpload(dest)`, and enqueues uploads into the shared vault.
- `sharedVault:createFolder` (`{ chatId, parentFolder, name }`): validates folder name, verifies write permission via `ensureUploadVault`, posts a directory marker via `sharedVault.createFolder`, and triggers `mgr.onChange()`.
- Preload exposes `window.televault.sharedVault.uploadPaths` and `window.televault.sharedVault.createFolder`.

### 4. Frontend UX
- Pure helper `resolveUploadContext` in `src/utils/sharedVaultUpload.js` determines `{ target, canUpload, canDrop, disabledReason }` for the active section.
- When viewing a writable Shared Vault:
  - Sidebar `+ Mới` creates folders / uploads files & folders into the active Shared Vault's current directory.
  - Drag & drop and blank-area context menu upload/create in the Shared Vault.
  - Top bar shows a soft-tint **Can upload** badge.
- When viewing a read-only Shared Vault:
  - Sidebar `+ Mới` is disabled with an explanatory floating tooltip instead of silently uploading to My Vault.
  - Drag & drop and blank-area context menu remain disabled.
  - Top bar shows the **Read-only** badge.
- `BrowserScreen` gains `canUpload = !readonly` so shared vaults keep `readonly={true}` for item-level actions while enabling blank-area upload/create actions and the upload empty-folder hint when writable.
- Symmetric `vi` and `en` i18n keys in `src/i18n/locales.js`.

## Non-Goals
- Item-level rename, move, trash, delete forever, or folder tag editing in Shared Vaults.
- Changing `GDriveSyncService` or `AccountRotationManager` public contracts.
