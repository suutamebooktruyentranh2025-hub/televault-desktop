export const YOUTUBE_DEFAULT_ROOT_FOLDER = '/YouTube/';
export const YOUTUBE_SINGLE_VIDEOS_FOLDER = '/YouTube/Single Videos/';

const VALID_ID_RE = /^[A-Za-z0-9_-]+$/;
const VALID_CHANNEL_HANDLE_RE = /^@[A-Za-z0-9._-]+$/;
const VALID_CHANNEL_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const INVALID_NAME_CHARS_RE = /[/\\:*?"<>|\x00-\x1F]/g;
const WHITESPACE_RE = /\s+/g;
const VIDEO_ID_SUFFIX_RE = /\[([A-Za-z0-9_-]+)\]$/;

function createSourceError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

/**
 * Checks whether a hostname is a genuine YouTube domain.
 * @param {string} host
 */
function isYoutubeHost(host) {
  const normalized = String(host || '').toLowerCase();
  return (
    normalized === 'youtube.com' ||
    normalized.endsWith('.youtube.com') ||
    normalized === 'youtu.be'
  );
}

/**
 * Validates an extracted YouTube video or playlist ID.
 * @param {string | null | undefined} id
 */
function assertValidId(id, kind) {
  const trimmed = String(id || '').trim();
  if (!trimmed || !VALID_ID_RE.test(trimmed)) {
    throw createSourceError('INVALID_URL', `Invalid YouTube ${kind} ID`);
  }
  return trimmed;
}

/**
 * Parses a YouTube URL into a video, playlist, or mixed descriptor without choosing scope yet.
 * Rejects non-YouTube hosts, non-HTTP(S) schemes, credentials, missing IDs, and illegal ID characters.
 * @param {string} raw
 * @returns {{ kind: 'video' | 'playlist' | 'mixed', videoId?: string, playlistId?: string }}
 */
export function inspectSourceUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    throw createSourceError('INVALID_URL', 'Empty YouTube URL');
  }

  let parsed;
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  try {
    parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    throw createSourceError('INVALID_URL', 'Invalid YouTube URL');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw createSourceError('INVALID_URL', 'Unsupported URL protocol');
  }
  if (parsed.username || parsed.password) {
    throw createSourceError('INVALID_URL', 'URL credentials are not allowed');
  }
  if (!isYoutubeHost(parsed.hostname)) {
    throw createSourceError('INVALID_URL', 'Not a YouTube URL');
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);
  const rawListId = parsed.searchParams.get('list');
  const listId = rawListId != null ? rawListId.trim() : '';

  // Recognize channel /playlists URLs on youtube.com (never youtu.be).
  if (host !== 'youtu.be' && !listId) {
    if (segments.length === 2 && segments[1].toLowerCase() === 'playlists' && segments[0].startsWith('@')) {
      const handle = segments[0];
      if (handle === '@' || handle.includes('..') || !VALID_CHANNEL_HANDLE_RE.test(handle)) {
        throw createSourceError('INVALID_URL', 'Invalid YouTube channel handle');
      }
      return { kind: 'channel_playlists', channelId: handle };
    }
    if (
      segments.length === 3
      && segments[2].toLowerCase() === 'playlists'
      && ['channel', 'c', 'user'].includes(segments[0].toLowerCase())
    ) {
      const prefix = segments[0].toLowerCase();
      const seg = segments[1];
      if (!seg || seg === '.' || seg === '..' || seg.includes('..') || !VALID_CHANNEL_SEGMENT_RE.test(seg)) {
        throw createSourceError('INVALID_URL', 'Invalid YouTube channel identifier');
      }
      return { kind: 'channel_playlists', channelId: `${prefix}/${seg}` };
    }
  }

  let rawVideoId = '';
  if (host === 'youtu.be') {
    if (segments.length >= 1) {
      rawVideoId = segments[0].trim();
    }
  } else if (
    segments.length >= 2 &&
    (segments[0] === 'shorts' || segments[0] === 'embed' || segments[0] === 'live')
  ) {
    rawVideoId = segments[1].trim();
  } else {
    const vParam = parsed.searchParams.get('v');
    rawVideoId = vParam != null ? vParam.trim() : '';
  }

  const hasVideo = rawVideoId.length > 0;
  const hasList = listId.length > 0;

  if (!hasVideo && !hasList) {
    throw createSourceError('INVALID_URL', 'Missing YouTube video or playlist ID');
  }

  const videoId = hasVideo ? assertValidId(rawVideoId, 'video') : undefined;
  const playlistId = hasList ? assertValidId(listId, 'playlist') : undefined;

  if (videoId && playlistId) {
    return { kind: 'mixed', videoId, playlistId };
  }
  if (playlistId) {
    return { kind: 'playlist', playlistId };
  }
  return { kind: 'video', videoId };
}

/**
 * Parses a YouTube URL and resolves mixed URLs according to `scope` (default `'video'`).
 * @param {string} raw
 * @param {'video' | 'playlist'} [scope='video']
 * @returns {{ kind: 'video' | 'playlist', id: string }}
 */
export function parseSource(raw, scope = 'video') {
  const inspected = inspectSourceUrl(raw);
  if (inspected.kind === 'channel_playlists') {
    return { kind: 'channel_playlists', id: inspected.channelId };
  }
  if (inspected.kind === 'mixed') {
    if (scope === 'playlist') {
      return { kind: 'playlist', id: inspected.playlistId };
    }
    return { kind: 'video', id: inspected.videoId };
  }
  if (inspected.kind === 'playlist') {
    return { kind: 'playlist', id: inspected.playlistId };
  }
  return { kind: 'video', id: inspected.videoId };
}

/**
 * Extracts and deduplicates YouTube video/playlist sources from free-form text.
 * Supports newlines, spaces, commas, prose, markdown parentheses, and bare YouTube URLs.
 * @param {string} rawText
 * @param {{ defaultMixedScope?: 'video' | 'playlist' }} [options]
 * @returns {{ sources: Array<{ kind: 'video' | 'playlist', id: string }>, ignoredCount: number }}
 */
export function extractSourcesFromText(rawText, { defaultMixedScope = 'playlist' } = {}) {
  const text = String(rawText ?? '');
  if (!text.trim()) {
    return { sources: [], ignoredCount: 0 };
  }

  const scope = defaultMixedScope === 'video' ? 'video' : 'playlist';
  const tokenRe = /https?:\/\/[^\s"'<>)\],]+|(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\/[^\s"'<>)\],]+/gi;
  const seen = new Set();
  const sources = [];
  let ignoredCount = 0;

  let match;
  while ((match = tokenRe.exec(text)) !== null) {
    const cleaned = match[0].replace(/[.,;:!?)'"\]]+$/g, '');
    if (!cleaned) continue;
    try {
      // Ensure strict URL validation via inspectSourceUrl + parseSource.
      inspectSourceUrl(cleaned);
      const source = parseSource(cleaned, scope);
      const key = `${source.kind}:${source.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        sources.push(source);
      }
    } catch {
      ignoredCount += 1;
    }
  }

  return { sources, ignoredCount };
}

/**
 * Rebuilds a clean canonical HTTPS YouTube URL strictly from validated source kind and ID.
 * @param {{ kind: 'video' | 'playlist', id: string }} source
 * @returns {string}
 */
export function canonical(source) {
  if (source?.kind === 'channel_playlists') {
    const rawId = String(source.id || '').trim();
    if (rawId.startsWith('@')) {
      if (rawId === '@' || rawId.includes('..') || !VALID_CHANNEL_HANDLE_RE.test(rawId)) {
        throw createSourceError('INVALID_URL', 'Invalid YouTube channel handle');
      }
      return `https://www.youtube.com/${rawId}/playlists`;
    }
    const parts = rawId.split('/');
    if (
      parts.length === 2
      && ['channel', 'c', 'user'].includes(parts[0])
      && parts[1]
      && parts[1] !== '.'
      && parts[1] !== '..'
      && !parts[1].includes('..')
      && VALID_CHANNEL_SEGMENT_RE.test(parts[1])
    ) {
      return `https://www.youtube.com/${parts[0]}/${parts[1]}/playlists`;
    }
    throw createSourceError('INVALID_URL', 'Invalid YouTube channel ID');
  }
  if (!source || (source.kind !== 'video' && source.kind !== 'playlist')) {
    throw createSourceError('INVALID_URL', 'Invalid YouTube source object');
  }
  const safeId = assertValidId(source.id, source.kind);
  if (source.kind === 'playlist') {
    return `https://www.youtube.com/playlist?list=${safeId}`;
  }
  return `https://www.youtube.com/watch?v=${safeId}`;
}

/**
 * Sanitizes a YouTube playlist or video title for use as a TeleVault folder/file name.
 * Matches `sanitizeYoutubeName` in televault-mobile.
 * @param {string} raw
 * @param {number} [maxLength=90]
 * @returns {string}
 */
export function sanitizeYoutubeName(raw, maxLength = 90) {
  const stripped = String(raw ?? '')
    .replace(INVALID_NAME_CHARS_RE, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim();
  if (!stripped || stripped === '.' || stripped === '..') {
    return 'YouTube Video';
  }
  const capped = stripped.length > maxLength
    ? stripped.slice(0, maxLength).trimEnd()
    : stripped;
  return capped || 'YouTube Video';
}

/**
 * Normalizes a TeleVault folder path so it starts and ends with `/` and rejects `..` traversal.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeFolder(raw) {
  let s = String(raw ?? '').replace(/\\/g, '/').trim();
  if (!s) return YOUTUBE_DEFAULT_ROOT_FOLDER;
  const parts = s.split('/');
  for (const part of parts) {
    if (part === '..') {
      throw createSourceError('INVALID_FOLDER', 'Folder path cannot contain parent traversal (..)');
    }
  }
  if (!s.startsWith('/')) s = `/${s}`;
  s = s.replace(/\/+/g, '/');
  if (!s.endsWith('/')) s = `${s}/`;
  return s;
}

/**
 * Resolves the TeleVault destination folder path for a source (always ending in `/`).
 * @param {{ kind: 'video' | 'playlist', id: string }} source
 * @param {string} title
 * @param {string | null | undefined} [customFolder]
 * @returns {string}
 */
export function destination(source, title, customFolder) {
  if (customFolder != null && String(customFolder).trim().length > 0) {
    return normalizeFolder(customFolder);
  }
  if (source?.kind === 'playlist') {
    return `${YOUTUBE_DEFAULT_ROOT_FOLDER}${sanitizeYoutubeName(title, 60)}/`;
  }
  return YOUTUBE_SINGLE_VIDEOS_FOLDER;
}

/**
 * Builds a deterministic MP4 filename preserving `[videoId]` for deduplication.
 * @param {string} title
 * @param {string} videoId
 * @returns {string}
 */
export function fileName(title, videoId) {
  const safeTitle = sanitizeYoutubeName(title, 90);
  const safeId = String(videoId ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeId) return `${safeTitle}.mp4`;
  return `${safeTitle} [${safeId}].mp4`;
}

/**
 * Extracts the `[videoId]` suffix from a logical Vault filename (including `.tvenc` / `.mp4`).
 * @param {string} name
 * @returns {string | null}
 */
export function extractVideoIdFromName(name) {
  let base = String(name ?? '').trim();
  if (!base) return null;
  if (base.toLowerCase().endsWith('.tvenc')) {
    base = base.slice(0, -6);
  }
  if (base.toLowerCase().endsWith('.mp4')) {
    base = base.slice(0, -4);
  }
  const match = VIDEO_ID_SUFFIX_RE.exec(base.trimEnd());
  return match ? match[1] : null;
}
