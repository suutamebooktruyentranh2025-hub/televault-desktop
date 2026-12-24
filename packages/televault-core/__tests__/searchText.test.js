const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeForSearch,
  normalizeSearchKey,
  tokenizeForSearch,
  searchTextMatches,
  entryMatchesSearch,
} = require('../src/searchText');

test('normalizeForSearch remains unchanged for Vietnamese diacritics and case', () => {
  assert.equal(normalizeForSearch('Đấu Phá Thương Khung'), 'dau pha thuong khung');
});

test('normalizeSearchKey replaces separators and collapses whitespace', () => {
  assert.equal(
    normalizeSearchKey('/Manga/Wind_Breaker - Vol.01.cbz'),
    'manga wind breaker vol 01 cbz',
  );
  assert.equal(
    normalizeSearchKey('  [Truyện]  Đấu-Phá (Full)  '),
    'truyen dau pha full',
  );
});

test('tokenizeForSearch splits normalized search key into non-empty tokens', () => {
  assert.deepEqual(tokenizeForSearch('  Win   breaker  '), ['win', 'breaker']);
  assert.deepEqual(tokenizeForSearch('wind_breaker-vol.1'), ['wind', 'breaker', 'vol', '1']);
  assert.deepEqual(tokenizeForSearch('   ---   '), []);
});

test('searchTextMatches supports multi-token and separator-normalized matching', () => {
  assert.equal(searchTextMatches('/Manga/Wind Breaker/Ch01.cbz', 'Win breaker'), true);
  assert.equal(searchTextMatches('/Manga/Wind_Breaker-Ch01.cbz', 'wind breaker'), true);
  assert.equal(searchTextMatches('/Truyện/Đấu Phá Thương Khung.cbz', 'dau pha khung'), true);
  assert.equal(searchTextMatches('/Manga/One Piece/Ch01.cbz', 'Win breaker'), false);
  assert.equal(searchTextMatches('/Manga/One Piece/Ch01.cbz', '   '), true);
  // Separator-only queries match literally instead of matching everything
  assert.equal(searchTextMatches('/Comics/Batman.jpg', '._'), false);
  assert.equal(searchTextMatches('/Comics/._Batman.jpg', '._'), true);
});

test('entryMatchesSearch matches either path or inherited tags', () => {
  assert.equal(entryMatchesSearch('/Books/000.cbz', ['Truyện tranh'], 'truyen'), true);
  assert.equal(entryMatchesSearch('/Books/000.cbz', ['Truyện tranh'], 'tranh truyen'), true);
  assert.equal(entryMatchesSearch('/Manga/Wind Breaker/001.cbz', [], 'win breaker'), true);
  assert.equal(entryMatchesSearch('/Manga/One Piece/001.cbz', ['Action'], 'win breaker'), false);
});
