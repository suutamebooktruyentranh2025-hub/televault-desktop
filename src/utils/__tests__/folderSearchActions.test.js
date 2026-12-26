import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchFolderMenuItems } from '../folderSearchActions.js';

const t = (key) => `t:${key}`;

test('buildSearchFolderMenuItems returns all 6 actions in order with correct callbacks', () => {
  const calls = [];
  const items = buildSearchFolderMenuItems({
    name: 'Kachou Shima Kousaku',
    path: '/GDrive/Manga/Kachou Shima Kousaku/',
    t,
    onOpenFolder: (p) => calls.push(['open', p]),
    onDownloadFolder: (n, p) => calls.push(['download', n, p]),
    onRenameFolder: (n, p) => calls.push(['rename', n, p]),
    onMoveFolder: (n, p) => calls.push(['move', n, p]),
    onFolderTags: (n, p) => calls.push(['tags', n, p]),
    onTrashFolder: (n, p) => calls.push(['trash', n, p]),
  });

  assert.deepEqual(
    items.map((item) => item.id),
    ['open', 'download', 'rename', 'move', 'tags', 'trash'],
  );
  assert.deepEqual(
    items.map((item) => item.label),
    ['t:open', 't:download', 't:rename', 't:move', 't:addTags', 't:trash'],
  );
  assert.equal(items.find((item) => item.id === 'trash').danger, true);
  assert.equal(Boolean(items.find((item) => item.id === 'rename').danger), false);

  for (const item of items) item.action();
  assert.deepEqual(calls, [
    ['open', '/GDrive/Manga/Kachou Shima Kousaku/'],
    ['download', 'Kachou Shima Kousaku', '/GDrive/Manga/Kachou Shima Kousaku/'],
    ['rename', 'Kachou Shima Kousaku', '/GDrive/Manga/Kachou Shima Kousaku/'],
    ['move', 'Kachou Shima Kousaku', '/GDrive/Manga/Kachou Shima Kousaku/'],
    ['tags', 'Kachou Shima Kousaku', '/GDrive/Manga/Kachou Shima Kousaku/'],
    ['trash', 'Kachou Shima Kousaku', '/GDrive/Manga/Kachou Shima Kousaku/'],
  ]);
});

test('buildSearchFolderMenuItems omits actions whose handler is missing', () => {
  const items = buildSearchFolderMenuItems({
    name: 'Manga',
    path: '/GDrive/Manga/',
    t,
    onOpenFolder: () => {},
    onTrashFolder: () => {},
  });

  assert.deepEqual(
    items.map((item) => item.id),
    ['open', 'trash'],
  );
});
