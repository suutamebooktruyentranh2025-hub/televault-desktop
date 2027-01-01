const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const {
  DISK_SAFETY_HEADROOM_BYTES,
  getAvailableDiskBytes,
  computeGDriveSyncRequiredBytes,
  checkDiskSpaceForGDriveSync,
  checkDiskSpaceForBytes,
  capConcurrencyByDiskSpace,
} = require('../diskSpace');
const { classifyError } = require('../gdrive/gdriveFloodController');
const { uploaderMethods } = require('../gdrive/gdriveFileUploader');
const { SPLIT_SIZE } = require('../vault/splitPlanner');

const GiB = 1024 * 1024 * 1024;
const MiB = 1024 * 1024;

describe('diskSpace helpers', () => {
  it('getAvailableDiskBytes walks up to existing ancestor and handles errors gracefully', () => {
    const fakeDir = path.join(os.tmpdir(), 'non-existent-sub-a', 'sub-b');
    const seen = [];
    const bytes = getAvailableDiskBytes(fakeDir, {
      statfsSync: (dir) => {
        seen.push(dir);
        return { bavail: 1000, bsize: 4096 };
      },
    });
    assert.equal(bytes, 4_096_000);
    assert.equal(seen[0], os.tmpdir());

    const fallback = getAvailableDiskBytes(fakeDir, {
      statfsSync: () => { throw new Error('EACCES'); },
    });
    assert.equal(fallback, null);
  });

  it('computeGDriveSyncRequiredBytes adds min split overhead only when fileSize > SPLIT_SIZE', () => {
    const small = computeGDriveSyncRequiredBytes({
      fileSize: 500 * MiB,
      sameVolume: true,
    });
    assert.equal(small.downloadRequired, 500 * MiB + DISK_SAFETY_HEADROOM_BYTES);
    assert.equal(small.partsRequired, 0);

    const largeSameVol = computeGDriveSyncRequiredBytes({
      fileSize: 30 * GiB,
      existingPartialBytes: 0,
      sameVolume: true,
    });
    assert.equal(largeSameVol.downloadRequired, 30 * GiB + SPLIT_SIZE + DISK_SAFETY_HEADROOM_BYTES);
    assert.equal(largeSameVol.partsRequired, 0);

    const largeResumed = computeGDriveSyncRequiredBytes({
      fileSize: 30 * GiB,
      existingPartialBytes: 12 * GiB,
      sameVolume: true,
    });
    assert.equal(largeResumed.downloadRequired, 18 * GiB + SPLIT_SIZE + DISK_SAFETY_HEADROOM_BYTES);

    const largeDiffVol = computeGDriveSyncRequiredBytes({
      fileSize: 30 * GiB,
      existingPartialBytes: 0,
      sameVolume: false,
    });
    assert.equal(largeDiffVol.downloadRequired, 30 * GiB + DISK_SAFETY_HEADROOM_BYTES);
    assert.equal(largeDiffVol.partsRequired, SPLIT_SIZE + DISK_SAFETY_HEADROOM_BYTES);
  });

  it('checkDiskSpaceForGDriveSync rejects 30 GB when only 20 GB free and allows 10 GB', () => {
    const rejected = checkDiskSpaceForGDriveSync({
      fileSize: 30 * GiB,
      downloadDir: os.tmpdir(),
      partsDir: os.tmpdir(),
      getAvailableBytes: () => 20 * GiB,
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.code, 'ERR_INSUFFICIENT_DISK_SPACE');
    assert.match(rejected.error.message, /không đủ dung lượng/i);

    const allowed = checkDiskSpaceForGDriveSync({
      fileSize: 10 * GiB,
      downloadDir: os.tmpdir(),
      partsDir: os.tmpdir(),
      getAvailableBytes: () => 20 * GiB,
    });
    assert.equal(allowed.ok, true);

    const unknown = checkDiskSpaceForGDriveSync({
      fileSize: 30 * GiB,
      downloadDir: os.tmpdir(),
      partsDir: os.tmpdir(),
      getAvailableBytes: () => null,
    });
    assert.equal(unknown.ok, true);
  });

  it('checkDiskSpaceForBytes checks generic required byte size', () => {
    const fail = checkDiskSpaceForBytes({
      requiredBytes: 10 * GiB,
      targetDir: os.tmpdir(),
      getAvailableBytes: () => 5 * GiB,
    });
    assert.equal(fail.ok, false);
    assert.equal(fail.error.code, 'ERR_INSUFFICIENT_DISK_SPACE');

    const pass = checkDiskSpaceForBytes({
      requiredBytes: 4 * GiB,
      targetDir: os.tmpdir(),
      getAvailableBytes: () => 10 * GiB,
    });
    assert.equal(pass.ok, true);
  });

  it('capConcurrencyByDiskSpace reduces parallel workers when disk space is tight', () => {
    assert.equal(
      capConcurrencyByDiskSpace({
        desiredConcurrency: 4,
        partSize: SPLIT_SIZE,
        targetDir: os.tmpdir(),
        getAvailableBytes: () => 5 * GiB,
      }),
      2,
    );
    assert.equal(
      capConcurrencyByDiskSpace({
        desiredConcurrency: 4,
        partSize: SPLIT_SIZE,
        targetDir: os.tmpdir(),
        getAvailableBytes: () => 1 * GiB,
      }),
      1,
    );
    assert.equal(
      capConcurrencyByDiskSpace({
        desiredConcurrency: 4,
        partSize: SPLIT_SIZE,
        targetDir: os.tmpdir(),
        getAvailableBytes: () => 20 * GiB,
      }),
      4,
    );
    assert.equal(
      capConcurrencyByDiskSpace({
        desiredConcurrency: 4,
        partSize: SPLIT_SIZE,
        targetDir: os.tmpdir(),
        getAvailableBytes: () => null,
      }),
      4,
    );
  });
});

describe('classifyError disk space handling', () => {
  it('classifies ERR_INSUFFICIENT_DISK_SPACE and ENOSPC as permanent so queue skips without retrying', () => {
    const customErr = new Error('Không đủ dung lượng ổ đĩa');
    customErr.code = 'ERR_INSUFFICIENT_DISK_SPACE';
    assert.equal(classifyError(customErr), 'permanent');

    const enospcErr = new Error('ENOSPC: no space left on device, write');
    enospcErr.code = 'ENOSPC';
    assert.equal(classifyError(enospcErr), 'permanent');
  });
});

describe('gdrive _syncFile pre-download disk space check', () => {
  it('skips 30 GB file before calling api.downloadFile when only 20 GB is free', async () => {
    let downloadCalled = false;
    const errorsAdded = [];
    const ctx = {
      ...uploaderMethods,
      _getAvailableDiskBytes: () => 20 * GiB,
      db: {
        gdriveManifestGet: () => null,
        gdriveStateGet: () => '',
        gdriveSyncErrorAdd: (e) => errorsAdded.push(e),
        gdriveSyncQueueRemove: () => {},
        gdriveSubscriptionsAll: () => [{ driveId: 'f30', vaultPath: '/Movies/huge.mkv', isFolder: false }],
      },
      vault: { db: { getEntriesByPath: () => [] } },
      api: {
        downloadFile: async () => {
          downloadCalled = true;
          throw new Error('should not download');
        },
      },
      _vaultEntries: () => [],
      _shouldSyncFile: () => true,
      onChange: () => {},
    };

    await assert.rejects(
      () => ctx._syncFile({
        driveFileId: 'f30',
        fileName: 'huge.mkv',
        drivePath: 'huge.mkv',
        vaultPath: '/Movies/huge.mkv',
        size: 30 * GiB,
        modifiedTime: '2027-01-01T00:00:00.000Z',
      }),
      (err) => err.code === 'ERR_INSUFFICIENT_DISK_SPACE',
    );

    assert.equal(downloadCalled, false, 'api.downloadFile must NOT be called when disk space is insufficient');
    assert.equal(errorsAdded.length, 1);
    assert.equal(errorsAdded[0].driveFileId, 'f30');
    assert.match(errorsAdded[0].errorMessage, /không đủ dung lượng/i);
  });
});
