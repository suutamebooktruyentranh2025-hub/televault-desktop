import { useTabState } from '../useTabState.js';
import { useCallback } from 'react';

export function parseSelectionKey(key) {
  if (!key) return null;
  if (key.startsWith('file:')) return { type: 'file', id: Number(key.slice(5)) };
  if (key.startsWith('folder:')) return { type: 'folder', path: key.slice(7) };
  return null;
}

const emptySelection = () => new Set();

export function useVaultSelection(scope) {
  const [selectedIds, setSelectedIds] = useTabState(scope, emptySelection);
  const [selectedFolders, setSelectedFolders] = useTabState(scope, emptySelection);
  const [lastSelectedKey, setLastSelectedKey] = useTabState(scope, null);

  const clearScope = useCallback((target) => {
    setSelectedIds(new Set(), target);
    setSelectedFolders(new Set(), target);
    setLastSelectedKey(null, target);
  }, [setSelectedIds, setSelectedFolders, setLastSelectedKey]);

  const clearSelection = useCallback(() => clearScope(scope), [clearScope, scope]);

  const applyItemSelection = useCallback((key, { additive, range }, orderedKeys) => {
    const item = parseSelectionKey(key);
    if (!item) return;

    if (range && lastSelectedKey && orderedKeys.length > 0) {
      const from = orderedKeys.indexOf(lastSelectedKey);
      const to = orderedKeys.indexOf(key);
      if (from >= 0 && to >= 0) {
        const lo = Math.min(from, to);
        const hi = Math.max(from, to);
        const newIds = new Set();
        const newFolders = new Set();
        for (const entryKey of orderedKeys.slice(lo, hi + 1)) {
          const parsed = parseSelectionKey(entryKey);
          if (parsed?.type === 'file') newIds.add(parsed.id);
          if (parsed?.type === 'folder') newFolders.add(parsed.path);
        }
        setSelectedIds(newIds);
        setSelectedFolders(newFolders);
        setLastSelectedKey(key);
        return;
      }
    }

    if (additive) {
      if (item.type === 'file') {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(item.id)) next.delete(item.id);
          else next.add(item.id);
          return next;
        });
      } else {
        setSelectedFolders((prev) => {
          const next = new Set(prev);
          if (next.has(item.path)) next.delete(item.path);
          else next.add(item.path);
          return next;
        });
      }
    } else if (item.type === 'file') {
      setSelectedIds(new Set([item.id]));
      setSelectedFolders(new Set());
    } else {
      setSelectedFolders(new Set([item.path]));
      setSelectedIds(new Set());
    }

    setLastSelectedKey(key);
  }, [lastSelectedKey, setSelectedIds, setSelectedFolders, setLastSelectedKey]);

  const toggleSelect = useCallback((keyOrId) => {
    const key = String(keyOrId).includes(':') ? keyOrId : `file:${keyOrId}`;
    applyItemSelection(key, { additive: true, range: false }, [key]);
  }, [applyItemSelection]);

  const selectAllInView = useCallback((vault) => {
    const paths = vault.folders.map((folder) => folder.path || `${vault.currentFolder}${folder.name}/`);
    const ids = vault.files.map((file) => file.messageId);
    setSelectedIds(new Set(ids));
    setSelectedFolders(new Set(paths));
    setLastSelectedKey(ids.length ? `file:${ids.at(-1)}` : paths.length ? `folder:${paths.at(-1)}` : null);
  }, [setSelectedIds, setSelectedFolders, setLastSelectedKey]);

    const selectionCount = selectedIds.size + selectedFolders.size;
    const canDownloadSelection = selectedIds.size > 0 || selectedFolders.size > 0;

    return {
      selectedIds,
      setSelectedIds,
      selectedFolders,
      setSelectedFolders,
      lastSelectedKey,
      setLastSelectedKey,
      clearScope,
      clearSelection,
      applyItemSelection,
      toggleSelect,
      selectAllInView,
      selectionCount,
      canDownloadSelection,
    };
  }
