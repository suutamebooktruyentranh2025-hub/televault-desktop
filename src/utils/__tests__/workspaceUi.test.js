import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSubTabButtonClass,
  getActionButtonClass,
  splitFileDisplayPath,
} from '../workspaceUi.js';

test('getSubTabButtonClass enforces h-9 rounded-xl and Soft Primary active hierarchy', () => {
  const active = getSubTabButtonClass(true);
  const inactive = getSubTabButtonClass(false);

  assert.match(active, /\bh-9\b/);
  assert.match(active, /\brounded-xl\b/);
  assert.match(active, /--gd-primary-light/);
  assert.match(active, /\bfont-semibold\b/);

  assert.match(inactive, /\bh-9\b/);
  assert.match(inactive, /\brounded-xl\b/);
  assert.match(inactive, /\bborder-transparent\b/);
  assert.doesNotMatch(active, /\btransition-all\b/);
  assert.doesNotMatch(inactive, /\btransition-all\b/);
});

test('getActionButtonClass maps 3-tier variants, semantic danger, and sizes without transition-all', () => {
  const primary = getActionButtonClass('primary');
  const soft = getActionButtonClass('soft-primary', 'sm');
  const danger = getActionButtonClass('danger', 'sm');
  const icon = getActionButtonClass('icon');

  assert.match(primary, /\bh-9\b/);
  assert.match(primary, /\brounded-xl\b/);
  assert.match(primary, /bg-\[var\(--gd-primary\)\]/);

  assert.match(soft, /\bh-8\b/);
  assert.match(soft, /--gd-primary-light/);

  assert.match(danger, /\bh-8\b/);
  assert.match(danger, /--gd-danger/);

  assert.match(icon, /\bh-9\b/);
  assert.match(icon, /\bw-9\b/);
  assert.match(icon, /\brounded-xl\b/);

  for (const cls of [primary, soft, danger, icon]) {
    assert.doesNotMatch(cls, /\btransition-all\b/);
    assert.match(cls, /\btransition-colors\b/);
  }
});

test('splitFileDisplayPath separates fileName and parentPath cleanly', () => {
  assert.deepEqual(
    splitFileDisplayPath('/GDrive/Danh sách truyện 2026/Kachou Shima Kousaku/Vol01.cbz'),
    {
      fileName: 'Vol01.cbz',
      parentPath: '/GDrive/Danh sách truyện 2026/Kachou Shima Kousaku/',
    },
  );
  assert.deepEqual(splitFileDisplayPath('/photo.jpg'), {
    fileName: 'photo.jpg',
    parentPath: '/',
  });
  assert.deepEqual(splitFileDisplayPath('plain.txt'), {
    fileName: 'plain.txt',
    parentPath: '/',
  });
  assert.deepEqual(splitFileDisplayPath(''), {
    fileName: '',
    parentPath: '/',
  });
});
