import { useTabState } from '../useTabState.js';
import { useVaultSelection } from './useVaultSelection.js';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { DEFAULT_TRASH_FOLDER, isTrashPath } from '../../constants/vaultConstants.js';
import { folderSearchDraft } from '../../utils/folderNavigation.js';
import { searchFolderPage } from '../../utils/vaultFolderSearch.js';
import {
  addSearchHistory,
  loadSearchHistory,
  removeSearchHistoryItem,
  saveSearchHistory,
} from '../../utils/searchHistory.js';
import { normalizeSettingsTab } from '../../utils/settingsTabs.js';

export function sectionTitle(section, t, isTrash, vaultView = 'files') {
  if (section === 'versions') return t('versionsTitle');
  if (section === 'dashboard') return t('dashboardTitle');
  if (section === 'gdrive') return t('gdriveSection');
  if (section === 'youtube') return t('youtubeSection');
  if (section === 'transfers') return t('transfersTitle');
  if (section === 'duplicates' || (section === 'vault' && vaultView === 'duplicates')) return t('navDuplicates');
  if (section === 'settings') return t('settingsTitle');
  if (isTrash) return t('navTrash');
  return t('navVault');
}

export function folderLabelFromPath(path, myDriveLabel) {
  if (!path || path === '/') return myDriveLabel;
  return path.split('/').filter(Boolean).at(-1) || myDriveLabel;
}

export function parentFolderOfPath(path) {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
  const lastSlash = trimmed.lastIndexOf('/');
  return lastSlash <= 0 ? '/' : `${trimmed.slice(0, lastSlash + 1)}`;
}

export function useVaultNavigation({ t, vault, sharedVaults }) {
  const [section, setSectionState] = useState(() => localStorage.getItem('televault_section') || 'vault');
  const ownedScope = 'vault:' + vault.ownedChatId;
  const searchScope = section === 'shared-vault' ? 'shared:' + sharedVaults.activeVaultId : ownedScope;
  const selection = useVaultSelection(section !== 'shared-vault' && isTrashPath(vault.currentFolder)
    ? 'trash:' + vault.ownedChatId : searchScope);
  const { clearSelection, clearScope } = selection;
  const [versionMemory] = useTabState(ownedScope, () => ({ current: null }));
  const [versionPath, setVersionPath] = useTabState(ownedScope, null);
  const [vaultView, setVaultView] = useTabState(ownedScope, 'files'); // 'files' | 'duplicates'
  const [settingsTab, setSettingsTabState] = useState(() => {
    try {
      return normalizeSettingsTab(localStorage.getItem('televault_settings_tab'));
    } catch {
      return 'appearance';
    }
  });

  const setSettingsTab = useCallback((tabId) => {
    const next = normalizeSettingsTab(tabId);
    setSettingsTabState(next);
    try {
      localStorage.setItem('televault_settings_tab', next);
    } catch {}
  }, []);

  const setSection = useCallback((nextSection, options) => {
    if (options && 'versionPath' in options) setVersionPath(options.versionPath);
    setSectionState(nextSection);
    if (nextSection === 'settings' && options?.settingsTab) {
      setSettingsTab(options.settingsTab);
    }
  }, [setSettingsTab, setVersionPath]);

  useEffect(() => {
    localStorage.setItem('televault_section', section);
  }, [section]);

  const [submittedSearch, setSubmittedSearch] = useTabState(searchScope, null);
  const [completedSearch, setCompletedSearch] = useTabState(searchScope, null);
  const [draft, setDraft] = useTabState(searchScope, null);
  const [searchHistory, setSearchHistory] = useState(() => {
    try {
      return loadSearchHistory(window.localStorage);
    } catch {
      return [];
    }
  });
  const [activeSearchTags, setActiveSearchTags] = useState({ tags: [], folders: null });
  const activeTagsKey = activeSearchTags.tags.join('\0');

  const recordSearchHistory = useCallback((query) => {
    setSearchHistory((prev) => {
      const next = addSearchHistory(prev, query);
      try {
        saveSearchHistory(window.localStorage, next);
      } catch {}
      return next;
    });
  }, []);

  const removeHistoryItem = useCallback((query) => {
    setSearchHistory((prev) => {
      const next = removeSearchHistoryItem(prev, query);
      try {
        saveSearchHistory(window.localStorage, next);
      } catch {}
      return next;
    });
  }, []);

  const clearSearchHistory = useCallback(() => {
    setSearchHistory([]);
    try {
      saveSearchHistory(window.localStorage, []);
    } catch {}
  }, []);

  const syncSearchTagFilter = useCallback((tags, folders) => {
    const normalizedTags = Array.isArray(tags) ? tags : [];
    const normalizedFolders = Array.isArray(folders) ? folders : null;
    setActiveSearchTags((prev) => {
      const sameTags = prev.tags.length === normalizedTags.length
        && prev.tags.every((tag, idx) => tag === normalizedTags[idx]);
      const sameFolders = prev.folders === normalizedFolders
        || (Array.isArray(prev.folders) && Array.isArray(normalizedFolders)
          && prev.folders.length === normalizedFolders.length
          && prev.folders.every((p, idx) => p === normalizedFolders[idx]));
      if (sameTags && sameFolders) return prev;
      return { tags: normalizedTags, folders: normalizedFolders };
    });
  }, []);
  const [localSyncStatus, setLocalSyncStatus] = useState(null);
  const [gdriveSyncStatus, setGDriveSyncStatus] = useState(null);



  useEffect(() => {
    // 1. Local Sync subscription
    const unsubLocal = window.televault?.sync?.onChanged?.((snapshot) => {
      setLocalSyncStatus(snapshot);
    });
    void window.televault?.sync?.getStatus?.().then((s) => {
      if (s?.ok) setLocalSyncStatus(s);
    });

    // 2. Google Drive Sync subscription
    const unsubGDrive = window.televault?.gdrive?.onChanged?.((snapshot) => {
      setGDriveSyncStatus(snapshot);
    });
    void window.televault?.gdrive?.getStatus?.().then((s) => {
      if (s?.ok) setGDriveSyncStatus(s);
    });

    return () => {
      unsubLocal?.();
      unsubGDrive?.();
    };
  }, []);

  const syncStatus = useMemo(() => {
    const local = localSyncStatus;
    const gd = gdriveSyncStatus;

    const isLocalConfigured = Boolean(local?.enabled || (local?.syncEnabled && local?.syncFolder));
    const isGDriveConnected = Boolean(gd?.connected);

    const isLocalPaused = isLocalConfigured && local?.status === 'paused';
    const isGDrivePaused = isGDriveConnected && Boolean(gd?.isPaused || gd?.status === 'paused');

    const isLocalSyncing = isLocalConfigured && !isLocalPaused && local?.status === 'syncing';
    const isGDriveSyncing =
      isGDriveConnected &&
      !isGDrivePaused &&
      (gd?.status === 'syncing' || Boolean(gd?.scanPhase) || Boolean(gd?.currentSyncFile));

    const isLocalError = isLocalConfigured && (local?.status === 'error' || Boolean(local?.lastError));
    const isGDriveError = isGDriveConnected && (gd?.status === 'error' || Boolean(gd?.lastError));

    const isLocalConflict = isLocalConfigured && (local?.status === 'conflict' || (local?.conflictCount > 0));

    const isLocalPending = isLocalConfigured && (local?.pendingCount > 0);
    const isGDrivePending = isGDriveConnected && (gd?.pendingCount > 0);

    const totalPendingCount = (isLocalConfigured ? (local?.pendingCount || 0) : 0) +
                              (isGDriveConnected ? (gd?.pendingCount || 0) : 0);

    let status = 'off';
    let labelKey = 'syncStatusNotConfigured';

    if (isLocalSyncing || isGDriveSyncing) {
      status = 'syncing';
      labelKey = 'syncStatusSyncing';
    } else if (isLocalError || isGDriveError) {
      status = 'error';
      labelKey = 'syncStatusError';
    } else if (isLocalConflict) {
      status = 'conflict';
      labelKey = 'syncStatusConflict';
    } else if (isLocalPaused || isGDrivePaused) {
      status = 'paused';
      labelKey = 'syncStatusPaused';
    } else if (isLocalPending || isGDrivePending) {
      status = 'pending';
      labelKey = 'syncStatusPending';
    } else if (isGDriveConnected || isLocalConfigured) {
      const gdSynced = isGDriveConnected && (gd?.syncedCount > 0 || (!gd?.pendingCount && !gd?.scanPhase));
      const localSynced = isLocalConfigured && (local?.lastSyncAt || !local?.pendingCount);
      if (gdSynced || localSynced) {
        status = 'synced';
        labelKey = 'syncStatusSynced';
      } else {
        status = 'idle';
        labelKey = 'syncStatusSynced';
      }
    } else {
      status = 'off';
      labelKey = 'syncStatusNotConfigured';
    }

    return {
      status,
      labelKey,
      totalPendingCount,
      local: {
        isConfigured: isLocalConfigured,
        enabled: Boolean(local?.syncEnabled),
        folder: local?.syncFolder || null,
        status: local?.status || 'idle',
        pendingCount: local?.pendingCount || 0,
        conflictCount: local?.conflictCount || 0,
        lastSyncAt: local?.lastSyncAt || null,
        lastError: local?.lastError || null,
      },
      gdrive: {
        isConnected: isGDriveConnected,
        email: gd?.email || '',
        status: gd?.status || 'disconnected',
        isPaused: Boolean(gd?.isPaused || gd?.status === 'paused'),
        scanPhase: gd?.scanPhase || null,
        currentSyncFile: gd?.currentSyncFile || null,
        speedBps: gd?.speedBps || 0,
        pendingCount: gd?.pendingCount || 0,
        syncedCount: gd?.syncedCount || 0,
        totalCount: gd?.totalCount || 0,
        lastSyncAt: gd?.lastSyncAt || null,
        lastError: gd?.lastError || null,
      },
    };
  }, [localSyncStatus, gdriveSyncStatus]);

  const trash_root = vault.stats?.trashFolder || DEFAULT_TRASH_FOLDER;
  const isTrash = isTrashPath(vault.currentFolder, trash_root);

  const trash_breadcrumbs = useMemo(() => {
    const crumbs = [{ label: t('navTrash'), path: trash_root }];
    if (vault.browseScope === 'files' || vault.browseScope === 'stories') {
      crumbs.push({ label: t(vault.browseScope === 'files' ? 'scopeFiles' : 'scopeStories'), path: null });
      return crumbs;
    }
    if (!vault.currentFolder?.startsWith(trash_root) || vault.currentFolder === trash_root) {
      return crumbs;
    }
    const relative_path = vault.currentFolder.slice(trash_root.length);
    const path_parts = relative_path.split('/').filter(Boolean);
    for (let part_index = 0; part_index < path_parts.length; part_index += 1) {
      crumbs.push({
        label: path_parts[part_index],
        path: `${trash_root}${path_parts.slice(0, part_index + 1).join('/')}/`,
      });
    }
    return crumbs;
  }, [t, trash_root, vault.currentFolder, vault.browseScope]);

  const showSearch = (section === 'vault' && !isTrash && vaultView !== 'duplicates') || section === 'shared-vault';
  const sharedChatId = section === 'shared-vault' ? sharedVaults.activeVaultId : null;

  const search = showSearch && submittedSearch?.scope === searchScope ? submittedSearch : null;
  const input = showSearch && draft?.scope === searchScope ? draft : null;
  const folderPage = useMemo(() => {
    if (!search?.foldersOnly) return null;
    const allowedFolders = activeSearchTags.tags.length > 0 ? activeSearchTags.folders : null;
    return searchFolderPage(vault.folderIndex, search.query, search.cursors.at(-1) ?? '', allowedFolders);
  }, [search, vault.folderIndex, activeSearchTags]);
  const result = folderPage ?? (search && completedSearch?.request === search ? completedSearch : null);
  const isSearching = Boolean(search);

  const clearSearch = useCallback(() => {
    setSubmittedSearch(null);
    setDraft(null);
  }, [setSubmittedSearch, setDraft]);

  const openOwnedFolder = useCallback((folder, targetPath = null, targetChatId = null) => {
    const targetScope = targetChatId != null ? 'vault:' + targetChatId : ownedScope;
    setSection('vault');
    setVaultView('files', targetScope);
    setSubmittedSearch(null, targetScope);
    setDraft(null, targetScope);
    clearScope(targetScope);
    vault.goTo(folder, targetPath, targetChatId);
  }, [setSection, setVaultView, setSubmittedSearch, setDraft, clearScope, ownedScope, vault.goTo]);

  function submitSearch(value, foldersOnly = section === 'vault') {
    const query = value.trim();
    if (!query || !showSearch || (section === 'shared-vault' && !sharedChatId)) return;
    recordSearchHistory(query);
    clearSelection();
    const request = { query, foldersOnly, scope: searchScope, cursors: [null] };
    setDraft(folderSearchDraft(request));
    setSubmittedSearch(request);
  }

  function goToSearchPage(direction) {
    if (!result) return;
    const cursors = direction === 'next'
      ? [...search.cursors, result.nextCursor]
      : search.cursors.slice(0, -1);
    clearSelection();
    setSubmittedSearch({ ...search, cursors });
  }

  const pageTitle = isSearching ? t('searchHint') : sectionTitle(section, t, isTrash, vaultView);

  useEffect(() => {
    if (!search) return undefined;
    if (search.foldersOnly) {
      if (folderPage?.ok && !folderPage.folders.length && search.cursors.length > 1) {
        setSubmittedSearch(current => current === search
          ? { ...search, cursors: search.cursors.slice(0, -1) }
          : current);
      }
      return undefined;
    }
    let cancelled = false;
    let requestId = 0;
    let refreshTimer;
    const api = sharedChatId ? window.televault?.sharedVault : window.televault?.vault;

    async function runSearch() {
      const id = ++requestId;
      try {
        const cursor = search.cursors.at(-1);
        const page = sharedChatId
          ? await api?.search(sharedChatId, search.query, cursor)
          : await api?.search(search.query, activeSearchTags.tags, cursor);
        if (cancelled || id !== requestId) return;
        if (page?.ok && page.files.length === 0 && search.cursors.length > 1) {
          setSubmittedSearch((current) => current === search
            ? { ...search, cursors: search.cursors.slice(0, -1) }
            : current);
          return;
        }
        setCompletedSearch({ ...page, request: search });
      } catch {
        if (!cancelled && id === requestId) setCompletedSearch({ ok: false, request: search });
      }
    }

    const unsubscribe = api?.onChanged?.(() => {
      requestId += 1;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void runSearch(), 250);
    });
    void runSearch();

    return () => {
      cancelled = true;
      clearTimeout(refreshTimer);
      unsubscribe?.();
    };
  }, [search, sharedChatId, folderPage, activeTagsKey]);

  return {
    selection,
    openOwnedFolder,
    section,
    setSection,
    versionMemory,
    versionPath,
    settingsTab,
    setSettingsTab,
    vaultView: isTrash ? 'files' : vaultView,
    setVaultView,
    vaultSearch: section === 'vault' ? search : null,
    sharedSearch: section === 'shared-vault' ? search : null,
    restoreSearch(saved) {
      // The saved request can still match a file page from before navigation.
      setCompletedSearch(null);
      setSubmittedSearch(saved?.cursors ? saved : null);
      setDraft(folderSearchDraft(saved));
    },
    searchDraft: search ? null : input,
    leaveSearchResults: () => setSubmittedSearch(null),
    editSearch(query, foldersOnly) {
      setDraft({ scope: searchScope, query, foldersOnly });
      if (!query.trim()) setSubmittedSearch(null);
    },
    searchQuery: input?.query || '',
    searchFoldersOnly: section === 'vault' ? (input?.foldersOnly ?? true) : null,
    searchHistory,
    removeHistoryItem,
    clearSearchHistory,
    syncSearchTagFilter,
    submitSearch,
    clearSearch,
    searchResults: result?.files || [],
    searchFolders: folderPage?.folders || [],
    searchLoading: isSearching && !result,
    searchFailed: Boolean(result && !result.ok),
    searchPage: search?.cursors.length || 1,
    searchPrevious: search?.cursors.length > 1 ? () => goToSearchPage('previous') : null,
    searchNext: result?.nextCursor ? () => goToSearchPage('next') : null,
    syncStatus,
    trash_root,
    isTrash,
    trash_breadcrumbs,
    showSearch,
    isSearching,
    pageTitle,
  };
}
