import test from 'node:test';
import assert from 'node:assert/strict';
import { createFolderHistory, navigationDirection, createNavigationDispatcher } from '../folderNavigation.js';

test('back and forward traverse visits, retain view state and truncate the forward branch', () => {
  const h = createFolderHistory();
  const visit = (id, page = 1) => h.visit({ id, page, viewMode: 'grid' });
  visit('root');
  visit('root', 3);
  h.remember({ top: 520 });
  visit('books');
  visit('root');
  assert.equal(h.move('forward'), null);
  assert.equal(h.move('back').id, 'books');
  visit('books');
  assert.deepEqual(h.move('back'), { id: 'root', page: 3, viewMode: 'grid', top: 520 });
  assert.equal(h.move('back'), null);
  assert.equal(h.move('forward').id, 'books');
  visit('new');
  assert.equal(h.move('forward'), null);
  assert.equal(h.move('back').id, 'books');
});

test('history is bounded and independent across vaults', () => {
  const h = createFolderHistory(2);
  for (const id of ['a','b','c']) h.visit({ id });
  assert.equal(h.move('back').id, 'b');
  assert.equal(h.move('back'), null);
  assert.equal(createFolderHistory().move('forward'), null);
});

test('recognizes side buttons and navigation shortcuts only', () => {
  for (const [event, expected] of [
    [{button:3}, 'back'], [{button:4}, 'forward'], [{button:1}, null],
    [{button:0}, null], [{button:2}, null], [{key:'BrowserBack'}, 'back'],
    [{key:'BrowserForward'}, 'forward'], [{altKey:true,key:'ArrowLeft'}, 'back'],
    [{altKey:true,key:'ArrowRight'}, 'forward'], [{metaKey:true,key:'['}, 'back'],
    [{metaKey:true,code:'BracketRight'}, 'forward'], [{key:'ArrowLeft'}, null],
    [{altKey:true,shiftKey:true,key:'ArrowLeft'}, null], [{key:'BrowserBack',repeat:true}, null],
  ]) assert.equal(navigationDirection(event), expected);
});

test('duplicate native and DOM signals move once, rapid separate clicks still work', () => {
  const seen = [];
  const dispatch = createNavigationDispatcher(dir => seen.push(dir));
  dispatch('back','mouse', 0);
  dispatch('back','native', 20);
  dispatch('back','mouse', 45);
  dispatch('back','native', 49);
  dispatch('forward','key', 52);
  dispatch('forward','native', 400);
  assert.deepEqual(seen, ['back','back','forward','forward']);
});

test('changing pages or view mode in place discards the previous scroll position', () => {
  for (const change of [{page: 2}, {viewMode: 'grid'}, {field: 'size'}]) {
    const h = createFolderHistory();
    const start = {id:'a', page:1, viewMode:'list', field:'name'};
    h.visit(start);
    h.remember({top:700, fileCount:200});
    h.visit({...start, ...change});
    h.visit({id:'b'});
    const saved = h.move('back');
    assert.equal(saved.top ?? 0, 0);
    assert.equal(saved.fileCount, undefined);
  }
});

test('Drive navigation clamps obsolete pages after filtering or deleting items', async () => {
  const { clampFolderPage } = await import('../folderNavigation.js');
  assert.equal(clampFolderPage(3, 42, 50), 1);
  assert.equal(clampFolderPage(3, 0, 50), 1);
  assert.equal(clampFolderPage(3, 101, 50), 3);
});

test('a visit to Duplicates stays between two visits to the same folder', () => {
  const h = createFolderHistory();
  h.visit({ id: '/books/' });
  h.visit({ id: 'duplicates' });
  h.remember({ duplicateState: { expanded: ['a'], selected: [20], top: 760 } });
  h.visit({ id: '/books/' });
  assert.equal(h.move('back').id, 'duplicates');
  assert.deepEqual(h.current().duplicateState, { expanded: ['a'], selected: [20], top: 760 });
  assert.equal(h.move('back').id, '/books/');
  assert.equal(h.move('forward').id, 'duplicates');
  assert.equal(h.move('forward').id, '/books/');
});

test('macOS navigation actions accept command arrows and standalone auxiliary events', () => {
  assert.equal(navigationDirection({ key:'ArrowLeft', metaKey:true }), 'back');
  assert.equal(navigationDirection({ key:'ArrowRight', metaKey:true }), 'forward');
  assert.equal(navigationDirection({ type:'auxclick', button:4 }), 'forward');
});

test('mouse down, release and auxiliary click navigate once, with fallback for isolated events', async () => {
  const { createSideButtonHandler } = await import('../folderNavigation.js');
  const seen = [];
  const handle = createSideButtonHandler(dir => seen.push(dir));
  handle('mousedown', 'back', 0);
  handle('mouseup', 'back', 350);
  handle('auxclick', 'back', 351);
  handle('mousedown', 'back', 370);
  handle('mouseup', 'back', 380);
  handle('auxclick', 'forward', 460);
  handle('mouseup', 'back', 680);
  assert.deepEqual(seen, ['back','back','forward','back']);
});

test('Chromium Back and Forward each dispatch once and return to the middle entry', async () => {
  const { installBrowserNavigation } = await import('../folderNavigation.js');
  const win = new EventTarget();
  win.televault = { window: { onNavigate() {} } };
  let index = 0;
  const stack = [null];
  win.history = {
    get state() { return stack[index]; },
    replaceState(value) { stack[index] = value; },
    pushState(value) { stack[++index] = value; },
    back() { this.go(-1); },
    go(step) {
      index += step;
      win.dispatchEvent(Object.assign(new Event('popstate'), { state: this.state }));
    },
  };
  const moves = [];
  win.addEventListener('tv-browser-navigation', event => moves.push(event.detail));
  const dispose = installBrowserNavigation(win);
  win.history.back();
  win.history.go(1);
  assert.equal(index, 1);
  assert.equal(stack.length, 3);
  assert.deepEqual(moves, ['back', 'forward']);
  dispose();
});

test('Back opens the source duplicate group and keeps only existing expanded groups', async () => {
  const { restoredDuplicateGroups } = await import('../folderNavigation.js');
  const groups = [{ id: 'earlier' }, { id: 'source' }, { id: 'other' }];
  const saved = { expanded: ['earlier', 'removed'], anchor: 'source' };
  assert.deepEqual(restoredDuplicateGroups(groups, saved), ['earlier', 'source']);
  assert.deepEqual(restoredDuplicateGroups(groups, { ...saved, expanded: ['source'] }), ['source']);
  assert.deepEqual(restoredDuplicateGroups(groups.slice(0, 1), saved), ['earlier']);
});

test('My Vault search survives opening the current folder, Back and Forward', async () => {
  const { vaultSearchEntry } = await import('../folderNavigation.js');
  const h = createFolderHistory();
  const folder = { id: 'books', folder: '/Books/' };
  const search = { query: 'Books', foldersOnly: true, scope: 'vault:1', cursors: [null, '/A/Books/'] };
  h.visit(folder);
  h.visit(vaultSearchEntry(search, 'grid', folder.folder));
  h.remember({ top: 640 });
  h.visit(folder);
  const saved = h.move('back');
  assert.deepEqual(saved.search, search);
  assert.equal(saved.viewMode, 'grid');
  h.visit(vaultSearchEntry(saved.search, saved.viewMode, folder.folder));
  assert.equal(h.current().top, 640);
  assert.equal(h.move('forward').folder, '/Books/');
  h.move('back');
  h.visit(vaultSearchEntry({ ...search, foldersOnly: false, cursors: [null] }, 'grid', folder.folder));
  assert.equal(h.current().top, undefined);
  assert.equal(h.move('back').id, 'books');
});

test('a folder keeps the query and mode without activating the results page', async () => {
  const { folderSearchDraft } = await import('../folderNavigation.js');
  const h = createFolderHistory();
  const search = { scope: 'vault:1', query: 'Truyện', foldersOnly: false, cursors: [null, 'next'] };
  h.visit({ id: 'vault-search', search });
  h.visit({ id: 'books', searchDraft: folderSearchDraft(search) });
  assert.deepEqual(h.move('back').search, search);
  const folder = h.move('forward');
  assert.equal(folder.search, undefined);
  assert.deepEqual(folder.searchDraft, { scope: 'vault:1', query: 'Truyện', foldersOnly: false });
  assert.equal(folderSearchDraft(null), null);
});
