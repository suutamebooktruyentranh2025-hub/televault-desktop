const test = require('node:test');
const assert = require('node:assert/strict');
const { VaultService } = require('../vaultService');
const { registerBrowseHandlers } = require('../../ipc/vault/browseHandlers');

function setup(paths, failId) {
  const rows = paths.map((path, i) => ({
    messageId: i + 1, path, size: 1, sha256: 'hash', mtime: new Date(), tags: [],
  }));
  const db = {
    getAll: () => rows.slice(), folderTagsIndex: () => ({}), renameFolderTagsPath() {},
    upsert: (e) => { rows[e.messageId - 1] = e; },
    delete: (id) => { rows[id - 1] = null; },
    journalAdd: () => 1, journalRemove() {},
  };
  const calls = [];
  const client = { async invoke(req) {
    calls.push(req._);
    if (req.message_id === failId && failId) throw Object.assign(Error('Message not found'), { code: 404 });
    return {};
  } };
  const vault = new VaultService({ client, db, channel: {}, queue: {}, chatId: 1, editPacingMs: 0 });
  const handlers = {};
  registerBrowseHandlers({ handle(key, fn) { handlers[key] = fn; } }, { isReady: () => true, getDb: () => db });
  const list = (folder) => handlers['vault:getListing'](null, { folder });
  return { vault, rows, calls, list };
}

test('trash and restore nested folders including empty directories through real listings', async () => {
  const { vault, list, calls } = setup(['/Rác/', '/Books/A.cbz', '/Books/Empty/', '/root.txt']);
  await vault.trashEntries([4]);
  await vault.trashFolder('/Books/');
  assert.deepEqual(list('/Rác/').folders.map(f => f.name), ['Books']);
  assert.deepEqual(list('/Rác/').files.map(f => f.name), ['root.txt']);
  assert.equal(list('/Rác/Books/').files[0].originalPath, '/Books/A.cbz');
  assert.equal(list('/Rác/Books/').folders[0].name, 'Empty');
  await vault.restoreFolder('/Rác/Books/');
  assert.equal(list('/Books/').files[0].name, 'A.cbz');
  assert.ok(!calls.includes('deleteMessages'));
});

test('failed folder trash keeps the failed item indexed and reports the partial move', async () => {
  const { vault, rows, calls } = setup(['/Rác/', '/Books/A', '/Books/B'], 3);
  await assert.rejects(vault.trashFolder('/Books/'), /move_telegram_message_missing/);
  assert.equal(rows[1].path, '/Rác/Books/A');
  assert.equal(rows[2].path, '/Books/B');
  assert.ok(!calls.includes('deleteMessages'));
});

test('missing sources and repeated trash requests cannot silently delete data', async () => {
  const { vault, calls } = setup(['/Rác/', '/Rác/Old/file']);
  await assert.rejects(vault.trashEntries([123]));
  await assert.rejects(vault.trashFolder('/Missing/'));
  await assert.rejects(vault.trashFolder('/Rác/Old/'));
  assert.ok(!calls.includes('deleteMessages'));
});

test('NFC selection moves NFD paths without overwriting existing trash', async () => {
  const { vault, rows } = setup(['/Rác/', '/Rác/Sách/a', '/Sách/a'.normalize('NFD')]);
  await vault.trashFolder('/Sách/');
  assert.equal(rows[1].path, '/Rác/Sách/a');
  assert.equal(rows[2].path, '/Rác/Sách (1)/a');
});

test('restoring a virtual parent merges with existing siblings without overwriting files', async () => {
  const { rows, vault } = setup(['/Rác/', '/Books/B', '/Rác/Books/A']);
  await vault.restoreFolder('/Rác/Books/');
  assert.equal(rows[1].path, '/Books/B');
  assert.equal(rows[2].path, '/Books/A');
});
