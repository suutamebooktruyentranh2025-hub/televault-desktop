/**
 * Paginate an array of items with safe clamping when `page` exceeds `totalPages`.
 * @template T
 * @param {T[]} items
 * @param {number} page
 * @param {number} pageSize
 * @returns {{
 *   pageItems: T[],
 *   page: number,
 *   pageSize: number,
 *   totalItems: number,
 *   totalPages: number,
 *   startRow: number,
 *   endRow: number,
 * }}
 */
export function paginateItems(items, page = 1, pageSize = 50) {
  const list = Array.isArray(items) ? items : [];
  const safePageSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : 50;
  const totalItems = list.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const requestedPage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const safePage = Math.min(requestedPage, totalPages);

  if (totalItems === 0) {
    return {
      pageItems: [],
      page: 1,
      pageSize: safePageSize,
      totalItems: 0,
      totalPages: 1,
      startRow: 0,
      endRow: 0,
    };
  }

  const startIndex = (safePage - 1) * safePageSize;
  const endIndex = Math.min(startIndex + safePageSize, totalItems);

  return {
    pageItems: list.slice(startIndex, endIndex),
    page: safePage,
    pageSize: safePageSize,
    totalItems,
    totalPages,
    startRow: startIndex + 1,
    endRow: endIndex,
  };
}
