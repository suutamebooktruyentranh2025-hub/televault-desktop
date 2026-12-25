import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeFolderPath } from '../utils/pathUtils';
import { createFolderHistory } from '../utils/folderNavigation';
import { vaultListingNamespace } from '../utils/vaultRequests';
import { shouldPaginateListing } from '../utils/listingPagination';
import { useVaultRequestGuard } from './useVaultRequestGuard';
import { DEFAULT_TRASH_FOLDER, isTrashPath } from '../constants/vaultConstants';

const vaultApi = window.televault?.vault;
const sharedApi = window.televault?.sharedVault;

function listingKey(scope, folder, field, direction) {
  const location = scope === 'folders' ? folder : `scope:${isTrashPath(folder) ? 'trash' : 'vault'}:${scope}`;
  return `${location}:${field}:${direction}`;
}

export function useVault({ enabled = true, rootLabel = 'My Vault', ownedChatId, sharedId, sharedViewMode } = {}) {
  const shared = sharedId !== undefined;
  const source = shared ? sharedApi : vaultApi;
  const storageKey = shared ? 'televault_shared_current_folder' : 'televault_current_folder';
  const [currentFolder, setCurrentFolder] = useState(() => {
    const saved = localStorage.getItem(storageKey) || '/';
    const sanitized = sanitizeFolderPath(saved);
    if (!sanitized || isTrashPath(sanitized)) {
      return '/';
    }
    return sanitized;
  });
  useEffect(() => {
    if (currentFolder && !isTrashPath(currentFolder)) {
      localStorage.setItem(storageKey, currentFolder);
    }
  }, [currentFolder, storageKey]);

  const [browseScope, setBrowseScopeState] = useState('folders');
  const [sortField, setSortField] = useState('name');
  const [sortDirection, setSortDirection] = useState('asc');
  const [personalViewMode, setViewMode] = useState('list');
  const viewMode = sharedViewMode ?? personalViewMode;
  const folderHistory = useMemo(() => createFolderHistory(), [ownedChatId, sharedId]);
  const namespace = vaultListingNamespace(ownedChatId, sharedId, viewMode);
  const expectedChatId = !shared && Number.isFinite(Number(ownedChatId)) ? ownedChatId : undefined;
  const metadataGuard = useVaultRequestGuard(ownedChatId);
  const [metadata, setMetadata] = useState(null);
  const currentMetadata = metadata?.ownedChatId === ownedChatId ? metadata : null;
  const allFolders = currentMetadata?.folders ?? [];
  const stats = currentMetadata?.stats ?? { count: 0, trashFolder: DEFAULT_TRASH_FOLDER };
  const [listing, setListing] = useState(null);
  const [request, setRequest] = useState(null);
  const pageHistory = useRef(new Map());
  const cacheKey = namespace + listingKey(browseScope, currentFolder, sortField, sortDirection);
  const [loading, setLoading] = useState(true);
  const listingGuard = useVaultRequestGuard(cacheKey);
  const [folderListingCache] = useState(() => new Map());
  const current = listing?.key === cacheKey ? listing : folderListingCache.get(cacheKey);
  const folders = current?.folders ?? [];
  const files = current?.files ?? [];
  const pagination = current?.pagination;
  const currentFolderCounts = current?.counts ?? null;
  const changePage = useCallback((page) => {
    listingGuard.begin(cacheKey); // Invalidate any response still in flight.
    setLoading(true);
    setRequest({ key: cacheKey, page });
  }, [cacheKey, listingGuard]);

  const setBrowseScope = useCallback((newScope) => {
    setRequest(null);
    setBrowseScopeState((prev) => {
      if (prev === newScope) return prev;
      if (newScope !== 'folders' && sortField === 'name') {
        setSortField('size');
        setSortDirection('desc');
      }
      return newScope;
    });
  }, [sortField]);

  const breadcrumbs = useMemo(() => {
    if (browseScope === 'stories') {
      return [
        { label: rootLabel, path: '/' },
        { label: '', labelKey: 'scopeStoriesBreadcrumb', labelParams: { n: pagination?.total ?? folders.length }, path: null },
      ];
    }
    if (browseScope === 'files') {
      return [
        { label: rootLabel, path: '/' },
        { label: '', labelKey: 'scopeFilesBreadcrumb', labelParams: { n: pagination?.total ?? files.length }, path: null },
      ];
    }
    if (currentFolder === '/') return [{ label: rootLabel, path: '/' }];
    const parts = currentFolder.split('/').filter(Boolean);
    const crumbs = [{ label: rootLabel, path: '/' }];
    for (let i = 0; i < parts.length; i += 1) {
      crumbs.push({
        label: parts[i],
        path: `/${parts.slice(0, i + 1).join('/')}/`,
      });
    }
    return crumbs;
  }, [browseScope, folders.length, files.length, currentFolder, rootLabel, pagination?.total]);

  const reloadListing = useCallback(async (navigation = null) => {
    const currentRequest = listingGuard.begin(cacheKey);
    if (!currentRequest) return;
    if (!enabled || !source) {
      setLoading(false);
      return;
    }

    const cached = folderListingCache.get(cacheKey);
    const page = shouldPaginateListing(viewMode, browseScope)
      ? navigation?.page ?? pageHistory.current.get(cacheKey) ?? 1
      : undefined;
    const targetPath = navigation?.targetPath;
    const canReuse = cached && cached.pagination?.page === page && !targetPath;
    if (canReuse) {
      setListing(cached);
      setLoading(false);
    }
    const version = canReuse ? cached.version : undefined;
    const options = { chatId: sharedId, expectedChatId, trash: !shared && isTrashPath(currentFolder), sortField, sortDirection, page, version };
    try {
      let result;
      if (browseScope === 'stories') result = await vaultApi.getFlatStories(options);
      else if (browseScope === 'files') result = await vaultApi.getFlatFiles(options);
      else if (shared) result = await source.getListing(sharedId, currentFolder, sortField, sortDirection, version, page);
      else result = await source.getListing(currentFolder, sortField, sortDirection, version, page, targetPath, expectedChatId);
      if (!currentRequest() || !result?.ok || result.unchanged) return;
      const next = { ...result, key: cacheKey };
      if (next.pagination) pageHistory.current.set(cacheKey, next.pagination.page);
      folderListingCache.delete(cacheKey);
      if (folderListingCache.size >= 32) folderListingCache.delete(folderListingCache.keys().next().value);
      folderListingCache.set(cacheKey, next);
      setListing(next);
    } finally {
      if (currentRequest()) setLoading(false);
    }
  }, [enabled, browseScope, currentFolder, sortField, sortDirection, viewMode, cacheKey, folderListingCache, sharedId, shared, source, expectedChatId, listingGuard]);

  // Reload global stats & allFolders list (rarely changes)
  const reloadMetadata = useCallback(async () => {
    if (!enabled || shared || !vaultApi) return;
    const currentRequest = metadataGuard.begin(ownedChatId);
    if (!currentRequest) return;
    try {
      const foldersPromise = typeof vaultApi.allFolders === 'function'
        ? vaultApi.allFolders().catch(() => ({ ok: false, folders: [] }))
        : Promise.resolve({ ok: false, folders: [] });

      const [stat, folderResult] = await Promise.all([
        vaultApi.getStats().catch(() => null),
        foldersPromise,
      ]);
      if (!currentRequest()) return;
      setMetadata((previous) => {
        const prior = previous?.ownedChatId === ownedChatId ? previous : null;
        return {
          ownedChatId,
          stats: stat?.ok ? { count: stat.count, trashFolder: stat.trashFolder } : prior?.stats,
          folders: folderResult?.ok ? folderResult.folders : (prior?.folders ?? null),
        };
      });
    } catch {
      if (currentRequest()) {
        setMetadata(previous => previous && previous.ownedChatId === ownedChatId
          ? previous : { ownedChatId, folders: null });
      }
    }
  }, [enabled, shared, ownedChatId, metadataGuard]);

  // Initial load: fetch metadata once
  useEffect(() => {
    void reloadMetadata();
  }, [reloadMetadata]);

  useEffect(() => {
    const navigation = request?.key === cacheKey ? request : null;
    if (!folderListingCache.has(cacheKey)) setLoading(true);
    void reloadListing(navigation);
  }, [cacheKey, reloadListing, request, folderListingCache]);

  // When backend database changes, clear cache and reload all (debounced to avoid event storming)
  useEffect(() => {
    if (!enabled || !source?.onChanged) return undefined;
    let debounceTimer = null;
    const unsub = source.onChanged(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        folderListingCache.clear();
        void reloadListing();
        void reloadMetadata();
      }, 300);
    });
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsub();
    };
  }, [enabled, source, folderListingCache, reloadListing, reloadMetadata]);

  const goTo = useCallback((folder, targetPath = null) => {
    const nextFolder = sanitizeFolderPath(folder);
    if (nextFolder === currentFolder && browseScope === 'folders' && !targetPath) return;
    listingGuard.begin(cacheKey); // Invalidate any response still in flight.
    const key = namespace + listingKey('folders', nextFolder, sortField, sortDirection);
    setBrowseScopeState('folders');
    setRequest(targetPath ? { key, targetPath } : null);
    setLoading(Boolean(targetPath) || !folderListingCache.has(key));
    setCurrentFolder(nextFolder);
  }, [currentFolder, sortField, sortDirection, browseScope, namespace, folderListingCache, listingGuard, cacheKey]);

  function navigateHistory(entry) {
    const { folder, scope, field, direction, viewMode: mode, page } = entry;
    const key = vaultListingNamespace(ownedChatId, sharedId, mode) + listingKey(scope, folder, field, direction);
    listingGuard.begin(cacheKey);
    setCurrentFolder(folder);
    setBrowseScopeState(scope);
    setSortField(field);
    setSortDirection(direction);
    setLoading(true);
    setRequest({ key, page });
  }

  const toggleSort = useCallback((field) => {
    setRequest(null);
    if (sortField === field) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  }, [sortField]);

  const toggleViewMode = useCallback(() => {
    setRequest(null);
    setViewMode((m) => (m === 'list' ? 'grid' : 'list'));
  }, []);

  const reloadAll = useCallback(async () => {
    folderListingCache.clear();
    await Promise.all([reloadListing(), reloadMetadata()]);
  }, [folderListingCache, reloadListing, reloadMetadata]);

  return {
    ownedChatId,
    expectedChatId,
    currentFolder,
    browseScope,
    setBrowseScope,
    folders,
    files,
    currentFolderCounts,
    pagination,
    changePage,
    allFolders,
    folderIndex: currentMetadata?.folders,
    breadcrumbs,
    stats,
    loading,
    sortField,
    sortDirection,
    viewMode,
    goTo,
    navigateHistory,
    folderHistory,
    toggleSort,
    toggleViewMode,
    refresh: reloadAll,
    reload: reloadAll,
  };
}
