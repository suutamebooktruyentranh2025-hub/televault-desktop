const { isDir, entryName } = require('./vaultEntry');
const { isInTrash } = require('./trash');

function visibleFiles(all) {
  return all.filter((e) => !isDir(e) && !isInTrash(e.path));
}

const FORMAT_EDITION_TOKENS = new Set([
  'cbz', 'cbr', 'cb7', 'mobi', 'epub', 'pdf', 'azw', 'azw3', 'kfx',
  'raw', 'raws', 'zip', 'rar', 'tar', '7z',
  'jpg', 'jpeg', 'png', 'webp', 'image', 'images', 'cover', 'covers',
  'kindle', 'kobo', 'kcc',
  'upscale', 'scan', 'scans', 'hd', 'hq', 'full', 'complete',
  'color', 'colored', 'colour', 'mau',
  'english', 'eng', 'vietsub', 'viet', 'vietnamese', 'jp', 'jpn', 'japanese',
  'file', 'files', 'dinh', 'dang', 'format',
  'ban', 'dep', 'dich', 'goc', 'dong', 'gop',
  'remastered', 'v2', 'v3', 'ver',
]);

function normalizePlain(str) {
  return (typeof str === 'string' ? str.normalize('NFC') : '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeComparable(str) {
  return (typeof str === 'string' ? str.normalize('NFC') : '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/\s*[([]\s*[^)\]]*\s*[)\]]\s*/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Iterates every ancestor folder prefix (with leading and trailing `/`) of a normalized file path.
 * E.g. `/a/b/c/file.cbz` -> `/a/`, `/a/b/`, `/a/b/c/`.
 * @param {string} normFilePath
 * @param {(prefix: string) => void} callback
 */
function forEachAncestorPrefix(normFilePath, callback) {
  if (!normFilePath || typeof normFilePath !== 'string') return;
  let slash = normFilePath.indexOf('/', 1);
  while (slash !== -1) {
    callback(normFilePath.slice(0, slash + 1));
    slash = normFilePath.indexOf('/', slash + 1);
  }
}

const WRAPPER_SUFFIX_RE = /(?:^|\s)(?:cbz|cbr|cb7|mobi|epub|pdf|azw3?|kfx|raws?|zip|rar|tar|7z|kindle|kobo|kcc|upscale|scans?|hd|hq|full|complete|colou?r(?:ed)?|mau|vol|volume|tap|quyen|cuon|chap|chapter|chuong|hoi|phan|part|season|ss|book|extra|bonus|omake|ban|dep|dich|goc|tron)\b/i;

function isSubfolderOrFormat(folderName, potentialStoryName = '') {
  if (!folderName) return false;
  const name = folderName.normalize('NFC').trim();
  if (!name) return false;

  // Short chapter/volume numeric ranges (e.g. "01-10", "1-5") or zero-padded volumes ("01", "001").
  // Guard: excludes 4-digit year folders ("2024", "2020-2024") and plain titles like "86".
  if (/^(?:\d{1,3}(?:\.\d+)?\s*[-–~]\s*\d{1,3}(?:\.\d+)?|0\d{1,3})$/.test(name)) return true;

  // Entire folder name consists solely of format/device/edition/media tokens.
  // Guard: require EVERY token to be in the allowlist so real titles ending in (Upscale)/(Scan) never match.
  const plain = normalizePlain(name);
  const tokens = plain.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (tokens.length > 0 && tokens.every((tok) => FORMAT_EDITION_TOKENS.has(tok))) {
    return true;
  }

  // Unambiguous chapter / volume / part / season / extra wrapper prefixes (accent-insensitive).
  // Guard: omit ambiguous story-title starters like "act", "box", "book", "tron bo", "tong hop", "ngoai truyen".
  if (/^(?:sub|subfolder|pt|ch|chap|chapter|chuong|hoi|vol|volume|tap|quyen|cuon|extra|bonus|omake|oneshot|one\s+shot|side\s+story|gaiden|phu\s+luc)(?:\b|$)/.test(plain)) {
    return true;
  }
  if (/^(?:part|phan|season|ss|special|sp|ova)(?:$|\s*\d+|\s*[-–:])/.test(plain)) {
    return true;
  }
  if (/^[spctv]\s*\d+(?:\b|$)/.test(plain)) return true;
  if (/\b(?:chap|chapter|chuong|vol|volume|tap|quyen|cuon|hoi)\s*\d+/.test(plain)) return true;

  // Parent-title-matching subfolder (normalized, ignoring parenthetical tags and accents).
  // Guard: when child has extra trailing words, require a format/volume/edition suffix indicator
  // so sibling/category matches like "/Truyện/Truyện Kiều/" or "/2024/2024 Best/" never roll up.
  if (potentialStoryName) {
    const parentNorm = normalizeComparable(potentialStoryName);
    const childNorm = normalizeComparable(name);
    if (parentNorm.length >= 2) {
      if (childNorm === parentNorm) return true;
      if (childNorm.startsWith(`${parentNorm} `)) {
        const suffix = childNorm.slice(parentNorm.length).trim();
        if (/^\d+(?:\s*[-–~]\s*\d+)?$/.test(suffix) || WRAPPER_SUFFIX_RE.test(suffix)) {
          return true;
        }
      }
    }

    const sName = potentialStoryName.normalize('NFC').trim().toLowerCase();
    const lName = name.toLowerCase();
    if (lName !== sName && lName.startsWith(sName)) {
      const rest = lName.slice(sName.length).trim();
      if (/^[([\s\-_]/.test(rest) && WRAPPER_SUFFIX_RE.test(rest)) {
        return true;
      }
    }
  }

  return false;
}

function extractStoryFolder(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  const normPath = filePath.normalize('NFC');
  const parts = normPath.split('/').filter(Boolean);
  if (parts.length <= 1) return null; // file at root

  // Start from parts.length - 2 (direct parent of the file)
  let storyIndex = parts.length - 2;

  // If there are parent and grandparent, check if parent is format/subfolder
  if (storyIndex > 0) {
    const parentName = parts[storyIndex];
    const grandParentName = parts[storyIndex - 1];
    if (isSubfolderOrFormat(parentName, grandParentName)) {
      storyIndex -= 1;
      // Trace further up if previous parent is also a subfolder indicator
      while (storyIndex > 0) {
        const currentName = parts[storyIndex];
        const nextAbove = parts[storyIndex - 1];
        if (isSubfolderOrFormat(currentName, nextAbove)) {
          storyIndex -= 1;
        } else {
          break;
        }
      }
    }
  }

  const storyPathParts = parts.slice(0, storyIndex + 1);
  const path = `/${storyPathParts.join('/')}/`;
  const name = parts[storyIndex];
  const subtextParts = parts.slice(0, storyIndex);
  const subtext = subtextParts.join(' / ');

  return { path, name, subtext };
}

const formatterCache = new Map();
function getLocalDateFormatter(timeZone) {
  const tzKey = timeZone || 'default';
  let fmt = formatterCache.get(tzKey);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatterCache.set(tzKey, fmt);
  }
  return fmt;
}

function formatLocalDate(date, timeZone) {
  const d = date instanceof Date ? date : new Date(date);
  return getLocalDateFormatter(timeZone).format(d);
}

function buildDateRange(endDate, days, timeZone) {
  const fmt = getLocalDateFormatter(timeZone);
  const keys = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(endDate);
    d.setDate(d.getDate() - i);
    keys.push(fmt.format(d));
  }
  return keys;
}

/**
 * @param {import('./vaultEntry').VaultEntry[]} all
 * @param {{ rangeDays?: number, today?: Date, timeZone?: string, topN?: number, includeDayFiles?: boolean }} [options]
 */
function buildDashboardStats(all, options = {}) {
  const rangeDays = options.rangeDays ?? 30;
  const today = options.today ?? new Date();
  const timeZone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const topN = options.topN ?? 100;
  const includeDayFiles = options.includeDayFiles ?? false;
  const fmt = getLocalDateFormatter(timeZone);

  const files = visibleFiles(all);
  const totalFiles = files.length;
  const totalBytes = files.reduce((sum, e) => sum + (e.size || 0), 0);

  /** @type {Map<string, { path: string, name: string, subtext: string, bytes: number, fileCount: number, vaultId?: string }>} */
  const folderMap = new Map();
  // Pass 1: discover story folders
  for (const file of files) {
    const folder = extractStoryFolder(file.path);
    if (!folder) continue;
    const vaultId = file.vaultId || 'personal';
    const mapKey = `${vaultId}:${folder.path}`;
    if (!folderMap.has(mapKey)) {
      folderMap.set(mapKey, {
        path: folder.path,
        name: folder.name,
        subtext: folder.subtext,
        bytes: 0,
        fileCount: 0,
        vaultId,
      });
    }
  }
  // Pass 2: recursively roll up descendant files into every matching ancestor story folder
  for (const file of files) {
    const normPath = typeof file.path === 'string' ? file.path.normalize('NFC') : file.path;
    const vaultId = file.vaultId || 'personal';
    const keyPrefix = `${vaultId}:`;
    const fileSize = file.size || 0;
    forEachAncestorPrefix(normPath, (prefix) => {
      const row = folderMap.get(`${keyPrefix}${prefix}`);
      if (!row) return;
      row.bytes += fileSize;
      row.fileCount += 1;
    });
  }
  const topFolders = [...folderMap.values()]
    .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))
    .slice(0, topN);

  const toValidDate = (v) => {
    const d = v instanceof Date ? v : new Date(v || 0);
    return Number.isNaN(d.getTime()) ? new Date(0) : d;
  };

  const topFiles = [...files]
    .sort((a, b) => (b.size || 0) - (a.size || 0) || a.path.localeCompare(b.path))
    .slice(0, topN)
    .map((e) => ({
      messageId: e.messageId,
      path: e.path,
      name: entryName(e),
      bytes: e.size || 0,
      mtime: toValidDate(e.mtime).toISOString(),
      vaultId: e.vaultId || 'personal',
    }));

  const dateKeys = buildDateRange(today, rangeDays, timeZone);
  /** @type {Map<string, { date: string, fileCount: number, bytes: number, files?: any[] }>} */
  const byDay = new Map(
    dateKeys.map((date) => [
      date,
      includeDayFiles
        ? { date, fileCount: 0, bytes: 0, files: [] }
        : { date, fileCount: 0, bytes: 0 },
    ])
  );

  for (const file of files) {
    const mDate = toValidDate(file.mtime);
    const key = fmt.format(mDate);
    const bucket = byDay.get(key);
    if (!bucket) continue;
    const fileSize = file.size || 0;
    bucket.fileCount += 1;
    bucket.bytes += fileSize;
    if (includeDayFiles && bucket.files) {
      bucket.files.push({
        messageId: file.messageId,
        path: file.path,
        name: entryName(file),
        bytes: fileSize,
        mtime: mDate.toISOString(),
        vaultId: file.vaultId || 'personal',
      });
    }
  }

  const uploadsPerDay = dateKeys.map((date) => {
    const b = byDay.get(date);
    if (includeDayFiles && b && Array.isArray(b.files) && b.files.length > 1) {
      b.files.sort((a, bFile) => bFile.bytes - a.bytes);
    }
    return b;
  });

  return { totalFiles, totalBytes, topFolders, topFiles, uploadsPerDay };
}

module.exports = { buildDashboardStats, visibleFiles, extractStoryFolder, forEachAncestorPrefix };
