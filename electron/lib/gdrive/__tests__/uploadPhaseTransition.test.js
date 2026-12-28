const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { uploaderMethods } = require('../gdriveFileUploader');
const { downloaderMethods } = require('../gdriveFileDownloader');

describe('GDrive upload phase transition and speed reporting', () => {
  it('transitions worker to upload immediately when sha256 is already computed and reads speed from speedTracker', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdrive-upload-phase-'));
    const tempFile = path.join(tmpDir, 'file.bin');
    fs.writeFileSync(tempFile, 'hello world');

    let progressListener = null;
    let resolveUpload;
    const uploadDone = new Promise((resolve) => {
      resolveUpload = resolve;
    });

    const workerId = 'gdrive-worker-1';
    const service = {
      ...downloaderMethods,
      ...uploaderMethods,
      _lastProgressNotifyAt: 0,
      _activeWorkersMap: new Map([
        [workerId, {
          workerId,
          driveFileId: 'drv-1',
          fileName: 'file.bin',
          size: 11,
          drivePath: 'Books/file.bin',
          vaultPath: '/GDrive/Books/file.bin',
          phase: 'download',
          progress: 1,
          downloadProgress: 1,
          uploadProgress: 0,
          speedBps: 500_000,
          startedAt: Date.now(),
        }],
      ]),
      api: {
        downloadFile: async (_id, _name, _dir, _onProgress, opts) => {
          // Simulate single-pass download hash already populated
          opts.resultHolder.sha256 = 'abc123';
          return tempFile;
        },
      },
      db: {
        gdriveStateGet: (_k, def) => def ?? '',
        gdriveManifestGet: () => null,
        gdriveManifestUpsert: () => {},
        gdriveSyncErrorRemove: () => {},
      },
      vault: {
        enqueueUpload: async () => ({
          skipped: false,
          task: {
            id: 'up:1',
            status: 'queued',
            metadata: { uploaderLabel: '@bot_1', uploaderType: 'bot' },
            speedTracker: {
              getSnapshot: () => ({ speedBps: 1_234_567 }),
            },
            onProgress: (fn) => {
              progressListener = fn;
              return () => {
                progressListener = null;
              };
            },
          },
          done: uploadDone,
        }),
      },
      onChange: () => {},
      onProgress: () => {},
      _awaitTelegramFloodClear: async () => {},
      _getVaultEntriesAtPath: () => [],
      _vaultEntries: () => [],
      _assertSubscriptionExists: () => {},
      _shouldSyncFile: () => true,
    };

    try {
      const syncPromise = service._syncFile({
        driveFileId: 'drv-1',
        fileName: 'file.bin',
        drivePath: 'Books/file.bin',
        vaultPath: '/GDrive/Books/file.bin',
        size: 11,
        modifiedTime: '2026-12-28T00:00:00.000Z',
        md5Checksum: null,
      }, new AbortController().signal, workerId);

      // Give microtasks a chance to enqueueUpload and register listener
      await new Promise((r) => setTimeout(r, 20));

      const workerBeforeProgress = service._activeWorkersMap.get(workerId);
      assert.equal(workerBeforeProgress.phase, 'upload');
      assert.equal(workerBeforeProgress.downloadProgress, 1);
      assert.equal(workerBeforeProgress.uploadProgress, 0);
      assert.equal(workerBeforeProgress.speedBps, 0);
      assert.equal(workerBeforeProgress.uploaderLabel, '@bot_1');
      assert.equal(workerBeforeProgress.uploaderType, 'bot');

      assert.equal(typeof progressListener, 'function');
      progressListener(0.4);

      const workerAfterProgress = service._activeWorkersMap.get(workerId);
      assert.equal(workerAfterProgress.phase, 'upload');
      assert.equal(workerAfterProgress.uploadProgress, 0.4);
      assert.equal(workerAfterProgress.speedBps, 1_234_567);

      resolveUpload();
      await syncPromise;
    } finally {
      resolveUpload();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
