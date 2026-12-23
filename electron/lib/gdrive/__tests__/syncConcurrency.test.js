const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { SyncThrottleController } = require('../syncThrottleController');
const { downloaderMethods } = require('../gdriveFileDownloader');

describe('SyncThrottleController dynamic concurrency', () => {
  it('supports initialConcurrency and setMaxConcurrency with boostTo', () => {
    const ctrl = new SyncThrottleController({
      minConcurrency: 1,
      maxConcurrency: 3,
      initialConcurrency: 3,
    });
    assert.equal(ctrl.getConcurrency(), 3);

    ctrl.setMaxConcurrency(5, { boostTo: 4 });
    assert.equal(ctrl.getConcurrency(), 4);

    // Clamps current concurrency down if max drops below current
    ctrl.setMaxConcurrency(2);
    assert.equal(ctrl.getConcurrency(), 2);
  });

  it('defaults to minConcurrency when initialConcurrency is omitted', () => {
    const ctrl = new SyncThrottleController({ minConcurrency: 1, maxConcurrency: 3 });
    assert.equal(ctrl.getConcurrency(), 1);
  });
});

describe('gdriveFileDownloader uploaderLabel propagation', () => {
  it('exposes uploaderLabel in activeTasks during upload and clears it on download', () => {
    const svc = Object.assign(
      {
        _activeWorkersMap: new Map([
          ['w1', {
            workerId: 'w1',
            driveFileId: 'f1',
            fileName: 'a.cbz',
            size: 1000,
            drivePath: '/a.cbz',
            vaultPath: '/a.cbz',
            phase: 'download',
            progress: 0,
            downloadProgress: 0,
            uploadProgress: 0,
            speedBps: 0,
            startedAt: Date.now(),
          }],
        ]),
        _lastProgressNotifyAt: 0,
        _now: () => Date.now(),
        onProgress: () => {},
      },
      downloaderMethods,
    );

    svc._noteUploadProgress(0.4, 2048, 'w1', '@linh_vault_bot', 'bot');
    let snap = svc.getProgressSnapshot();
    assert.equal(snap.activeTasks[0].uploaderLabel, '@linh_vault_bot');
    assert.equal(snap.activeTasks[0].uploaderType, 'bot');

    svc._noteDownloadProgress(0.1, 1000, 'w1');
    snap = svc.getProgressSnapshot();
    assert.equal(snap.activeTasks[0].uploaderLabel, null);
    assert.equal(snap.activeTasks[0].uploaderType, null);
  });

  it('bypasses main account flood wait when BotUploadPool has an available bot', () => {
    const now = 10_000;
    let botAvailable = true;
    const svc = Object.assign(
      {},
      downloaderMethods,
      {
        _telegramFloodUntil: now + 120_000,
        _now: () => now,
        vault: {
          chatId: -1004310533766,
          queue: { uploadGate: { until: now + 120_000 } },
          botUploadPool: { hasAvailableBot: () => botAvailable },
        },
      },
    );

    assert.equal(svc._telegramFloodRemainingMs(), 0);

    botAvailable = false;
    assert.equal(svc._telegramFloodRemainingMs(), 120_000);
  });
});
