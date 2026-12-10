/**
 * Build a `tv-local://` URL for an absolute local file path, safely encoding
 * spaces, `#`, `?`, `%`, Unicode characters, and Windows backslashes.
 *
 * @param {string | null | undefined} localPath
 * @returns {string}
 */
export function toTvLocalUrl(localPath) {
  if (!localPath) return '';
  return `tv-local://file?path=${encodeURIComponent(String(localPath))}`;
}
