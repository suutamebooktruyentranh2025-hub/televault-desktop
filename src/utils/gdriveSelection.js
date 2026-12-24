/**
 * Pure selection helpers for Google Drive Activity tabs (Queue / Errors / History).
 */

/**
 * Prune IDs from `selectedSet` that are no longer present in `items`.
 * Returns the original `Set` reference when unchanged to avoid unnecessary re-renders.
 *
 * @template T
 * @param {Set<string>} selectedSet
 * @param {T[]} items
 * @param {(item: T) => string | null | undefined} getKey
 * @returns {Set<string>}
 */
export function reconcileSelection(selectedSet, items, getKey) {
  if (!(selectedSet instanceof Set) || selectedSet.size === 0) {
    return selectedSet instanceof Set ? selectedSet : new Set();
  }
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return new Set();

  const validKeys = new Set();
  for (const item of list) {
    const key = getKey(item);
    if (key) validKeys.add(key);
  }

  let changed = false;
  const next = new Set();
  for (const id of selectedSet) {
    if (validKeys.has(id)) {
      next.add(id);
    } else {
      changed = true;
    }
  }
  return changed ? next : selectedSet;
}

/**
 * Compute selection summary against the current `items`, ignoring stale IDs
 * and deduplicating duplicate item keys.
 *
 * @template T
 * @param {Set<string>} selectedSet
 * @param {T[]} items
 * @param {(item: T) => string | null | undefined} getKey
 * @returns {{ selectedIds: string[], selectedCount: number, totalCount: number, allSelected: boolean, someSelected: boolean }}
 */
export function getSelectionSummary(selectedSet, items, getKey) {
  const list = Array.isArray(items) ? items : [];
  const validKeys = new Set();
  for (const item of list) {
    const key = getKey(item);
    if (key) validKeys.add(key);
  }

  const selectedIds = [];
  if (selectedSet instanceof Set) {
    for (const id of selectedSet) {
      if (validKeys.has(id)) selectedIds.push(id);
    }
  }

  const totalCount = validKeys.size;
  const selectedCount = selectedIds.length;
  const allSelected = totalCount > 0 && selectedCount === totalCount;
  const someSelected = selectedCount > 0 && selectedCount < totalCount;

  return {
    selectedIds,
    selectedCount,
    totalCount,
    allSelected,
    someSelected,
  };
}

/**
 * Toggle select-all for `items`: clears selection if all valid keys are already
 * selected; otherwise selects every valid key.
 *
 * @template T
 * @param {Set<string>} selectedSet
 * @param {T[]} items
 * @param {(item: T) => string | null | undefined} getKey
 * @returns {Set<string>}
 */
export function toggleSelectAll(selectedSet, items, getKey) {
  const list = Array.isArray(items) ? items : [];
  const allKeys = new Set();
  for (const item of list) {
    const key = getKey(item);
    if (key) allKeys.add(key);
  }
  if (allKeys.size === 0) return new Set();

  let selectedValidCount = 0;
  if (selectedSet instanceof Set) {
    for (const key of allKeys) {
      if (selectedSet.has(key)) selectedValidCount += 1;
    }
  }

  if (selectedValidCount === allKeys.size) {
    return new Set();
  }
  return allKeys;
}

/**
 * Deduplicate, filter falsy values, and split IDs into chunks.
 *
 * @param {Array<string | null | undefined>} ids
 * @param {number} [chunkSize=500]
 * @returns {string[][]}
 */
export function chunkIds(ids, chunkSize = 500) {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const size = Math.max(1, Math.floor(chunkSize) || 500);
  const unique = [];
  const seen = new Set();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const chunks = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }
  return chunks;
}
