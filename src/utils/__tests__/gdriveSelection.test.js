import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reconcileSelection,
  getSelectionSummary,
  toggleSelectAll,
  chunkIds,
} from '../gdriveSelection.js';

const getKey = (item) => item.driveFileId;

test('reconcileSelection prunes stale IDs and preserves reference when unchanged', () => {
  const items = [{ driveFileId: 'a' }, { driveFileId: 'b' }];
  const unchanged = new Set(['a']);
  assert.equal(reconcileSelection(unchanged, items, getKey), unchanged);

  const stale = new Set(['a', 'missing']);
  const pruned = reconcileSelection(stale, items, getKey);
  assert.notEqual(pruned, stale);
  assert.deepEqual([...pruned], ['a']);

  const emptyItems = reconcileSelection(new Set(['a']), [], getKey);
  assert.equal(emptyItems.size, 0);

  const emptySel = new Set();
  assert.equal(reconcileSelection(emptySel, [], getKey), emptySel);
});

test('getSelectionSummary ignores stale IDs and deduplicates item keys', () => {
  const items = [
    { driveFileId: 'a' },
    { driveFileId: 'b' },
    { driveFileId: 'a' },
  ];

  const none = getSelectionSummary(new Set(['stale']), items, getKey);
  assert.deepEqual(none, {
    selectedIds: [],
    selectedCount: 0,
    totalCount: 2,
    allSelected: false,
    someSelected: false,
  });

  const partial = getSelectionSummary(new Set(['a', 'stale']), items, getKey);
  assert.deepEqual(partial, {
    selectedIds: ['a'],
    selectedCount: 1,
    totalCount: 2,
    allSelected: false,
    someSelected: true,
  });

  const all = getSelectionSummary(new Set(['a', 'b', 'stale']), items, getKey);
  assert.deepEqual(all, {
    selectedIds: ['a', 'b'],
    selectedCount: 2,
    totalCount: 2,
    allSelected: true,
    someSelected: false,
  });

  const empty = getSelectionSummary(new Set(['a']), [], getKey);
  assert.deepEqual(empty, {
    selectedIds: [],
    selectedCount: 0,
    totalCount: 0,
    allSelected: false,
    someSelected: false,
  });
});

test('toggleSelectAll selects all valid keys or clears when all selected', () => {
  const items = [{ driveFileId: 'a' }, { driveFileId: 'b' }, { driveFileId: '' }];
  const selectedAll = toggleSelectAll(new Set(['a']), items, getKey);
  assert.deepEqual([...selectedAll], ['a', 'b']);

  const cleared = toggleSelectAll(selectedAll, items, getKey);
  assert.equal(cleared.size, 0);

  const selectedFromEmpty = toggleSelectAll(new Set(), items, getKey);
  assert.deepEqual([...selectedFromEmpty], ['a', 'b']);

  const emptyItems = toggleSelectAll(new Set(['a']), [], getKey);
  assert.equal(emptyItems.size, 0);
});

test('chunkIds deduplicates, filters falsy values, and splits into chunks', () => {
  assert.deepEqual(chunkIds(null), []);
  assert.deepEqual(chunkIds([]), []);
  assert.deepEqual(chunkIds(['a', '', null, undefined, 'b', 'a'], 2), [['a', 'b']]);

  const ids = Array.from({ length: 5 }, (_, i) => `id-${i}`);
  assert.deepEqual(chunkIds(ids, 2), [
    ['id-0', 'id-1'],
    ['id-2', 'id-3'],
    ['id-4'],
  ]);
});
