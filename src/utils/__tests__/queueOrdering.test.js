import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareQueueNames, sortQueueItems, reorderQueueIds } from '../queueOrdering.js';

describe('queueOrdering helpers', () => {
  it('compareQueueNames sorts naturally and case-insensitively', () => {
    const names = ['file10.zip', 'File2.zip', 'file1.zip', 'alpha.zip'];
    names.sort(compareQueueNames);
    assert.deepEqual(names, ['alpha.zip', 'file1.zip', 'File2.zip', 'file10.zip']);
  });

  it('sortQueueItems sorts by name or size while keeping active items pinned first', () => {
    const items = [
      { id: 'r1', name: 'z-running.bin', size: 999, active: true },
      { id: 'a', name: 'file10.bin', size: 200, active: false },
      { id: 'b', name: 'file2.bin', size: 100, active: false },
      { id: 'c', name: 'file1.bin', size: 100, active: false },
      { id: 'r2', name: 'a-running.bin', size: 1, active: true },
    ];
    const opts = {
      getName: (x) => x.name,
      getSize: (x) => x.size,
      isActive: (x) => x.active,
    };

    assert.deepEqual(
      sortQueueItems(items, { field: 'name', direction: 'asc' }, opts).map((x) => x.id),
      ['r1', 'r2', 'c', 'b', 'a'],
    );
    assert.deepEqual(
      sortQueueItems(items, { field: 'name', direction: 'desc' }, opts).map((x) => x.id),
      ['r1', 'r2', 'a', 'b', 'c'],
    );
    assert.deepEqual(
      sortQueueItems(items, { field: 'size', direction: 'asc' }, opts).map((x) => x.id),
      ['r1', 'r2', 'c', 'b', 'a'],
    );
    assert.deepEqual(
      sortQueueItems(items, { field: 'size', direction: 'desc' }, opts).map((x) => x.id),
      ['r1', 'r2', 'a', 'c', 'b'],
    );
  });

  it('reorderQueueIds moves dragged item before or after target cleanly', () => {
    assert.deepEqual(reorderQueueIds(['a', 'b', 'c', 'd'], 'd', 'b', 'before'), ['a', 'd', 'b', 'c']);
    assert.deepEqual(reorderQueueIds(['a', 'b', 'c', 'd'], 'a', 'c', 'after'), ['b', 'c', 'a', 'd']);
    assert.deepEqual(reorderQueueIds(['a', 'b', 'c', 'd'], 'a', 'c', 'before'), ['b', 'a', 'c', 'd']);
    assert.deepEqual(reorderQueueIds(['a', 'b', 'c'], 'b', 'b', 'before'), ['a', 'b', 'c']);
    assert.deepEqual(reorderQueueIds(['a', 'b', 'c'], 'x', 'b', 'before'), ['a', 'b', 'c']);
    assert.deepEqual(reorderQueueIds(['a', 'b', 'c'], 'a', 'missing', 'after'), ['a', 'b', 'c']);
  });
});
