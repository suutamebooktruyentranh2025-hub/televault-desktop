const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareQueueNames(a, b) {
  return NAME_COLLATOR.compare(String(a || ''), String(b || ''));
}

/**
 * Sort queue items by `name` or `size`, keeping active/running items pinned first.
 * @param {Array<any>} items
 * @param {{ field: 'name' | 'size', direction: 'asc' | 'desc' }} sort
 * @param {{ getName?: (x: any) => string, getSize?: (x: any) => number, isActive?: (x: any) => boolean }} [opts]
 */
export function sortQueueItems(items, sort, opts = {}) {
  if (!Array.isArray(items) || !sort || (sort.field !== 'name' && sort.field !== 'size')) {
    return Array.isArray(items) ? [...items] : [];
  }
  const dir = sort.direction === 'desc' ? -1 : 1;
  const getName = opts.getName || ((x) => x?.fileName ?? x?.label ?? '');
  const getSize = opts.getSize || ((x) => Number(x?.size ?? x?.totalBytes) || 0);
  const isActive = opts.isActive || (() => false);

  const activeItems = [];
  const otherItems = [];
  for (const item of items) {
    if (isActive(item)) activeItems.push(item);
    else otherItems.push(item);
  }

  otherItems.sort((a, b) => {
    if (sort.field === 'size') {
      const diff = (Number(getSize(a)) || 0) - (Number(getSize(b)) || 0);
      if (diff !== 0) return diff * dir;
      return compareQueueNames(getName(a), getName(b));
    }
    return compareQueueNames(getName(a), getName(b)) * dir;
  });

  return [...activeItems, ...otherItems];
}

/**
 * Reorder an array of IDs by placing `draggedId` before or after `targetId`.
 * Returns a new array; returns a shallow copy unchanged if inputs are invalid or no-op.
 * @param {Array<string>} orderedIds
 * @param {string} draggedId
 * @param {string} targetId
 * @param {'before' | 'after'} [position]
 */
export function reorderQueueIds(orderedIds, draggedId, targetId, position = 'before') {
  if (!Array.isArray(orderedIds)) return [];
  const next = [...orderedIds];
  if (!draggedId || !targetId || draggedId === targetId) return next;
  const fromIdx = next.indexOf(draggedId);
  const toIdx = next.indexOf(targetId);
  if (fromIdx === -1 || toIdx === -1) return next;

  const [moved] = next.splice(fromIdx, 1);
  const targetIdxAfterRemove = next.indexOf(targetId);
  const insertIdx = position === 'after' ? targetIdxAfterRemove + 1 : targetIdxAfterRemove;
  next.splice(insertIdx, 0, moved);
  return next;
}
