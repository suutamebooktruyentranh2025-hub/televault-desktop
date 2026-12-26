import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrashConfirmMessage, buildRestoreConfirmMessage, buildDeleteForeverConfirmMessage } from '../trashConfirm.js';

const t = (key, params = {}) => `${key}:${JSON.stringify(params)}`;

test('buildTrashConfirmMessage handles single file', () => {
  assert.equal(
    buildTrashConfirmMessage({ ids: [101], folders: [], itemName: 'book.cbz', t }),
    'trashConfirmFile:{"name":"book.cbz"}',
  );
  assert.equal(
    buildTrashConfirmMessage({ ids: [101], folders: [], itemName: '', t }),
    'trashConfirmMultiple:{"n":1}',
  );
});

test('buildTrashConfirmMessage handles single folder with explicit or extracted name', () => {
  assert.equal(
    buildTrashConfirmMessage({ ids: [], folders: ['/GDrive/Manga/'], itemName: 'Manga', t }),
    'trashConfirmFolder:{"name":"Manga"}',
  );
  assert.equal(
    buildTrashConfirmMessage({ ids: [], folders: ['/GDrive/One Piece/'], itemName: '', t }),
    'trashConfirmFolder:{"name":"One Piece"}',
  );
});

test('buildTrashConfirmMessage handles multiple items', () => {
  assert.equal(
    buildTrashConfirmMessage({ ids: [1, 2], folders: ['/A/'], t }),
    'trashConfirmMultiple:{"n":3}',
  );
});

test('buildRestoreConfirmMessage handles single file', () => {
  assert.equal(
    buildRestoreConfirmMessage({ ids: [101], folders: [], itemName: 'book.cbz', t }),
    'restoreConfirmFile:{"name":"book.cbz"}',
  );
  assert.equal(
    buildRestoreConfirmMessage({ ids: [101], folders: [], itemName: '', t }),
    'restoreConfirmMultiple:{"n":1}',
  );
});

test('buildRestoreConfirmMessage handles single folder with explicit or extracted name', () => {
  assert.equal(
    buildRestoreConfirmMessage({ ids: [], folders: ['/Rác/Manga/'], itemName: 'Manga', t }),
    'restoreConfirmFolder:{"name":"Manga"}',
  );
  assert.equal(
    buildRestoreConfirmMessage({ ids: [], folders: ['/Rác/One Piece/'], itemName: '', t }),
    'restoreConfirmFolder:{"name":"One Piece"}',
  );
});

test('buildRestoreConfirmMessage handles multiple items', () => {
  assert.equal(
    buildRestoreConfirmMessage({ ids: [1, 2], folders: ['/Rác/A/'], t }),
    'restoreConfirmMultiple:{"n":3}',
  );
});

test('buildDeleteForeverConfirmMessage handles single file', () => {
  assert.equal(
    buildDeleteForeverConfirmMessage({ ids: [101], folders: [], itemName: 'book.cbz', t }),
    'deleteForeverConfirmFile:{"name":"book.cbz"}',
  );
  assert.equal(
    buildDeleteForeverConfirmMessage({ ids: [101], folders: [], itemName: '', t }),
    'deleteForeverConfirmMultiple:{"n":1}',
  );
});

test('buildDeleteForeverConfirmMessage handles single folder with explicit or extracted name', () => {
  assert.equal(
    buildDeleteForeverConfirmMessage({ ids: [], folders: ['/Rác/Manga/'], itemName: 'Manga', t }),
    'deleteForeverConfirmFolder:{"name":"Manga"}',
  );
  assert.equal(
    buildDeleteForeverConfirmMessage({ ids: [], folders: ['/Rác/One Piece/'], itemName: '', t }),
    'deleteForeverConfirmFolder:{"name":"One Piece"}',
  );
});

test('buildDeleteForeverConfirmMessage handles multiple items', () => {
  assert.equal(
    buildDeleteForeverConfirmMessage({ ids: [1, 2], folders: ['/Rác/A/'], t }),
    'deleteForeverConfirmMultiple:{"n":3}',
  );
});
