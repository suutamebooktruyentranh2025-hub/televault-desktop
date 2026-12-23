const STORAGE_KEY_PREFIX = 'televault_hidden_shared_vaults:';

export function hiddenSharedVaultsStorageKey(accountId) {
  const normalized = typeof accountId === 'string' || typeof accountId === 'number'
    ? String(accountId).trim()
    : '';
  return `${STORAGE_KEY_PREFIX}${normalized || 'default'}`;
}

export function parseHiddenSharedVaultIds(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const out = [];
    for (const item of parsed) {
      if (item === null || item === '' || typeof item === 'boolean') continue;
      const num = Number(item);
      if (Number.isFinite(num) && !seen.has(num)) {
        seen.add(num);
        out.push(num);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function toggleHiddenSharedVaultId(ids, chatId, hidden) {
  const list = Array.isArray(ids) ? ids.map(Number).filter(Number.isFinite) : [];
  if (chatId === null || chatId === '' || typeof chatId === 'boolean') return [...new Set(list)];
  const target = Number(chatId);
  if (!Number.isFinite(target)) return [...new Set(list)];

  const unique = [...new Set(list)];
  const exists = unique.includes(target);
  const shouldHide = typeof hidden === 'boolean' ? hidden : !exists;

  if (shouldHide) {
    return exists ? unique : [...unique, target];
  }
  return unique.filter((id) => id !== target);
}

export function partitionSharedVaults(vaults, hiddenIds) {
  const list = Array.isArray(vaults) ? vaults : [];
  const hiddenSet = new Set(
    (Array.isArray(hiddenIds) ? hiddenIds : [])
      .filter((item) => item !== null && item !== '' && typeof item !== 'boolean')
      .map(Number)
      .filter(Number.isFinite),
  );
  const visible = [];
  const hidden = [];
  for (const vault of list) {
    const id = Number(vault?.chatId);
    if (Number.isFinite(id) && hiddenSet.has(id)) {
      hidden.push(vault);
    } else {
      visible.push(vault);
    }
  }
  return { visible, hidden };
}
