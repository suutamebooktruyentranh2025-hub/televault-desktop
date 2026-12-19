import { useCallback, useEffect, useState } from 'react';
import { useVault } from './useVault';

const api = window.televault?.sharedVault;

export function useSharedVaults(viewMode = 'list') {
  const [vaults, setVaults] = useState([]);
  const [activeVaultId, setActiveVaultId] = useState(() => Number(localStorage.getItem('televault_shared_vault_id')) || null);
  const [discovering, setDiscovering] = useState(false);
  const [scanning, setScanning] = useState(false);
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
      setVaults(result.vaults);
      setActiveVaultId((prev) => {
        if (result.vaults.some((v) => v.chatId === prev)) return prev;
        return result.vaults[0]?.chatId ?? null;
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

  return {
    ...browser,
    vaults,
    activeVaultId,
    activeVault,
    openVault,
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
