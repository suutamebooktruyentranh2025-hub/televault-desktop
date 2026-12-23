const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { queueWorkerMethods } = require('../gdriveQueueWorker');
const { uploaderMethods } = require('../gdriveFileUploader');
const { downloaderMethods } = require('../gdriveFileDownloader');
const { SyncThrottleController } = require('../syncThrottleController');

function createWorkerHarness({ item, error }) {
  let claimedOnce = false;
  const releasedIds = [];
  const removedIds = [];
  const retryIncrements = [];
  let claimCount = 0;

  const db = {
    gdriveSyncQueueResetStale: () => {},
    gdriveSyncQueueClaimNext: () => {
      if (claimedOnce) return null;
      claimedOnce = true;
      claimCount += 1;
      return { ...item };
    },
    gdriveSyncQueueCount: () => 0,
    gdriveSyncQueueRemove: (id) => removedIds.push(id),
    gdriveSyncQueueReleaseToQueued: (id) => releasedIds.push(id),
    gdriveSyncQueueReleaseToQueuedIfOwner: (id) => releasedIds.push(id),
    gdriveSyncQueueReleaseAllRunning: () => {},
    gdriveSyncQueueIncrementRetry: (id) => retryIncrements.push(id),
    gdriveCacheNodesGet: () => null,
    gdriveStateGet: () => '',
  };

  const service = Object.assign(
    {},
    downloaderMethods,
    queueWorkerMethods,
    {
      db,
      auth: { isConnected: () => true },
      throttleController: new SyncThrottleController({ maxRetries: 3, baseRetryDelayMs: 1 }),
      _workerControllers: new Map(),
      _workerIdSeq: 0,
      _activeWorkersMap: new Map(),
      _queueWorkerRunning: true,
      _activeWorkers: 1,
      scanPhase: null,
      status: 'syncing',
      pendingCount: 1,
      syncedCount: 0,
      onChange: () => {},
      _notifyProgress: () => {},
      _awaitTelegramFloodClear: async () => {},
      _noteTelegramFlood: () => null,
      _shouldSyncFile: () => true,
      _sleep: async (_ms, signal) => {
        if (signal?.aborted) {
          const e = new Error('aborted');
          e.name = 'AbortError';
          throw e;
        }
        // Stop the loop right after the item is handled so the test finishes immediately.
        service._queueWorkerRunning = false;
      },
      _syncFile: async () => {
        throw error;
      },
    },
  );

  return {
    service,
    getClaimCount: () => claimCount,
    releasedIds,
    removedIds,
    retryIncrements,
  };
}

describe('gdriveQueueWorker permanent fail handling', () => {
  it('removes item from queue instead of re-queueing when network error exhausts maxRetries', async () => {
    const harness = createWorkerHarness({
      item: {
        driveFileId: 'file-md5-loop',
        fileName: 'T05.cbz',
        drivePath: 'Comics/T05.cbz',
        vaultPath: '/Comics/T05.cbz',
        size: 100,
        retryCount: 3,
      },
      error: new Error('Download md5 mismatch: expected c36aaa, got 7ea803'),
    });

    await harness.service._runWorkerLoop();

    assert.equal(harness.getClaimCount(), 1);
    assert.deepEqual(harness.releasedIds, []);
    assert.deepEqual(harness.removedIds, ['file-md5-loop']);
    assert.deepEqual(harness.retryIncrements, []);
  });

  it('removes item from queue instead of re-queueing when timeout error exhausts maxRetries', async () => {
    const harness = createWorkerHarness({
      item: {
        driveFileId: 'file-timeout-loop',
        fileName: 'T06.cbz',
        drivePath: 'Comics/T06.cbz',
        vaultPath: '/Comics/T06.cbz',
        size: 100,
        retryCount: 3,
      },
      error: new Error('Download timeout while fetching file'),
    });

    await harness.service._runWorkerLoop();

    assert.equal(harness.getClaimCount(), 1);
    assert.deepEqual(harness.releasedIds, []);
    assert.deepEqual(harness.removedIds, ['file-timeout-loop']);
    assert.deepEqual(harness.retryIncrements, []);
  });
});

describe('gdriveFileUploader stale metadata auto-refresh', () => {
  function createUploaderHarness({ getFileResponse, downloadImpl }) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdrive-md5-'));
    const upserts = [];
    const errors = [];
    const removedErrors = [];
    let getFileCalls = 0;
    const downloadCalls = [];

    const db = {
      gdriveCacheNodesGet: () => null,
      gdriveStateGet: () => '',
      gdriveManifestGet: () => null,
      gdriveManifestUpsert: (entry) => upserts.push(entry),
      gdriveSyncErrorAdd: (entry) => errors.push(entry),
      gdriveSyncErrorRemove: (id) => removedErrors.push(id),
      gdriveSubscriptionsAll: () => [{ driveId: 'f1', vaultPath: '/Comics/', isFolder: true }],
    };

    const service = Object.assign(
      {
        db,
        vault: {
          db: { getEntriesByPath: () => [] },
          enqueueUpload: async () => ({ skipped: true }),
          trashEntries: async () => {},
        },
        api: {
          getFile: async (id) => {
            getFileCalls += 1;
            return getFileResponse(id);
          },
          downloadFile: async (fileId, fileName, customTempDir, onProgress, opts) => {
            downloadCalls.push({
              fileId,
              fileName,
              expectedSize: opts?.expectedSize,
              expectedMd5: opts?.expectedMd5,
            });
            return downloadImpl({ tmpDir, fileId, fileName, opts, callIndex: downloadCalls.length });
          },
        },
        _awaitTelegramFloodClear: async () => {},
        _vaultEntries: () => [],
        _shouldSyncFile: () => true,
        _notifyProgress: () => {},
        _now: () => Date.now(),
        onChange: () => {},
      },
      downloaderMethods,
      uploaderMethods,
    );

    return {
      service,
      tmpDir,
      upserts,
      errors,
      removedErrors,
      downloadCalls,
      getFileCalls: () => getFileCalls,
      cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
    };
  }

  it('refreshes stale md5/size via api.getFile once on md5 mismatch and completes sync', async () => {
    const harness = createUploaderHarness({
      getFileResponse: () => ({
        id: 'f1',
        name: 'comic.cbz',
        size: '12',
        md5Checksum: 'new_md5',
        modifiedTime: '2026-12-23T00:00:00Z',
        trashed: false,
      }),
      downloadImpl: ({ tmpDir, opts, callIndex }) => {
        if (callIndex === 1) {
          assert.equal(opts.expectedMd5, 'old_md5');
          throw new Error('Download md5 mismatch: expected old_md5, got new_md5');
        }
        assert.equal(opts.expectedMd5, 'new_md5');
        assert.equal(opts.expectedSize, 12);
        const filePath = path.join(tmpDir, 'comic.cbz');
        fs.writeFileSync(filePath, 'hello world!');
        opts.resultHolder.sha256 = 'fresh-sha256';
        return filePath;
      },
    });

    try {
      await harness.service._syncFile({
        driveFileId: 'f1',
        fileName: 'comic.cbz',
        drivePath: 'Comics/comic.cbz',
        vaultPath: '/Comics/comic.cbz',
        size: 10,
        modifiedTime: '2026-12-20T00:00:00Z',
        md5Checksum: 'old_md5',
      });

      assert.equal(harness.getFileCalls(), 1);
      assert.equal(harness.downloadCalls.length, 2);
      assert.equal(harness.upserts.length, 1);
      assert.equal(harness.upserts[0].md5, 'new_md5');
      assert.equal(harness.upserts[0].size, 12);
      assert.deepEqual(harness.removedErrors, ['f1']);
    } finally {
      harness.cleanup();
    }
  });

  it('rethrows original md5 mismatch when api.getFile returns unchanged metadata', async () => {
    const harness = createUploaderHarness({
      getFileResponse: () => ({
        id: 'f1',
        name: 'comic.cbz',
        size: '10',
        md5Checksum: 'same_md5',
        modifiedTime: '2026-12-20T00:00:00Z',
        trashed: false,
      }),
      downloadImpl: () => {
        throw new Error('Download md5 mismatch: expected same_md5, got corrupt_md5');
      },
    });

    try {
      await assert.rejects(
        harness.service._syncFile({
          driveFileId: 'f1',
          fileName: 'comic.cbz',
          drivePath: 'Comics/comic.cbz',
          vaultPath: '/Comics/comic.cbz',
          size: 10,
          modifiedTime: '2026-12-20T00:00:00Z',
          md5Checksum: 'same_md5',
        }),
        /expected same_md5, got corrupt_md5/,
      );

      assert.equal(harness.getFileCalls(), 1);
      assert.equal(harness.downloadCalls.length, 1);
      assert.equal(harness.errors.length, 1);
    } finally {
      harness.cleanup();
    }
  });
});
