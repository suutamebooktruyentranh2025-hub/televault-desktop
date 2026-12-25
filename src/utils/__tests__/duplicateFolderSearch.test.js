import test from 'node:test';
import assert from 'node:assert/strict';
import { filterDuplicateGroups } from '../duplicateListView.js';
import core from '../../../packages/televault-core/src/duplicateListView.js';

const groups = [
  { originalPath: '/Truyện/2026/a.pdf' },
  { originalPath: '/Docs/b.pdf', members: [{ path: '/Copies/Truyện cũ/b.pdf' }] },
  { originalPath: '/Docs/truyện.pdf' },
  { originalPath: '/truyện.pdf', members: [{ path: 'truyện.pdf' }] },
];

for (const [name, filter] of [['renderer', filterDuplicateGroups], ['core', core.filterDuplicateGroups]]) {
  test(`${name} matches individual folder names at any depth across originals and copies`, () => {
    assert.deepEqual(filter(groups, '  TRUYỆN ', true), groups.slice(0, 2));
    assert.deepEqual(filter(groups, 'uyện/2026', true), []);
    assert.deepEqual(filter(groups, 'cũ', true), [groups[1]]);
    assert.deepEqual(filter(groups, 'pdf', true), []);
  });

  test(`${name} keeps full-path search by default and shows all groups for blank input`, () => {
    assert.deepEqual(filter(groups, 'truyện'), groups);
    assert.deepEqual(filter(groups, 'uyện/2026', false), [groups[0]]);
    assert.deepEqual(filter(groups, '  ', true), groups);
  });
}
