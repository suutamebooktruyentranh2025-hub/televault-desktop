/**
 * Determine upload and drag-and-drop behavior for the active workspace view.
 *
 * @param {{
 *   section: string,
 *   isSearching?: boolean,
 *   isTrash?: boolean,
 *   vaultView?: string,
 *   activeSharedVault?: { canWrite?: boolean } | null,
 * }} ctx
 * @returns {{
 *   target: 'vault' | 'shared' | 'none',
 *   canUpload: boolean,
 *   canDrop: boolean,
 *   disabledReason: 'readonly_shared' | null,
 * }}
 */
export function resolveUploadContext({
  section,
  isSearching = false,
  isTrash = false,
  vaultView = 'files',
  activeSharedVault = null,
}) {
  if (section === 'shared-vault') {
    if (activeSharedVault?.canWrite === true) {
      return {
        target: 'shared',
        canUpload: true,
        canDrop: !isSearching,
        disabledReason: null,
      };
    }
    return {
      target: 'none',
      canUpload: false,
      canDrop: false,
      disabledReason: 'readonly_shared',
    };
  }

  if (section === 'vault') {
    return {
      target: 'vault',
      canUpload: true,
      canDrop: !isSearching && !isTrash && vaultView !== 'duplicates',
      disabledReason: null,
    };
  }

  return {
    target: 'vault',
    canUpload: true,
    canDrop: false,
    disabledReason: null,
  };
}
