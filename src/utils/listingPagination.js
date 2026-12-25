/**
 * Decide whether a vault listing should use server-side pagination (100 items/page).
 * Flat scopes ('files', 'stories') can contain 20k+ items, so they paginate in both list and grid views.
 */
export function shouldPaginateListing(viewMode, browseScope) {
  return viewMode === 'list' || browseScope === 'files' || browseScope === 'stories';
}
