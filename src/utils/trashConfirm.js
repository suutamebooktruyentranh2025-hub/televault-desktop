function folderNameFromPath(folderPath) {
  const parts = String(folderPath || '').split('/').filter(Boolean);
  return parts.at(-1) || '';
}

function buildConfirmMessage({ ids = [], folders = [], itemName = '', t }, keyPrefix) {
  const fileCount = Array.isArray(ids) ? ids.length : 0;
  const folderCount = Array.isArray(folders) ? folders.length : 0;
  const total = fileCount + folderCount;

  if (fileCount === 1 && folderCount === 0 && itemName) {
    return t(`${keyPrefix}File`, { name: itemName });
  }
  if (folderCount === 1 && fileCount === 0) {
    const name = itemName || folderNameFromPath(folders[0]);
    if (name) return t(`${keyPrefix}Folder`, { name });
  }
  return t(`${keyPrefix}Multiple`, { n: total });
}

export function buildTrashConfirmMessage(params) {
  return buildConfirmMessage(params, 'trashConfirm');
}

export function buildRestoreConfirmMessage(params) {
  return buildConfirmMessage(params, 'restoreConfirm');
}

export function buildDeleteForeverConfirmMessage(params) {
  return buildConfirmMessage(params, 'deleteForeverConfirm');
}
