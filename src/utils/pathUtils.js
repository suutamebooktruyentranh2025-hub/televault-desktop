/**
 * Sanitizes and normalizes folder paths in televault:
 * - Replaces backslashes with forward slashes
 * - Collapses consecutive slashes
 * - Ensures leading and trailing slashes
 * - Preserves legitimate consecutive identical folder names (e.g. /a/b/b/)
 *
 * @param {string} path
 * @returns {string}
 */
export function sanitizeFolderPath(path) {
  if (!path || typeof path !== 'string') return '/';
  const normalized = path.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return '/';

  return `/${segments.join('/')}/`;
}
