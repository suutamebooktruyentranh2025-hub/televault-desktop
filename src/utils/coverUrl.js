import { toTvLocalUrl } from './localMediaUrl.js';

export const PREVIEWABLE_IMAGE_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'avif',
]);

/**
 * Formats detected volume formats into a compact uppercase badge label (`CBZ · MOBI`).
 * @param {string[] | null | undefined} formats
 * @param {number} [maxBadges]
 * @returns {string}
 */
export function formatCoverFormatsBadge(formats, maxBadges = 3) {
  if (!Array.isArray(formats) || formats.length === 0) return '';
  const cleaned = [];
  for (const raw of formats) {
    if (typeof raw !== 'string') continue;
    const upper = raw.trim().toUpperCase();
    if (upper && !cleaned.includes(upper)) {
      cleaned.push(upper);
      if (maxBadges > 0 && cleaned.length >= maxBadges) break;
    }
  }
  return cleaned.join(' · ');
}

/**
 * Checks if a filename has a previewable image extension (excluding hidden/macOS metadata files).
 * @param {string | null | undefined} fileName
 * @returns {boolean}
 */
export function isPreviewableImageName(fileName) {
  if (typeof fileName !== 'string') return false;
  const base = fileName.split('/').pop() || '';
  if (!base || base.startsWith('.') || base.startsWith('._')) return false;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return false;
  const ext = base.slice(dot + 1).toLowerCase();
  return PREVIEWABLE_IMAGE_EXT.has(ext);
}

/**
 * Builds a deterministic cache key for in-memory cover URL caching.
 * @param {{ source?: 'vault' | 'gdrive', chatId?: number | string | null, id?: number | string | null, revision?: string | null }} opts
 * @returns {string}
 */
export function buildCoverCacheKey({ source = 'vault', chatId = null, id = null, revision = null } = {}) {
  if (id == null || id === '') return '';
  if (source === 'gdrive') {
    return revision ? `gdrive:${id}:${revision}` : `gdrive:${id}`;
  }
  const scope =
    chatId == null || chatId === '' || chatId === 'personal'
      ? 'personal'
      : String(chatId);
  return `vault:${scope}:${String(id)}`;
}

/**
 * Converts an absolute local file path into a `tv-local://` URL for safe `<img>` rendering.
 * @param {string | null | undefined} localPath
 * @returns {string}
 */
export function resolveInitialCoverUrl(localPath) {
  if (!localPath || typeof localPath !== 'string') return '';
  return toTvLocalUrl(localPath);
}

/**
 * Creates a bounded LRU cache mapping cover cache keys to resolved `tv-local://` URLs.
 * @param {number} [maxEntries]
 */
export function createCoverUrlLru(maxEntries = 2000) {
  const limit = Math.max(1, Math.floor(Number(maxEntries) || 2000));
  const map = new Map();

  return {
    get(key) {
      if (!key || !map.has(key)) return null;
      const val = map.get(key);
      map.delete(key);
      map.set(key, val);
      return val;
    },
    set(key, value) {
      if (!key || !value) return;
      if (map.has(key)) {
        map.delete(key);
      } else if (map.size >= limit) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(key, value);
    },
    delete(key) {
      if (key) map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

export const sharedCoverUrlCache = createCoverUrlLru(2000);

/**
 * Evicts a broken cover URL from the LRU cache and determines whether the hook
 * should fall back once to an IPC thumbnail fetch when `initialLocalPath` was stale.
 *
 * @param {{
 *   cacheKey?: string,
 *   initialUrl?: string,
 *   initialFailed?: boolean,
 *   id?: number | string | null,
 *   cache?: ReturnType<typeof createCoverUrlLru>,
 * }} opts
 * @returns {{ shouldFallback: boolean }}
 */
export function shouldFallbackToCoverIpcOnError({
  cacheKey = '',
  initialUrl = '',
  initialFailed = false,
  id = null,
  cache = sharedCoverUrlCache,
} = {}) {
  if (cacheKey && cache) {
    cache.delete(cacheKey);
  }
  const canFetchViaIpc = id != null && id !== '';
  const shouldFallback = Boolean(initialUrl && !initialFailed && canFetchViaIpc);
  return { shouldFallback };
}

/**
 * Sets dynamic tooltip on hover only when the element's text is actually truncated.
 * @param {React.MouseEvent<HTMLElement>} event
 * @param {string} fullText
 */
export function applyConditionalTruncationTitle(event, fullText) {
  const el = event?.currentTarget;
  if (!el) return;
  const isOverflowing =
    el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  el.title = isOverflowing && fullText ? fullText : '';
}
