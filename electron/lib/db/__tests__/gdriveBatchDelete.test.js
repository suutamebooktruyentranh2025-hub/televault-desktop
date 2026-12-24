const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openIndexDb } = require('../indexDb');

function openTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-gdrive-batch-'));
  return { db: openIndexDb(path.join(dir, 'index.db')), dir };
}

test('gdriveSyncQueueRemoveBatch removes selected IDs and handles >600 IDs in chunks', () => {
  const { db, dir } = openTempDb();
  try {
    const total = 620;
    for (let i = 0; i < total; i++) {
      db.gdriveSyncQueueAdd({
        driveFileId: `q-${i}`,
        fileName: `file-${i}.bin`,
        drivePath: `file-${i}.bin`,
        vaultPath: `/GDrive/file-${i}.bin`,
        size: 1,
        modifiedTime: '2026-01-01T00:00:00.000Z',
      });
    }
    const toRemove = Array.from({ length: 605 }, (_, i) => `q-${i}`);
    db.gdriveSyncQueueRemoveBatch(toRemove);
    const remaining = db.gdriveSyncQueueGetAll().map((r) => r.driveFileId);
    assert.equal(remaining.length, total - 605);
    assert.ok(remaining.includes('q-605'));
    assert.ok(!remaining.includes('q-0'));
    assert.ok(!remaining.includes('q-604'));
    db.gdriveSyncQueueRemoveBatch([]);
    assert.equal(db.gdriveSyncQueueGetAll().length, total - 605);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('gdriveSyncErrorsRemoveBatch removes selected error IDs and handles >600 IDs', () => {
  const { db, dir } = openTempDb();
  try {
    const total = 610;
    for (let i = 0; i < total; i++) {
      db.gdriveSyncErrorAdd({
        driveFileId: `e-${i}`,
        fileName: `err-${i}.bin`,
        drivePath: `err-${i}.bin`,
        vaultPath: `/GDrive/err-${i}.bin`,
        size: 1,
        modifiedTime: '2026-01-01T00:00:00.000Z',
        errorMessage: 'boom',
      });
    }
    const toRemove = Array.from({ length: 602 }, (_, i) => `e-${i}`);
    db.gdriveSyncErrorsRemoveBatch(toRemove);
    const remaining = db.gdriveSyncErrorsAll().map((r) => r.driveFileId);
    assert.equal(remaining.length, total - 602);
    assert.ok(remaining.includes('e-602'));
    assert.ok(!remaining.includes('e-0'));
    assert.ok(!remaining.includes('e-601'));
    db.gdriveSyncErrorsRemoveBatch([]);
    assert.equal(db.gdriveSyncErrorsAll().length, total - 602);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('gdriveManifestDeleteBatch removes selected history IDs and handles >600 IDs', () => {
  const { db, dir } = openTempDb();
  try {
    const total = 610;
    for (let i = 0; i < total; i++) {
      db.gdriveManifestUpsert({
        driveFileId: `m-${i}`,
        drivePath: `hist-${i}.bin`,
        vaultPath: `/GDrive/hist-${i}.bin`,
        md5: `md5-${i}`,
        sha256: `sha-${i}`,
        size: 1,
        driveModifiedTime: '2026-01-01T00:00:00.000Z',
      });
    }
    const toRemove = Array.from({ length: 603 }, (_, i) => `m-${i}`);
    db.gdriveManifestDeleteBatch(toRemove);
    const remaining = db.gdriveManifestRecent().map((r) => r.driveFileId);
    assert.equal(remaining.length, total - 603);
    assert.ok(remaining.includes('m-603'));
    assert.ok(!remaining.includes('m-0'));
    assert.ok(!remaining.includes('m-602'));
    db.gdriveManifestDeleteBatch([]);
    assert.equal(db.gdriveManifestRecent().length, total - 603);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
