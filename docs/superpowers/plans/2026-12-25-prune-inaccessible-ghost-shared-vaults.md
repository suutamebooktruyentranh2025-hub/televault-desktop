# Auto-Prune Permanently Inaccessible Ghost Shared Vaults — Implementation Plan

1. Add TDD tests in `electron/lib/vault/__tests__/sharedVaultManager.test.js` covering:
   - Pruning cached ghost vaults on permanent TDLib errors (`Chat not found`, `CHANNEL_PRIVATE`, `400`/`403`) without resurrecting from legacy `shared-vaults/` directory.
   - Preserving cached vaults on transient errors (timeouts/network errors).
2. Add and export `isPermanentChatInaccessibleError(err)` in `electron/lib/vault/sharedVaultPermissions.js`.
3. Update `SharedVaultManager` (`_listKnownSharedChatIds`, `_verifySharedVaultChat`, `discover`).
4. Review diff and run `npm run test:all && npm run build && git status -sb`.
