const FROM =
  'àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ';
const TO = 'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd';
const COMBINING = /[\u0300-\u036f]/;
const INVISIBLE = /[\u00AD\u200B-\u200D\uFEFF\u2060]/;
const SEPARATORS = /[-_./\\()[\]{},:;+]+/g;

function normalizeForSearch(input) {
  const lower = input.replaceAll('Đ', 'd').replaceAll('đ', 'd').toLowerCase();
  let out = '';
  for (const ch of lower) {
    if (COMBINING.test(ch) || INVISIBLE.test(ch)) continue;
    const idx = FROM.indexOf(ch);
    out += idx >= 0 ? TO[idx] : ch;
  }
  return out;
}

function normalizeSearchKey(input) {
  return normalizeForSearch(String(input ?? ''))
    .replace(SEPARATORS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeForSearch(input) {
  const key = normalizeSearchKey(input);
  return key ? key.split(' ').filter(Boolean) : [];
}

function searchTextMatches(haystack, needle) {
  const trimmed = String(needle ?? '').trim();
  if (!trimmed) return true;
  const tokens = tokenizeForSearch(trimmed);
  if (tokens.length === 0) {
    return normalizeForSearch(String(haystack ?? '')).includes(normalizeForSearch(trimmed));
  }
  const key = normalizeSearchKey(haystack);
  return tokens.every((tok) => key.includes(tok));
}

function entryMatchesSearch(path, tags, query) {
  if (searchTextMatches(path, query)) return true;
  return tags.some((t) => searchTextMatches(t, query));
}

module.exports = {
  normalizeForSearch,
  normalizeSearchKey,
  tokenizeForSearch,
  searchTextMatches,
  entryMatchesSearch,
};
