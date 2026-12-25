import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVault } from './useVault';
import {
  hiddenSharedVaultsStorageKey,
  parseHiddenSharedVaultIds,
  toggleHiddenSharedVaultId,
  partitionSharedVaults,
} from '../utils/sharedVaultVisibility';

const api = window.televault?.sharedVault;

function readHiddenIds(accountId) {
  try {
    return parseHiddenSharedVaultIds(localStorage.getItem(hiddenSharedVaultsStorageKey(accountId)));
  } catch {
    return [];
  }
}

export function useSharedVaults(viewMode = 'list', accountId = null) {
  const [vaults, setVaults] = useState([]);
  const [hiddenVaultIds, setHiddenVaultIds] = useState(() => readHiddenIds(accountId));
  const hiddenIdsRef = useRef(hiddenVaultIds);
  hiddenIdsRef.current = hiddenVaultIds;

  const [activeVaultId, setActiveVaultId] = useState(() => Number(localStorage.getItem('televault_shared_vault_id')) || null);
  const [discovering, setDiscovering] = useState(false);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    setHiddenVaultIds(readHiddenIds(accountId));
  }, [accountId]);

  const updateHiddenIds = useCallback((updater) => {
    setHiddenVaultIds((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(hiddenSharedVaultsStorageKey(accountId), JSON.stringify(next));
      } catch {
        // Ignore storage quota/access errors.
      }
      hiddenIdsRef.current = next;
      return next;
    });
  }, [accountId]);

  const { visible: visibleVaults, hidden: hiddenVaults } = useMemo(
    () => partitionSharedVaults(vaults, hiddenVaultIds),
    [vaults, hiddenVaultIds],
  );

  const activeVault = vaults.find((v) => v.chatId === activeVaultId) || null;
  const browser = useVault({
    enabled: Boolean(activeVault && api),
    sharedId: activeVaultId,
    sharedViewMode: viewMode,
    rootLabel: activeVault?.title || 'Shared Vault',
  });

  useEffect(() => {
    if (activeVaultId) localStorage.setItem('televault_shared_vault_id', activeVaultId);
    else localStorage.removeItem('televault_shared_vault_id');
  }, [activeVaultId]);

  useEffect(() => {
    if (!api) return;
    let generation = 0;
    async function load() {
      const request = ++generation;
      const result = await api.list();
      if (request !== generation || !result?.ok) return;
      const sharedOnly = (result.vaults || []).filter((v) => v.isOwner !== true);
      setVaults(sharedOnly);
      setActiveVaultId((prev) => {
        const hiddenSet = new Set(hiddenIdsRef.current);
        if (sharedOnly.some((v) => v.chatId === prev && !hiddenSet.has(Number(v.chatId)))) {
          return prev;
        }
        const firstVisible = sharedOnly.find((v) => !hiddenSet.has(Number(v.chatId)));
        return firstVisible?.chatId ?? null;
      });
    }
    void load();
    const unsubscribe = api.onChanged(load);
    return () => {
      generation++;
      unsubscribe?.();
    };
  }, []);

  const chatId = activeVault?.chatId;
  useEffect(() => {
    if (!chatId) {
      setScanning(false);
      return;
    }
    let cancelled = false;
    setScanning(true);
    // scanVault broadcasts changes when it updates the local index.
    api.scan(chatId).catch((err) => console.warn('Shared Vault scan failed', err)).finally(() => {
      if (!cancelled) setScanning(false);
    });
    return () => { cancelled = true; };
  }, [chatId]);

  const openVault = useCallback((id) => {
    setActiveVaultId(id);
    browser.goTo('/');
  }, [browser.goTo]);

  const hideVault = useCallback((id) => {
    const targetId = Number(id);
    const next = toggleHiddenSharedVaultId(hiddenIdsRef.current, targetId, true);
    updateHiddenIds(() => next);
    setActiveVaultId((curr) => {
      if (Number(curr) !== targetId) return curr;
      const nextSet = new Set(next);
      const fallback = vaults.find((v) => !nextSet.has(Number(v.chatId)));
      return fallback?.chatId ?? null;
    });
  }, [updateHiddenIds, vaults]);

  const unhideVault = useCallback((id) => {
    updateHiddenIds((prev) => toggleHiddenSharedVaultId(prev, id, false));
  }, [updateHiddenIds]);

  const unhideAllVaults = useCallback(() => {
    updateHiddenIds(() => []);
  }, [updateHiddenIds]);

  const createVault = useCallback(async (title) => {
    const result = await api?.create?.(title);
    if (!result?.ok || !result.vault) {
      return result || { ok: false, error: 'not_ready' };
    }
    if (Array.isArray(result.vaults)) {
      setVaults(result.vaults.filter((v) => v.isOwner !== true));
    }
    updateHiddenIds((prev) => toggleHiddenSharedVaultId(prev, result.vault.chatId, false));
    setActiveVaultId(result.vault.chatId);
    browser.goTo('/');
    return result;
  }, [browser.goTo, updateHiddenIds]);

  return {
    ...browser,
    vaults,
    visibleVaults,
    hiddenVaults,
    activeVaultId,
    activeVault,
    openVault,
    createVault,
    hideVault,
    unhideVault,
    unhideAllVaults,
    scanning: discovering || scanning,
    discover: async () => {
      setDiscovering(true);
      try {
        await api?.discover?.();
      } finally {
        setDiscovering(false);
      }
    },
  };
}
