import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SEARCH_HISTORY,
  SEARCH_HISTORY_STORAGE_KEY,
  addSearchHistory,
  removeSearchHistoryItem,
  filterSearchHistory,
  loadSearchHistory,
  saveSearchHistory,
} from '../searchHistory.js';

test('addSearchHistory trims, ignores blank, deduplicates case-insensitively, and caps length', () => {
  assert.deepEqual(addSearchHistory(['one'], '   '), ['one']);
  assert.deepEqual(addSearchHistory(['Alpha', 'Beta'], '  alpha  '), ['alpha', 'Beta']);
  let list = [];
  for (let i = 1; i <= MAX_SEARCH_HISTORY + 3; i += 1) {
    list = addSearchHistory(list, `item-${i}`);
  }
  assert.equal(list.length, MAX_SEARCH_HISTORY);
  assert.equal(list[0], `item-${MAX_SEARCH_HISTORY + 3}`);
});

test('removeSearchHistoryItem removes case-insensitively without mutating input', () => {
  const input = ['Naruto', 'Bleach', 'One Piece'];
  const result = removeSearchHistoryItem(input, 'bleach');
  assert.deepEqual(result, ['Naruto', 'One Piece']);
  assert.deepEqual(input, ['Naruto', 'Bleach', 'One Piece']);
});

test('filterSearchHistory returns full list for empty query and substring matches otherwise', () => {
  const list = ['Tuyệt đại song kiêu', 'Nobunaga', 'Full House'];
  assert.deepEqual(filterSearchHistory(list, ''), list);
  assert.deepEqual(filterSearchHistory(list, '   '), list);
  assert.deepEqual(filterSearchHistory(list, 'house'), ['Full House']);
  assert.deepEqual(filterSearchHistory(list, 'NOB'), ['Nobunaga']);
});

test('loadSearchHistory and saveSearchHistory handle corrupt JSON and missing storage safely', () => {
  assert.deepEqual(loadSearchHistory(null), []);
  assert.doesNotThrow(() => saveSearchHistory(null, ['a']));

  const map = new Map([[SEARCH_HISTORY_STORAGE_KEY, '{bad-json']]);
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };
  assert.deepEqual(loadSearchHistory(storage), []);
  saveSearchHistory(storage, ['  foo  ', '', 'FOO', 'bar']);
  assert.deepEqual(loadSearchHistory(storage), ['foo', 'bar']);
});
