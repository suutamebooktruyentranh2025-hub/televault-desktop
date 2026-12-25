import test from 'node:test';
import assert from 'node:assert/strict';
import { searchFolderPage } from '../vaultFolderSearch.js';

test('only matching folder names appear, including identical names at different locations', () => {
  const paths = ['/', '/A/Truyện_tranh/', '/A/Truyện_tranh/Tập 1/', '/B/Truyện_tranh/', '/Truyện/tranh/'];
  const result = searchFolderPage(paths, 'TRUYEN tranh');
  assert.deepEqual(result.folders, [
    { name: 'Truyện_tranh', path: paths[1] },
    { name: 'Truyện_tranh', path: paths[3] },
  ]);
  assert.equal(result.nextCursor, null);
  assert.deepEqual(searchFolderPage(paths, '  ').folders, []);
  assert.deepEqual(searchFolderPage(paths, '/').folders, []);
});

test('folder pagination counts matching folders and starts after the previous path', () => {
  const paths = Array.from({ length: 101 }, (_, i) => '/'+String(i).padStart(3, '0')+'/Đẹp/');
  const first = searchFolderPage(['/A/', ...paths], 'dep');
  assert.equal(first.folders.length, 100);
  assert.equal(first.nextCursor, paths[99]);
  const last = searchFolderPage(paths, 'dep', first.nextCursor);
  assert.deepEqual(last.folders, [{ name: 'Đẹp', path: paths[100] }]);
  assert.equal(last.nextCursor, null);
});

test('a pending or failed folder index is distinct from an empty vault', () => {
  assert.equal(searchFolderPage(undefined, 'books'), null);
  assert.equal(searchFolderPage(null, 'books').ok, false);
  assert.deepEqual(searchFolderPage([], 'books'), { ok: true, folders: [], nextCursor: null });
});

test('allowedFolders restricts folder search to matching or nested folders normalized as NFC', () => {
  const paths = ['/', '/Manga/One Piece/', '/Manga/One Piece/Chap 1/', '/Books/One Piece/', '/Other/Naruto/'];
  const allowed = ['/Manga/One Piece'.normalize('NFD')];
  assert.deepEqual(searchFolderPage(paths, 'one', '', allowed).folders, [
    { name: 'One Piece', path: '/Manga/One Piece/' },
  ]);
  assert.deepEqual(searchFolderPage(paths, 'chap', '', ['/Manga/One Piece/']).folders, [
    { name: 'Chap 1', path: '/Manga/One Piece/Chap 1/' },
  ]);
  assert.deepEqual(searchFolderPage(paths, 'one', '', []).folders.length, 2);
});
