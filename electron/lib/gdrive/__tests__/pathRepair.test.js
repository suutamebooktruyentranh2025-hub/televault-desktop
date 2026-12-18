const test = require('node:test');
const assert = require('node:assert/strict');
const { VaultService } = require('../../vault/vaultService');
const { uploaderMethods } = require('../gdriveFileUploader');

test('new and resumed uploads reject damaged paths before reading the file', async () => {
  for (const method of ['enqueueUpload', '_runUpload']) {
    await assert.rejects(VaultService.prototype[method].call({}, 'missing', '/B���c/t.cbz'), /Unicode/);
  }
});

const { restorePath, planRepairs, applyRepairs } = require('../pathRepair');

test('repair preserves custom folders and requires matching intact characters', () => {
  assert.equal(restorePath('/Custom/B���c/Tô��i.cbz', '/Drive/Bắc/Tối.cbz'), '/Custom/Bắc/Tối.cbz');
  assert.equal(restorePath('/Custom/��.cbz', '/Drive/📚.cbz'), '/Custom/📚.cbz');
  assert.equal(restorePath('/Custom/B���c.cbz', '/Drive/Khác.cbz'), null);
  assert.equal(restorePath('/Custom/B���c.cbz', '/Drive/B���c.cbz'), null);
});

test('stale Drive queue uses clean cache before download or fails closed', async () => {
  const item = { driveFileId: 'x', fileName: 'B���c', drivePath: 'B���c', vaultPath: '/G/B���c', size: 1 };
  const db = {
    gdriveCacheNodesGet: () => ({ name: 'Bắc', drivePath: '/Bắc' }),
    gdriveManifestGet: () => null, gdriveSyncErrorAdd() {}, gdriveSyncErrorRemove() {},
    gdriveManifestUpsert: (m) => { assert.equal(m.vaultPath, '/G/Bắc'); assert.equal(m.drivePath, 'Bắc'); },
  };
  const svc = { db, _awaitTelegramFloodClear() {}, _assertSubscriptionExists() {},
    _getVaultEntriesAtPath: (p) => { assert.equal(p, '/G/Bắc'); return [{ size: 1 }]; } };
  await uploaderMethods._syncFile.call(svc, { ...item, md5Checksum: 'm' });
  db.gdriveCacheNodesGet = () => null;
  await assert.rejects(uploaderMethods._syncFile.call(svc, item), /Unicode/);
});

test('repair requires verified content, a free destination and confirmed Telegram edit', async () => {
  const entry = { messageId: 7, path: '/G/B���c', size: 1, sha256: 'sha' };
  const manifest = { driveFileId: 'id', vaultPath: entry.path, size: 1, sha256: 'sha', md5: 'm' };
  let saved;
  const db = { gdriveManifestAll: () => [manifest], gdriveManifestGet: () => manifest,
    gdriveCacheNodesGet: () => ({ drivePath: '/Bắc', md5Checksum: 'm', size: 1 }),
    gdriveManifestUpsert: (m) => { saved = m; } };
  const vault = { chatId: 1, renameFile: async () => { throw Error('denied'); } };
  const svc = { db, vault, _vaultEntries: () => [entry] };
  const plan = planRepairs(svc);
  assert.equal(plan.items.length, 1);
  assert.equal((await applyRepairs(svc, plan)).completed, 0);
  assert.equal(saved, undefined);
  vault.renameFile = async (id, path) => { assert.equal(id, 7); assert.equal(path, '/G/Bắc'); return true; };
  assert.equal((await applyRepairs(svc, plan)).completed, 1);
  assert.equal(saved.vaultPath, '/G/Bắc');
  entry.sha256 = 'other';
  assert.equal(planRepairs(svc).items.length, 0);
  entry.sha256 = 'sha';
  svc._vaultEntries = () => [entry, { path: '/G/Bắc' }];
  assert.equal(planRepairs(svc).items.length, 0);
});

test('repair checks the Telegram caption before replacing it and preserves emoji', async () => {
  const entry = { messageId: 7, path: '/G/B���c/📚.cbz', sha256: 'sha', size: 1, mtime: new Date(), tags: [] };
  const manifest = { vaultPath: entry.path, sha256: entry.sha256 };
  const target = '/G/Bắc/📚.cbz';
  let remote = { ...entry, path: '/Moved/📚.cbz' };
  let indexed;
  const db = {
    getEntriesByPath: (path) => path === entry.path ? [entry] : [],
    upsert: (value) => { indexed = value; },
  };
  const client = { async invoke(req) {
    if (req._ === 'getMessage') return remote;
    assert.equal(req._, 'editMessageCaption');
    assert.equal(JSON.parse(req.caption.text).path, target);
    assert.equal(indexed, undefined);
    return { _: 'message' };
  } };
  const vault = new VaultService({ db, client, channel: { entryFromMessage: (msg) => msg },
    chatId: 1, queue: {}, editPacingMs: 0 });
  await assert.rejects(vault.renameFile(7, target, manifest), /rename_source_changed/);
  assert.equal(indexed, undefined);
  remote = entry;
  assert.equal(await vault.renameFile(7, target, manifest), true);
  assert.equal(indexed.path, target);
});
