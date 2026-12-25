import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldPaginateListing } from '../listingPagination.js';

test('shouldPaginateListing paginates list view for all scopes', () => {
  assert.equal(shouldPaginateListing('list', 'folders'), true);
  assert.equal(shouldPaginateListing('list', 'stories'), true);
  assert.equal(shouldPaginateListing('list', 'files'), true);
});

test('shouldPaginateListing paginates grid view for flat files and stories scopes only', () => {
  assert.equal(shouldPaginateListing('grid', 'files'), true);
  assert.equal(shouldPaginateListing('grid', 'stories'), true);
  assert.equal(shouldPaginateListing('grid', 'folders'), false);
});
