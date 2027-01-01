const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openIndexDb } = require('../indexDb');

function openTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-gdrive-q-'));
  return { db: openIndexDb(path.join(dir, 'index.db')), dir };
}

test('two claims return different rows', () => {
  const { db, dir } = openTempDb();
  db.gdriveSyncQueueAdd({
    driveFileId: 'a', fileName: 'a.bin', drivePath: 'a.bin', vaultPath: '/GDrive/a.bin',
    size: 1, modifiedTime: '2026-01-01T00:00:00.000Z',
  });
  db.gdriveSyncQueueAdd({
    driveFileId: 'b', fileName: 'b.bin', drivePath: 'b.bin', vaultPath: '/GDrive/b.bin',
    size: 1, modifiedTime: '2026-01-01T00:00:00.000Z',
  });
  const first = db.gdriveSyncQueueClaimNext('w1');
  const second = db.gdriveSyncQueueClaimNext('w2');
  assert.ok(first);
  assert.ok(second);
  assert.notEqual(first.driveFileId, second.driveFileId);
  assert.equal(db.gdriveSyncQueueClaimNext('w3'), null);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('releaseAllRunning returns running rows to queued', () => {
  const { db, dir } = openTempDb();
  db.gdriveSyncQueueAdd({
    driveFileId: 'a', fileName: 'a.bin', drivePath: 'a.bin', vaultPath: '/GDrive/a.bin',
    size: 1, modifiedTime: '2026-01-01T00:00:00.000Z',
  });
  db.gdriveSyncQueueAdd({
    driveFileId: 'b', fileName: 'b.bin', drivePath: 'b.bin', vaultPath: '/GDrive/b.bin',
    size: 1, modifiedTime: '2026-01-01T00:00:00.000Z',
  });
  assert.ok(db.gdriveSyncQueueClaimNext('w1'));
  assert.ok(db.gdriveSyncQueueClaimNext('w2'));
  assert.equal(db.gdriveSyncQueueClaimNext('w3'), null);

  db.gdriveSyncQueueReleaseAllRunning();

  assert.ok(db.gdriveSyncQueueClaimNext('w3'));
  assert.ok(db.gdriveSyncQueueClaimNext('w4'));
  assert.equal(db.gdriveSyncQueueClaimNext('w5'), null);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('aborted old worker cannot release a row claimed by another worker', () => {
  const { db, dir } = openTempDb();
  db.gdriveSyncQueueAdd({
    driveFileId: 'a', fileName: 'a.bin', drivePath: 'a.bin', vaultPath: '/GDrive/a.bin',
    size: 1, modifiedTime: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(db.gdriveSyncQueueClaimNext('old_worker').driveFileId, 'a');
  db.gdriveSyncQueueReleaseAllRunning();
  assert.equal(db.gdriveSyncQueueClaimNext('new_worker').driveFileId, 'a');

  db.gdriveSyncQueueReleaseToQueuedIfOwner('a', 'old_worker');

  assert.equal(db.gdriveSyncQueueClaimNext('third_worker'), null);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('vault path cleanup removes only matching GDrive rows', () => {
  const { db, dir } = openTempDb();
  const matching_item = {
    driveFileId: 'matching',
    fileName: 'matching.bin',
    drivePath: 'Docs/matching.bin',
    vaultPath: '/GDrive/Docs/matching.bin',
    size: 1,
    modifiedTime: '2026-01-01T00:00:00.000Z',
  };
  const retained_item = {
    driveFileId: 'retained',
    fileName: 'retained.bin',
    drivePath: 'Docs2/retained.bin',
    vaultPath: '/GDrive/Docs2/retained.bin',
    size: 1,
    modifiedTime: '2026-01-01T00:00:00.000Z',
  };

  for (const sync_item of [matching_item, retained_item]) {
    db.gdriveSyncQueueAdd(sync_item);
    db.gdriveSyncErrorAdd({ ...sync_item, errorMessage: 'failed' });
    db.gdriveManifestUpsert({
      driveFileId: sync_item.driveFileId,
      drivePath: sync_item.drivePath,
      vaultPath: sync_item.vaultPath,
      sha256: `sha-${sync_item.driveFileId}`,
      size: sync_item.size,
      driveModifiedTime: sync_item.modifiedTime,
    });
  }

  db.gdriveSyncQueueRemoveByVaultPathPrefix('/GDrive/Docs/');
  db.gdriveSyncErrorsRemoveByVaultPathPrefix('/GDrive/Docs/');
  db.gdriveManifestRemoveByVaultPathPrefix('/GDrive/Docs/');

  assert.deepEqual(db.gdriveSyncQueueGetAll().map((sync_item) => sync_item.driveFileId), ['retained']);
  assert.deepEqual(db.gdriveSyncErrorsAll().map((sync_error) => sync_error.driveFileId), ['retained']);
  assert.deepEqual(db.gdriveManifestAll().map((manifest_item) => manifest_item.driveFileId), ['retained']);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('gdriveSyncQueueSort sorts queued rows by size or name while keeping running rows first', () => {
  const { db, dir } = openTempDb();
  const base = { drivePath: 'd', vaultPath: '/GDrive/d', modifiedTime: '2026-01-01T00:00:00.000Z' };
  db.gdriveSyncQueueAdd({ ...base, driveFileId: 'id1', fileName: 'file10.zip', size: 300 });
  db.gdriveSyncQueueAdd({ ...base, driveFileId: 'id2', fileName: 'file2.zip', size: 100 });
  db.gdriveSyncQueueAdd({ ...base, driveFileId: 'id3', fileName: 'alpha.zip', size: 500 });
  db.gdriveSyncQueueAdd({ ...base, driveFileId: 'id4', fileName: 'beta.zip', size: 200 });

  // Claim id1 so it is running and must stay pinned first
  assert.equal(db.gdriveSyncQueueClaimNext('w1').driveFileId, 'id1');

  db.gdriveSyncQueueSort({ field: 'size', direction: 'asc' });
  assert.deepEqual(db.gdriveSyncQueueGetAll().map((r) => r.driveFileId), ['id1', 'id2', 'id4', 'id3']);

  db.gdriveSyncQueueSort({ field: 'size', direction: 'desc' });
  assert.deepEqual(db.gdriveSyncQueueGetAll().map((r) => r.driveFileId), ['id1', 'id3', 'id4', 'id2']);

  db.gdriveSyncQueueSort({ field: 'name', direction: 'asc' });
  assert.deepEqual(db.gdriveSyncQueueGetAll().map((r) => r.driveFileId), ['id1', 'id3', 'id4', 'id2']);

  db.gdriveSyncQueueSort({ field: 'name', direction: 'desc' });
  assert.deepEqual(db.gdriveSyncQueueGetAll().map((r) => r.driveFileId), ['id1', 'id2', 'id4', 'id3']);
  assert.equal(db.gdriveSyncQueueClaimNext('w2').driveFileId, 'id2');

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('gdriveSyncQueueReorder persists custom order and newly added rows append after it', () => {
  const { db, dir } = openTempDb();
  const base = { drivePath: 'd', vaultPath: '/GDrive/d', modifiedTime: '2026-01-01T00:00:00.000Z' };
  db.gdriveSyncQueueAdd({ ...base, driveFileId: 'a', fileName: 'a.bin', size: 10 });
  db.gdriveSyncQueueAdd({ ...base, driveFileId: 'b', fileName: 'b.bin', size: 20 });
  db.gdriveSyncQueueAdd({ ...base, driveFileId: 'c', fileName: 'c.bin', size: 30 });

  db.gdriveSyncQueueReorder(['c', 'a', 'b']);
  assert.deepEqual(db.gdriveSyncQueueGetAll().map((r) => r.driveFileId), ['c', 'a', 'b']);

  db.gdriveSyncQueueAdd({ ...base, driveFileId: 'd', fileName: 'd.bin', size: 40 });
  assert.deepEqual(db.gdriveSyncQueueGetAll().map((r) => r.driveFileId), ['c', 'a', 'b', 'd']);

  assert.equal(db.gdriveSyncQueueClaimNext('w1').driveFileId, 'c');
  assert.equal(db.gdriveSyncQueueClaimNext('w2').driveFileId, 'a');

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
