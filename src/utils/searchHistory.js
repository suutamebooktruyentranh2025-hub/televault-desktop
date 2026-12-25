export const SEARCH_HISTORY_STORAGE_KEY = 'televault:search_history';
export const MAX_SEARCH_HISTORY = 8;

export function addSearchHistory(list, query, maxItems = MAX_SEARCH_HISTORY) {
  const trimmed = typeof query === 'string' ? query.trim() : '';
  const source = Array.isArray(list) ? list : [];
  if (!trimmed) return source;
  const lower = trimmed.toLowerCase();
  const deduped = source.filter((item) => typeof item === 'string' && item.trim().toLowerCase() !== lower);
  return [trimmed, ...deduped].slice(0, maxItems);
}

export function removeSearchHistoryItem(list, query) {
  const trimmed = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const source = Array.isArray(list) ? list : [];
  return source.filter((item) => typeof item === 'string' && item.trim().toLowerCase() !== trimmed);
}

export function filterSearchHistory(list, input) {
  const source = Array.isArray(list) ? list : [];
  const query = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (!query) return source;
  return source.filter((item) => typeof item === 'string' && item.toLowerCase().includes(query));
}

export function loadSearchHistory(storage) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(SEARCH_HISTORY_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    let result = [];
    for (let i = parsed.length - 1; i >= 0; i -= 1) {
      if (typeof parsed[i] === 'string') {
        result = addSearchHistory(result, parsed[i]);
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function saveSearchHistory(storage, list) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    let cleaned = [];
    if (Array.isArray(list)) {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        if (typeof list[i] === 'string') {
          cleaned = addSearchHistory(cleaned, list[i]);
        }
      }
    }
    storage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(cleaned));
  } catch {}
}
