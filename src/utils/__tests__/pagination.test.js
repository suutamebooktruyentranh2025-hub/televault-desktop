import test from 'node:test';
import assert from 'node:assert/strict';
import { paginateItems } from '../pagination.js';

test('paginateItems slices items and calculates startRow, endRow, and totalPages', () => {
  const items = Array.from({ length: 105 }, (_, i) => i + 1);
  const res = paginateItems(items, 2, 50);

  assert.equal(res.page, 2);
  assert.equal(res.pageSize, 50);
  assert.equal(res.totalItems, 105);
  assert.equal(res.totalPages, 3);
  assert.equal(res.startRow, 51);
  assert.equal(res.endRow, 100);
  assert.equal(res.pageItems.length, 50);
  assert.equal(res.pageItems[0], 51);
  assert.equal(res.pageItems[49], 100);
});

test('paginateItems clamps page when live queue shrinks below current page', () => {
  const items = Array.from({ length: 40 }, (_, i) => i + 1);
  const res = paginateItems(items, 5, 25);

  assert.equal(res.totalPages, 2);
  assert.equal(res.page, 2);
  assert.equal(res.startRow, 26);
  assert.equal(res.endRow, 40);
  assert.equal(res.pageItems.length, 15);
});

test('paginateItems handles empty arrays and invalid page/pageSize gracefully', () => {
  const empty = paginateItems([], 3, 50);
  assert.deepEqual(empty, {
    pageItems: [],
    page: 1,
    pageSize: 50,
    totalItems: 0,
    totalPages: 1,
    startRow: 0,
    endRow: 0,
  });

  const invalidSize = paginateItems([1, 2, 3], 0, 0);
  assert.equal(invalidSize.page, 1);
  assert.equal(invalidSize.pageSize, 50);
  assert.equal(invalidSize.totalItems, 3);
});
