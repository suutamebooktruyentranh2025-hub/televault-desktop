export function buildSearchFolderMenuItems({
  name,
  path,
  t,
  onOpenFolder,
  onDownloadFolder,
  onRenameFolder,
  onMoveFolder,
  onFolderTags,
  onTrashFolder,
}) {
  const items = [];
  if (typeof onOpenFolder === 'function') {
    items.push({ id: 'open', label: t('open'), action: () => onOpenFolder(path) });
  }
  if (typeof onDownloadFolder === 'function') {
    items.push({ id: 'download', label: t('download'), action: () => onDownloadFolder(name, path) });
  }
  if (typeof onRenameFolder === 'function') {
    items.push({ id: 'rename', label: t('rename'), action: () => onRenameFolder(name, path) });
  }
  if (typeof onMoveFolder === 'function') {
    items.push({ id: 'move', label: t('move'), action: () => onMoveFolder(name, path) });
  }
  if (typeof onFolderTags === 'function') {
    items.push({ id: 'tags', label: t('addTags'), action: () => onFolderTags(name, path) });
  }
  if (typeof onTrashFolder === 'function') {
    items.push({ id: 'trash', label: t('trash'), action: () => onTrashFolder(name, path), danger: true });
  }
  return items;
}
