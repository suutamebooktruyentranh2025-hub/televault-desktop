import { useCallback, useEffect, useMemo, useState } from 'react';
import { useVaultRequestGuard } from '../useVaultRequestGuard.js';
import { useTabState } from '../useTabState.js';

const api = window.televault?.vault;

const STORAGE_KEY_TAGS = 'televault:active_tags';

export function useTagFilter({ chatId = null, ownedChatId, expectedChatId } = {}) {
  const scope = ownedChatId === undefined ? `shared:${chatId}` : `owned:${ownedChatId}`;
  const guard = useVaultRequestGuard(scope);
  const storageKey = chatId ? `${STORAGE_KEY_TAGS}:${chatId}` : `${STORAGE_KEY_TAGS}:${scope}`;
  const [tags, setTags] = useState(null);
  const tagNames = tags?.scope === scope ? tags.names : [];
  const foldersByTag = tags?.scope === scope ? tags.folders : {};
  const readActiveTags = useCallback(() => {
    try {
      const raw = localStorage.getItem(storageKey) ?? (expectedChatId ? localStorage.getItem(STORAGE_KEY_TAGS) : null);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [storageKey, expectedChatId]);
  const [activeTags, setActiveTags] = useTabState(scope, readActiveTags);
  const [loading, setLoading] = useState(false);

  // Sync to localStorage
  useEffect(() => {
    try {
      if (!chatId && !expectedChatId) return;
      localStorage.setItem(storageKey, JSON.stringify(activeTags));
      if (expectedChatId) localStorage.removeItem(STORAGE_KEY_TAGS);
    } catch {}
  }, [activeTags, storageKey, chatId, expectedChatId]);

  const refresh = useCallback(async () => {
    const currentRequest = guard.begin(scope);
    if (!currentRequest) return;
    setLoading(true);
    try {
      const result = await api?.allTags({ chatId, expectedChatId });
      if (!currentRequest()) return;
      if (result?.ok) {
        const folders = result.foldersByTag || {};
        const names = [
          ...new Set([...(result.names || []), ...Object.keys(folders)]),
        ];
        setTags({ scope, names, folders });
        // Retain only active tags that still exist without recreating array if unchanged
        setActiveTags((prev) => {
          if (!prev || prev.length === 0) return prev;
          const next = prev.filter((tag) => names.includes(tag));
          if (next.length === prev.length && next.every((t, i) => t === prev[i])) {
            return prev;
          }
          return next;
        });
      }
    } finally {
      if (currentRequest()) setLoading(false);
    }
  }, [chatId, expectedChatId, scope, guard, setActiveTags]);

  useEffect(() => {
    void refresh();
    let debounceTimer = null;
    const handleChanged = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void refresh();
      }, 300);
    };
    const unsubVault = api?.onChanged?.(handleChanged);
    const unsubShared = window.televault?.sharedVault?.onChanged?.(handleChanged);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubVault?.();
      unsubShared?.();
    };
  }, [refresh]);

  const toggleTag = useCallback((tag) => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  }, [setActiveTags]);

  const clearTags = useCallback(() => {
    setActiveTags((prev) => (prev.length === 0 ? prev : []));
    try {
      localStorage.removeItem(storageKey);
    } catch {}
  }, [storageKey, setActiveTags]);

  const clearOwnedTags = useCallback(id => {
    setActiveTags([], 'owned:' + id);
  }, [setActiveTags]);

  const EMPTY_FOLDERS = useMemo(() => [], []);

  // Filter folders: Default to OR (union of all folders matching any selected tag)
  const filteredFolders = useMemo(() => {
    if (activeTags.length === 0) return EMPTY_FOLDERS;
    if (activeTags.length === 1) {
      return foldersByTag[activeTags[0]] || EMPTY_FOLDERS;
    }
    const set = new Set();
    for (const tag of activeTags) {
      for (const p of foldersByTag[tag] || []) {
        set.add(p);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeTags, foldersByTag, EMPTY_FOLDERS]);

  const EMPTY_DETAILS = useMemo(() => ({}), []);
  const [details, setDetails] = useState(null);
  const folderDetails = details?.scope === scope ? details.map : EMPTY_DETAILS;

  useEffect(() => {
    if (!filteredFolders.length || !api?.getFoldersDetails) {
      setDetails(null);
      return undefined;
    }
    let cancelled = false;
    api.getFoldersDetails(filteredFolders, { chatId, expectedChatId }).then((res) => {
      if (!cancelled && res?.ok && Array.isArray(res.folders)) {
        const map = {};
        for (const f of res.folders) {
          map[f.path] = f;
        }
        setDetails({ scope, map });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [filteredFolders, scope, chatId, expectedChatId]);

  const filteredFolderItems = useMemo(() => {
    return filteredFolders.map((p) => {
      if (folderDetails[p]) return folderDetails[p];
      const name = p.split('/').filter(Boolean).at(-1) || p;
      return {
        path: p,
        name,
        mtime: null,
        size: 0,
        fileCount: 0,
        folderCount: 0,
        totalFiles: 0,
        totalFolders: 0,
      };
    });
  }, [filteredFolders, folderDetails]);

  const renameTag = useCallback(
    async (oldName, newName) => {
      if (!oldName || !newName || oldName === newName) return false;
      const result = await api?.renameTag(oldName, newName);
      if (result?.ok) {
        setActiveTags((prev) =>
          prev.map((t) => (t === oldName ? newName : t)),
        );
        await refresh();
        return true;
      }
      return false;
    },
    [refresh, setActiveTags],
  );

  const deleteTag = useCallback(
    async (tag) => {
      if (!tag) return false;
      const result = await api?.deleteTag(tag);
      if (result?.ok) {
        setActiveTags((prev) => prev.filter((t) => t !== tag));
        await refresh();
        return true;
      }
      return false;
    },
    [refresh, setActiveTags],
  );

  return {
    tagNames,
    foldersByTag,
    activeTags,
    activeTag: activeTags[0] || null, // Backwards-compatibility
    matchMode: 'or',
    toggleTag,
    clearTags,
    clearOwnedTags,
    clearTag: clearTags, // Backwards-compatibility alias
    filteredFolders,
    filteredFolderItems,
    folderDetails,
    renameTag,
    deleteTag,
    refresh,
    tagFilterLoading: loading,
  };
}
