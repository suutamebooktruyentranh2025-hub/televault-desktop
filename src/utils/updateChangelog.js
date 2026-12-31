const VALID_TYPES = new Set(['new', 'fix', 'improve']);

/**
 * Parse a changelog entry into a normalized `{ type, title, body }` object.
 * Extracts a leading `**Title.**` or `**Title:**` prefix when present.
 * @param {{ type?: string, text?: string } | string} item
 * @returns {{ type: 'new' | 'fix' | 'improve' | 'other', title: string | null, body: string }}
 */
export function parseChangelogEntry(item) {
  const rawType = typeof item === 'object' && item !== null ? item.type : 'other';
  const type = VALID_TYPES.has(rawType) ? rawType : 'other';
  const rawText = typeof item === 'string' ? item : String(item?.text ?? '');
  const trimmed = rawText.trim();

  const leadMatch = trimmed.match(/^\*\*(.+?)\*\*\s*(.*)$/s);
  if (leadMatch) {
    const cleanTitle = leadMatch[1].replace(/[.:]+$/, '').trim();
    const body = leadMatch[2].trim();
    return {
      type,
      title: cleanTitle || null,
      body,
    };
  }

  return {
    type,
    title: null,
    body: trimmed,
  };
}

/**
 * Split a string containing inline `**bold**` and `` `code` `` markers into typed text segments.
 * @param {string} text
 * @returns {Array<{ text: string, bold: boolean, code?: boolean }>}
 */
export function parseInlineBoldSegments(text) {
  const source = String(text ?? '');
  if (!source) return [];

  const segments = [];
  const regex = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(source)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: source.slice(lastIndex, match.index), bold: false });
    }
    if (match[1] !== undefined) {
      segments.push({ text: match[1], bold: true });
    } else if (match[2] !== undefined) {
      segments.push({ text: match[2], bold: false, code: true });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < source.length) {
    segments.push({ text: source.slice(lastIndex), bold: false });
  }

  return segments;
}

/**
 * Filter changelog items by category (`'all' | 'new' | 'improve' | 'fix'`).
 * @param {Array<{ type?: string, text?: string }>} items
 * @param {string} filterType
 * @returns {Array<{ type?: string, text?: string }>}
 */
export function filterChangelogItems(items, filterType = 'all') {
  if (!Array.isArray(items)) return [];
  if (!filterType || filterType === 'all') return items;
  return items.filter((item) => item?.type === filterType);
}

/**
 * Count changelog items per category.
 * @param {Array<{ type?: string }>} items
 * @returns {{ all: number, new: number, improve: number, fix: number, other: number }}
 */
export function computeChangelogCounts(items) {
  const counts = { all: 0, new: 0, improve: 0, fix: 0, other: 0 };
  if (!Array.isArray(items)) return counts;

  counts.all = items.length;
  for (const item of items) {
    const type = VALID_TYPES.has(item?.type) ? item.type : 'other';
    counts[type] += 1;
  }
  return counts;
}
