const test = require('node:test');
const assert = require('node:assert/strict');
const { openIndexDb } = require('../../db/indexDb');
const { relocate, archiveEntry, versions, restore, remove, stage, publish, pinned } = require('../versionArchive');

function fixture(t) {
  const db = openIndexDb(':memory:');
  t.after(() => db.close());
  const add = (messageId, sha256, path = '/資料/a.pdf') => {
    db.upsert({ messageId, sha256, path, mtime: new Date(), size: 10, tags: [] });
    return db.getByMessageId(messageId);
  };
  const vault = { db, chatId: 1, async verifyVersion() {}, async renameFile(id, path, expected) {
    const e = db.getByMessageId(id);
    assert.equal(expected.vaultPath, e.path);
    assert.equal(expected.sha256, e.sha256);
    assert.equal(db.getEntriesByPath(path).length, 0);
    db.upsert({ ...e, path });
    return true;
  } };
  return { db, vault, add };
}

test('archive is excluded from normal queries, rollback retains displaced content', async t => {
  const { db, vault, add } = fixture(t);
  const old = add(1, 'v1');
  const staged = stage(old.path, 'local');
  add(2, 'v2', staged);
  assert.deepEqual(db.getAll().map(e => e.sha256), ['v1']);
  await publish(vault, old, staged, 'v2');
  const [row] = versions(vault);
  assert.equal(row.original, old.path);
  assert.equal(row.reason, 'changed');
  assert.equal(db.listVisibleFileCount(), 1);
  assert.equal(db.findBySha('v1'), null);
  await restore(vault, row);
  assert.equal(db.getAll()[0].sha256, 'v1');
  assert.equal(versions(vault)[0].sha256, 'v2');
  assert.ok(pinned(vault, db.getAll()[0]));
  await assert.rejects(remove(vault, row));
});

test('failure to publish compensates the move and keeps a recoverable staged copy', async t => {
  const { db, vault, add } = fixture(t);
  const old = add(1, 'v1');
  const staged = stage(old.path, 'gdrive');
  add(2, 'v2', staged);
  const move = vault.renameFile;
  vault.renameFile = (id, ...args) => {
    if (id === 2) throw new Error('failed');
    return move(id, ...args);
  };
  await assert.rejects(publish(vault, old, staged, 'v2'));
  assert.equal(db.getAll()[0].sha256, 'v1');
  assert.equal(versions(vault)[0].reason, 'pending');
});

test('a changed target or stale archive selection never overwrites newer data', async t => {
  const { vault, add } = fixture(t);
  await archiveEntry(vault, add(1, 'v1'), 'local', 'deleted');
  const [row] = versions(vault);
  add(2, 'v2');
  await assert.rejects(restore(vault, row));
  assert.equal(vault.db.getAll()[0].sha256, 'v2');
  await assert.rejects(remove(vault, { ...row, messageId: 2 }));
});

const fs = require('node:fs');
const path = require('node:path');
const { SyncService } = require('../../sync/syncService');
function localFixture(t) {
  const { db, vault, add } = fixture(t);
  const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tv-history-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  db.setSyncConfig({ syncFolder: folder, syncEnabled: true, syncVaultFolder: '/Sync/' });
  const svc = new SyncService({ db, vault });
  let id = 0;
  vault.enqueueUpload = async (src, dest) => {
    add(++id, svc._sha256Of(src), dest);
    return { done: Promise.resolve() };
  };
  const file = path.join(folder, 'a.pdf');
  fs.writeFileSync(file, 'first');
  return { svc, file, vault, db };
}

test('local backup versions edits, retains rollback on two-way sync and archives deletions', async t => {
  const { svc, file, vault, db } = localFixture(t);
  await svc._runSync();
  fs.writeFileSync(file, 'second');
  await svc._runSync();
  assert.equal(versions(vault).length, 1);
  await restore(vault, versions(vault)[0]);
  db.setSyncConfig({ syncMode: 'two-way' });
  let downloads = 0;
  vault.enqueueDownload = () => { downloads++; throw new Error('unexpected download'); };
  await svc._runSync();
  assert.equal(downloads, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), 'second');
  fs.writeFileSync(file, 'third');
  await svc._runSync();
  assert.equal(db.getAll()[0].sha256, svc._sha256Of(file));
  fs.unlinkSync(file);
  await svc._runSync();
  assert.equal(db.getAll().length, 0);
  assert.ok(versions(vault).some(v => v.reason === 'deleted'));
});

test('local rename reuses the message, a different source root never archives missing files', async t => {
  const { svc, file, vault, db } = localFixture(t);
  await svc._runSync();
  fs.renameSync(file, file + '.new');
  await svc._runSync();
  assert.deepEqual(db.getAll().map(e => [e.messageId, e.path]), [[1, '/Sync/a.pdf.new']]);
  fs.mkdirSync(file);
  db.setSyncConfig({ syncFolder: file });
  await svc._runSync();
  await svc._runSync();
  assert.equal(db.getAll().length, 1);
  assert.equal(versions(vault).length, 0);
});

const { applyDriveChanges, bindDriveEntry } = require('../../gdrive/versionChanges');
test('Drive requires explicit trash and matching ownership, handles moves and ignores lost access', async t => {
  const { vault, db, add } = fixture(t);
  add(1, 'v1', '/Drive/a.pdf');
  db.gdriveManifestUpsert({ driveFileId: 'f', drivePath: 'a.pdf', vaultPath: '/Drive/a.pdf',
    md5: 'old', sha256: 'v1', size: 10, driveModifiedTime: 'time' });
  bindDriveEntry(vault, 'f', '/Drive/a.pdf', 'v1');
  const subs = [{ enabled: true, isFolder: true, driveId: 'root', vaultPath: '/Drive/' }];
  const change = file => applyDriveChanges({ db, vault }, [{ fileId: 'f', file, removed: !file }], subs);
  await change(null);
  assert.equal(versions(vault).length, 0);
  await change({ id: 'f', parents: ['root'], name: 'b.pdf', md5Checksum: 'old' });
  assert.equal(db.getAll()[0].path, '/Drive/b.pdf');
  await change({ id: 'f', trashed: true });
  assert.equal(versions(vault)[0].source, 'gdrive');
  assert.equal(db.gdriveManifestGet('f'), null);
});

test('IPC rejects a switched Vault, simultaneous restore targets and stale selections', async t => {
  const { vault, add } = fixture(t);
  const { registerVersionHandlers } = require('../../ipc/vault/versionHandlers');
  const handlers = new Map();
  registerVersionHandlers({ handle: (key, fn) => handlers.set(key, fn) }, {}, () => vault);
  await archiveEntry(vault, add(1, 'v1'), 'local', 'changed');
  await archiveEntry(vault, add(2, 'v2'), 'local', 'deleted');
  const { rows, chatId } = handlers.get('vault:versions')();
  const apply = args => handlers.get('vault:applyVersions')(null, { chatId, rows, action: 'restore', ...args });
  assert.equal((await apply({ chatId: 2 })).ok, false);
  assert.equal((await apply({})).ok, false);
  assert.equal((await apply({ rows: rows.slice(0, 1) })).ok, true);
  assert.equal((await apply({ rows: rows.slice(0, 1) })).ok, false);
  assert.equal(versions(vault).length, 1);
});

test('failed rollback and failed compensation never propagate deletion to local disk', async t => {
  const { svc, file, vault, db } = localFixture(t);
  await svc._runSync();
  fs.writeFileSync(file, 'current');
  await svc._runSync();
  db.setSyncConfig({ syncMode: 'two-way' });
  const rename = vault.renameFile;
  vault.renameFile = (id, target, ...args) => {
    if (target === '/Sync/a.pdf') throw new Error('offline');
    return rename(id, target, ...args);
  };
  await assert.rejects(restore(vault, versions(vault)[0]));
  assert.equal(db.getAll().length, 0);
  await new SyncService({ db, vault })._runSync();
  assert.equal(fs.readFileSync(file, 'utf8'), 'current');
});

test('a heuristic Drive manifest alone cannot authorize archiving another file', async t => {
  const { vault, db, add } = fixture(t);
  add(1, 'v1', '/Drive/a.pdf');
  db.gdriveManifestUpsert({ driveFileId: 'f', drivePath: 'a.pdf', vaultPath: '/Drive/a.pdf',
    sha256: 'v1', size: 10, driveModifiedTime: 'time' });
  await applyDriveChanges({ db, vault }, [{ fileId: 'f', file: { id: 'f', trashed: true } }],
    [{ isFolder: true, driveId: 'root', vaultPath: '/Drive/' }]);
  assert.equal(versions(vault).length, 0);
});

test('incomplete multipart staging cannot displace the current version', async t => {
  const { vault, db, add } = fixture(t);
  const old = add(1, 'old');
  const staged = stage(old.path, 'local');
  const incoming = add(2, 'new', staged);
  db.upsert({ ...incoming, parts: [{ messageId: 0, offset: 0, size: 10 }] });
  await assert.rejects(publish(vault, old, staged, 'new'));
  await assert.rejects(restore(vault, versions(vault)[0]));
  assert.equal(db.getAll()[0].sha256, 'old');
});

test('re-enabling merge does not copy a Telegram rollback to local disk', async t => {
  const { vault, file, db, svc } = localFixture(t);
  await svc._runSync();
  fs.writeFileSync(file, 'second');
  await svc._runSync();
  await restore(vault, versions(vault)[0]);
  db.setSyncConfig({ syncMode: 'two-way' });
  await svc.runInitialSync('merge');
  assert.equal(fs.readFileSync(file, 'utf8'), 'second');
});

test('archive deletion uses the manifest and every multipart message after reindex', async t => {
  const { db, add } = fixture(t);
  const { VaultService } = require('../vaultService');
  const { encodeCaption, decodeCaption, encodePartCaption } = require('@televault/core');
  const entry = add(1, 'multi', stage('/Sync/b.zip', 'local'));
  entry.parts = [{ messageId: 1, offset: 0, size: 6 }, { messageId: 2, offset: 6, size: 4 }];
  const caption = encodeCaption(entry);
  db.upsert(decodeCaption(1, caption));
  const deleted = [];
  let shard = null;
  const vault = new VaultService({
    db, chatId: 1, queue: { tasks: [] },
    channel: { entryFromMessage: () => decodeCaption(1, caption) },
    client: { invoke: async req => {
      if (req._ === 'getMessage') {
        if (req.message_id === 2) return shard;
        return { content: { _: 'messageDocument', document: { document: { size: 6 } } } };
      }
      if (req._ === 'deleteMessages') deleted.push(...req.message_ids);
      return {};
    } },
  });
  const [row] = versions(vault);
  await assert.rejects(restore(vault, row), /archive_upload_incomplete/);
  assert.equal(db.getSetting('versionSwap:' + row.original), null);
  shard = { content: { _: 'messageDocument', caption: { text: encodePartCaption(99, 1) },
    document: { document: { size: 4 } } } };
  await assert.rejects(remove(vault, row), /archive_upload_incomplete/);
  assert.deepEqual(deleted, []);
  shard.content.caption.text = encodePartCaption(1, 1);
  // A concurrent reindex can change part IDs without changing the file hash.
  const removal = remove(vault, row);
  db.upsert({ ...entry, parts: [entry.parts[0], { ...entry.parts[1], messageId: 3 }] });
  await assert.rejects(removal, /archive_stale/);
  assert.deepEqual(deleted, []);
  db.upsert(decodeCaption(1, caption));
  await remove(vault, row);
  assert.deepEqual(deleted, [1, 2]);
  assert.equal(versions(vault).length, 0);
});

test('local sync waits for the version operation before taking its snapshot', async t => {
  const { svc, vault, db } = localFixture(t);
  let release;
  vault.versionOperation = new Promise(resolve => { release = resolve; });
  const pending = svc._runSync();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(db.getAll().length, 0);
  vault.versionOperation = null;
  release();
  await pending;
  assert.equal(db.getAll().length, 1);
});

test('relocate combines both histories and excludes the current path on a round trip', async t => {
  const { db, vault, add } = fixture(t);
  db.setSetting('versionPaths:/a', '["/old"]');
  db.setSetting('versionPaths:/b', '["/other","/old"]');
  await relocate(vault, add(1, 'v1', '/a'), '/b');
  assert.deepEqual(JSON.parse(db.getSetting('versionPaths:/b')).sort(), ['/a', '/old', '/other']);
  await relocate(vault, db.getByMessageId(1), '/a');
  assert.deepEqual(JSON.parse(db.getSetting('versionPaths:/a')).sort(), ['/b', '/old', '/other']);
});

test('relocate reserves both paths until the rename finishes and releases them on failure', async t => {
  const { vault, add } = fixture(t);
  const a = add(1, 'one', '/z');
  const b = add(2, 'two', '/b');
  const rename = vault.renameFile;
  let release;
  vault.renameFile = async id => id === 1 ? new Promise(resolve => { release = resolve; }) : false;
  const moving = relocate(vault, a, '/a');
  try {
    await assert.rejects(relocate(vault, b, '/a'), /archive_busy/);
    await assert.rejects(relocate(vault, a, '/other'), /archive_busy/);
  } finally {
    release(false);
    await assert.rejects(moving, /archive_stale/);
  }
  vault.renameFile = rename;
  await relocate(vault, a, '/a');
});

test('publish cannot displace the live file without a verifier', async t => {
  const { vault, db, add } = fixture(t);
  const old = add(1, 'old');
  const staged = stage(old.path, 'local');
  add(2, 'new', staged);
  delete vault.verifyVersion;
  await assert.rejects(publish(vault, old, staged, 'new'), /verifyVersion/);
  assert.equal(db.getByMessageId(1).path, old.path);
});

test('IPC hides self aliases already stored by earlier round trips', t => {
  const { vault, db } = fixture(t);
  const { registerVersionHandlers } = require('../../ipc/vault/versionHandlers');
  const handlers = new Map();
  registerVersionHandlers({ handle: (key, fn) => handlers.set(key, fn) }, {}, () => vault);
  db.setSetting('versionPaths:/a', '["/a","/b"]');
  assert.deepEqual(handlers.get('vault:versions')(null, '/a').aliases, ['/b']);
});

test('two empty scans cannot adopt an unverified legacy root and archive its backups', async t => {
  const { svc, file, db, vault } = localFixture(t);
  await svc._runSync();
  db.setSetting('syncRootIdentity', '');
  fs.unlinkSync(file);
  await svc._runSync();
  await svc._runSync();
  assert.equal(versions(vault).length, 0);
  assert.equal(db.getAll().length, 1);
  assert.equal(svc.lastError, 'sync_root_changed');
});

test('a stale cached Drive trash flag cannot archive a file restored on Drive', async t => {
  const { applyCachedChanges } = require('../../gdrive/versionChanges');
  const { db, vault, add } = fixture(t);
  const entry = add(1, 'v1', '/Drive/a.pdf');
  db.gdriveManifestUpsert({ driveFileId: 'f', drivePath: 'a.pdf', vaultPath: entry.path,
    sha256: entry.sha256, size: entry.size, driveModifiedTime: 'time' });
  bindDriveEntry(vault, 'f', entry.path, entry.sha256);
  db.gdriveCacheNodesGet = () => ({ id: 'f', name: 'a.pdf', trashed: true });
  const subs = [{ isFolder: true, driveId: 'root', vaultPath: '/Drive/' }];
  const api = { getFile: async () => { throw new Error('not found'); } };
  await applyCachedChanges({ db, vault, api }, subs);
  assert.equal(db.getByMessageId(1).path, entry.path);
  api.getFile = async () => ({ id: 'f', trashed: false });
  await applyCachedChanges({ db, vault, api }, subs);
  assert.equal(db.getByMessageId(1).path, entry.path);
  assert.ok(db.gdriveManifestGet('f'));
  api.getFile = async () => ({ id: 'f', trashed: true });
  await applyCachedChanges({ db, vault, api }, subs);
  assert.equal(versions(vault).length, 1);
});

test('IPC broadcasts only when at least one version action completes', async t => {
  const { vault, add } = fixture(t);
  const shared = require('../../ipc/vault/vaultShared');
  const changed = t.mock.method(shared, 'broadcastVaultChanged', () => {});
  const { registerVersionHandlers } = require('../../ipc/vault/versionHandlers');
  const handlers = new Map();
  registerVersionHandlers({ handle: (key, fn) => handlers.set(key, fn) }, {}, () => vault);
  await archiveEntry(vault, add(1, 'old'), 'local', 'deleted');
  const [row] = versions(vault);
  const apply = (chatId, rows) => handlers.get('vault:applyVersions')(null, { chatId, rows, action: 'restore' });
  await apply(2, [row]);
  await apply(1, [row, row]);
  await apply(1, [{ ...row, sha256: 'stale' }]);
  assert.equal(changed.mock.callCount(), 0);
  const result = await apply(1, [row, { ...row, path: stage('/missing', 'local') }]);
  assert.deepEqual(result, { ok: false, completed: 1 });
  assert.equal(changed.mock.callCount(), 1);
});
