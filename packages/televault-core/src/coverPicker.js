const { isDir } = require('./vaultEntry');
const { isInTrash } = require('./trash');

const COVER_IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'bmp',
  'avif',
]);

const VOLUME_FORMAT_ORDER = [
  'cbz',
  'mobi',
  'pdf',
  'epub',
  'cbr',
  'azw3',
  'azw',
  'zip',
  'rar',
  'cb7',
  '7z',
];

const VOLUME_FORMAT_SET = new Set(VOLUME_FORMAT_ORDER);

/** Preferred exact cover stems (index = priority, lower wins). */
const EXACT_COVER_STEMS = [
  'cover',
  'poster',
  'folder',
  'thumb',
  'thumbnail',
  'front',
  'bia',
  'bìa',
];

const COVER_HINT_RE = /\b(cover|poster|folder|thumb|thumbnail|front|bia|bìa)\b|(?:cover|poster|folder|thumb)/i;

const MAX_COVER_SOURCE_BYTES = 20 * 1024 * 1024;

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function toNfc(str) {
  return typeof str === 'string' ? str.normalize('NFC') : '';
}

function normalizeComparable(str) {
  return toNfc(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/\s*[([]\s*[^)\]]*\s*[)\]]\s*/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

function splitFileNameAndExt(fileName) {
  const clean = toNfc(fileName).trim();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) {
    return { stem: clean, ext: '' };
  }
  return {
    stem: clean.slice(0, dot),
    ext: clean.slice(dot + 1).toLowerCase(),
  };
}

function isHiddenOrMetadataSegment(segment) {
  if (!segment) return true;
  const lower = segment.toLowerCase();
  return (
    lower.startsWith('.') ||
    lower.startsWith('._') ||
    lower === '__macosx' ||
    lower === 'thumbs.db' ||
    lower === 'desktop.ini'
  );
}

/**
 * Check whether a filename is an eligible raster cover image (excludes hidden/macOS metadata).
 * @param {string} fileName
 * @returns {boolean}
 */
function isCoverImageFile(fileName) {
  const name = toNfc(fileName).split('/').pop() || '';
  if (!name || isHiddenOrMetadataSegment(name)) return false;
  const { ext } = splitFileNameAndExt(name);
  return COVER_IMAGE_EXTENSIONS.has(ext);
}

/**
 * Extract normalized volume/ebook/archive format extension if recognized.
 * @param {string} fileName
 * @returns {string | null}
 */
function extractVolumeFormat(fileName) {
  const name = toNfc(fileName).split('/').pop() || '';
  if (!name || isHiddenOrMetadataSegment(name)) return null;
  const { ext } = splitFileNameAndExt(name);
  return VOLUME_FORMAT_SET.has(ext) ? ext : null;
}

/**
 * Order and deduplicate detected volume formats following Crawler PC's priority.
 * @param {Iterable<string>} formats
 * @param {number} [maxCount]
 * @returns {string[]}
 */
function sortVolumeFormats(formats, maxCount = 0) {
  const set = new Set();
  for (const fmt of formats || []) {
    if (typeof fmt !== 'string') continue;
    const lower = fmt.trim().toLowerCase();
    if (VOLUME_FORMAT_SET.has(lower)) set.add(lower);
  }
  const ordered = VOLUME_FORMAT_ORDER.filter((fmt) => set.has(fmt));
  return maxCount > 0 ? ordered.slice(0, maxCount) : ordered;
}

/**
 * Determines whether a direct child subfolder is a format/chapter/volume/edition wrapper
 * belonging to the parent series folder (e.g. `CBZ`, `MOBI`, `Chap 1`, `Season 2`,
 * `Trọn bộ`, `Naruto (CBZ)`), rather than an unrelated series inside a category folder.
 *
 * @param {string} subfolderName
 * @param {string} [parentFolderName]
 * @returns {boolean}
 */
function isCoverWrapperSubfolder(subfolderName, parentFolderName = '') {
  const raw = toNfc(subfolderName).trim();
  if (!raw || isHiddenOrMetadataSegment(raw)) return false;

  // Pure numeric chapter/volume folder: "01", "1-10", "001"
  if (/^\d+(?:\.\d+)?(?:\s*[-–~]\s*\d+(?:\.\d+)?)?$/.test(raw)) return true;

  // Bare format or bracketed format suffix: "CBZ", "(CBZ)", "[MOBI]", "Truyện (PDF)"
  if (/^(?:cbz|cbr|cb7|mobi|epub|pdf|azw3?|kfx|raws?|zip|rar|7z|jpg|png|webp|images?|covers?)$/i.test(raw)) {
    return true;
  }

  const norm = normalizeComparable(raw);
  if (!norm) return false;

  if (
    /^(?:sub|subfolder|part|phan|pt|ch|chap|chapter|chuong|hoi|vol|volume|tap|quyen|cuon|book|season|ss|box|arc|act|extra|bonus|omake|oneshot|one\s+shot|side\s+story|gaiden|ngoai\s+truyen|phu\s+luc|tron\s+bo|tong\s+hop|full|complete|ban\s+(?:dep|dich|mau|goc|scan|pdf|cbz|mobi|epub|raw|hd|upscale|dong\s+gop))\b/.test(norm)
  ) {
    return true;
  }
  if (/^[spctv]\s*\d+(?:\b|$)/.test(norm)) return true;

  if (parentFolderName) {
    const parentNorm = normalizeComparable(parentFolderName);
    if (parentNorm && parentNorm.length >= 2) {
      if (norm === parentNorm) return true;
      if (
        (raw.toLowerCase().startsWith(toNfc(parentFolderName).trim().toLowerCase()) ||
          norm.startsWith(`${parentNorm} `)) &&
        (/[([]\s*[^)\]]*(?:cbz|cbr|cb7|mobi|epub|pdf|azw3?|raw|zip|rar|7z|full|hd|mau|scan)[^)\]]*[)\]]/i.test(raw) ||
          /\b(?:cbz|cbr|cb7|mobi|epub|pdf|azw3?|raw|zip|rar|7z|vol|tap|chap|phan|season)\b/i.test(norm))
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Checks whether an entry is eligible as a cover image source.
 * @param {object} entry
 * @returns {boolean}
 */
function isEligibleCoverEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (isDir(entry)) return false;
  const size = Number(entry.size);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_COVER_SOURCE_BYTES) return false;
  if (Array.isArray(entry.parts) && entry.parts.length > 1) return false;
  return true;
}

/**
 * Computes a priority tuple `{ rank, stemOrder, fileName }` for a relative path inside a folder,
 * or returns `null` if the entry cannot be used as that folder's cover.
 *
 * Lower `rank`, then lower `stemOrder`, then natural `fileName` wins.
 *
 * @param {string} relativePath path relative to folderPrefix (no leading slash)
 * @param {string} [folderName]
 * @returns {{ rank: number, stemOrder: number, fileName: string } | null}
 */
function scoreCoverCandidate(relativePath, folderName = '') {
  const rel = toNfc(relativePath);
  if (!rel || rel.endsWith('/')) return null;

  const segments = rel.split('/');
  if (segments.length === 0 || segments.length > 2) return null;
  for (const seg of segments) {
    if (isHiddenOrMetadataSegment(seg)) return null;
  }

  const fileName = segments[segments.length - 1];
  if (!isCoverImageFile(fileName)) return null;

  if (segments.length === 2 && !isCoverWrapperSubfolder(segments[0], folderName)) {
    return null;
  }

  const { stem } = splitFileNameAndExt(fileName);
  const stemLower = stem.trim().toLowerCase();
  const exactIdx = EXACT_COVER_STEMS.indexOf(stemLower);
  const isDirect = segments.length === 1;
  const folderNorm = folderName ? normalizeComparable(folderName) : '';
  const stemNorm = normalizeComparable(stem);
  const matchesFolderTitle = Boolean(folderNorm && stemNorm && stemNorm === folderNorm);
  const hasHint = COVER_HINT_RE.test(stem);

  if (isDirect) {
    if (exactIdx !== -1) {
      return { rank: 0, stemOrder: exactIdx, fileName };
    }
    if (matchesFolderTitle || hasHint) {
      return { rank: 1, stemOrder: matchesFolderTitle ? 0 : 1, fileName };
    }
    return { rank: 2, stemOrder: 0, fileName };
  }

  // Wrapper subfolder (depth === 1)
  if (exactIdx !== -1) {
    return { rank: 3, stemOrder: exactIdx, fileName: rel };
  }
  if (matchesFolderTitle || hasHint) {
    return { rank: 4, stemOrder: matchesFolderTitle ? 0 : 1, fileName: rel };
  }
  return { rank: 5, stemOrder: 0, fileName: rel };
}

/**
 * Compares two candidate scores; returns < 0 if `a` is better than `b`.
 * @param {{ rank: number, stemOrder: number, fileName: string }} a
 * @param {{ rank: number, stemOrder: number, fileName: string }} b
 * @returns {number}
 */
function compareCoverScores(a, b) {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.stemOrder !== b.stemOrder) return a.stemOrder - b.stemOrder;
  return naturalCollator.compare(a.fileName, b.fileName);
}

/**
 * Selects the best cover entry for a given `folderPath` from a list of vault entries.
 * @param {Array<object>} entries
 * @param {string} folderPath
 * @param {string} [folderName]
 * @returns {object | null}
 */
function pickBestFolderCover(entries, folderPath, folderName = '') {
  if (!Array.isArray(entries) || !folderPath) return null;
  const normFolder = toNfc(folderPath.endsWith('/') ? folderPath : `${folderPath}/`);
  const effectiveName =
    folderName || normFolder.split('/').filter(Boolean).at(-1) || '';

  let bestEntry = null;
  let bestScore = null;

  for (const entry of entries) {
    if (!isEligibleCoverEntry(entry)) continue;
    const ePath = toNfc(entry.path);
    if (!ePath.startsWith(normFolder) || ePath === normFolder) continue;
    const rel = ePath.slice(normFolder.length);
    const score = scoreCoverCandidate(rel, effectiveName);
    if (!score) continue;
    if (!bestScore || compareCoverScores(score, bestScore) < 0) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  return bestEntry;
}

/**
 * Collects one best cover target per non-trash folder across a flat list of vault entries.
 * Direct images register on their direct folder; images inside a wrapper/format/chapter
 * subfolder (e.g. `Series/CBZ/poster.png`) register on the parent series folder without
 * emitting duplicate wrapper-folder entries.
 *
 * @param {Array<object>} entries
 * @returns {Array<{ folderPath: string, name: string, messageId: number, localPath: string | null }>}
 */
function collectVaultCoverTargets(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return [];

  /** @type {Map<string, { folderPath: string, name: string, entry: object, score: { rank: number, stemOrder: number, fileName: string } }>} */
  const bestByFolder = new Map();

  function consider(folderPath, folderName, relPath, entry) {
    const score = scoreCoverCandidate(relPath, folderName);
    if (!score) return;
    const prev = bestByFolder.get(folderPath);
    if (!prev || compareCoverScores(score, prev.score) < 0) {
      bestByFolder.set(folderPath, {
        folderPath,
        name: folderName,
        entry,
        score,
      });
    }
  }

  for (const entry of entries) {
    if (!isEligibleCoverEntry(entry)) continue;
    const rawPath = toNfc(entry.path);
    if (!rawPath || isInTrash(rawPath)) continue;

    const parts = rawPath.split('/').filter(Boolean);
    if (parts.length < 2) continue; // root-level file has no folder

    const fileName = parts[parts.length - 1];
    const dirParts = parts.slice(0, -1);
    const dirName = dirParts[dirParts.length - 1];

    if (dirParts.length >= 2) {
      const parentParts = dirParts.slice(0, -1);
      const parentName = parentParts[parentParts.length - 1];
      if (isCoverWrapperSubfolder(dirName, parentName)) {
        const parentPath = `/${parentParts.join('/')}/`;
        consider(parentPath, parentName, `${dirName}/${fileName}`, entry);
        continue;
      }
    }

    const folderPath = `/${dirParts.join('/')}/`;
    consider(folderPath, dirName, fileName, entry);
  }

  return [...bestByFolder.values()]
    .map((item) => ({
      folderPath: item.folderPath,
      name: item.name,
      messageId: item.entry.messageId,
      localPath: item.entry.localPath ?? null,
    }))
    .sort((a, b) => naturalCollator.compare(a.folderPath, b.folderPath));
}

module.exports = {
  COVER_IMAGE_EXTENSIONS,
  VOLUME_FORMAT_ORDER,
  MAX_COVER_SOURCE_BYTES,
  isCoverImageFile,
  isCoverWrapperSubfolder,
  isEligibleCoverEntry,
  scoreCoverCandidate,
  compareCoverScores,
  pickBestFolderCover,
  extractVolumeFormat,
  sortVolumeFormats,
  collectVaultCoverTargets,
};
