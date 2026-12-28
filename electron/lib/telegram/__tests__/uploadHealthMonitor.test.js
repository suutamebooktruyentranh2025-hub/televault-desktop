const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { UploadHealthMonitor } = require('../uploadHealthMonitor');

describe('UploadHealthMonitor', () => {
  it('escalates cooldown on consecutive stalls and drops recommended concurrency to 1', () => {
    let now = 1_000_000;
    const monitor = new UploadHealthMonitor({ now: () => now });

    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 3);

    const cd1 = monitor.recordStall({ now });
    assert.equal(cd1, 60_000);
    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 1);
    assert.equal(monitor.isThrottled({ now }).throttled, true);
    assert.equal(monitor.isThrottled({ now }).reason, 'stall');

    now += 65_000;
    const cd2 = monitor.recordStall({ now });
    assert.equal(cd2, 300_000);

    now += 305_000;
    const cd3 = monitor.recordStall({ now });
    assert.equal(cd3, 900_000);

    const snap = monitor.getSnapshot(now);
    assert.equal(snap.consecutiveStalls, 3);
    assert.equal(snap.degraded, true);
    assert.equal(snap.cooldownUntil, now + 900_000);
  });

  it('recovers concurrency back to base after 3 consecutive clean uploads', () => {
    let now = 2_000_000;
    const monitor = new UploadHealthMonitor({ now: () => now });

    monitor.recordStall({ now });
    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 1);

    now += 70_000;
    monitor.recordSuccess({ bytes: 10 * 1024 * 1024, now });
    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 1);

    now += 5_000;
    monitor.recordSuccess({ bytes: 10 * 1024 * 1024, now });
    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 1);

    now += 5_000;
    monitor.recordSuccess({ bytes: 10 * 1024 * 1024, now });
    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 3);
    assert.equal(monitor.getSnapshot(now).degraded, false);
    assert.equal(monitor.getSnapshot(now).consecutiveStalls, 0);
  });

  it('detects sustained low speed on files >= 5 MB without false positives on brief dips or small files', () => {
    let now = 5_000_000;
    const monitor = new UploadHealthMonitor({
      now: () => now,
      slowSpeedBps: 250 * 1024,
      slowDurationMs: 60_000,
    });

    // Small file (< 5 MB) should not trigger slow detection even if slow
    monitor.recordProgress({ totalBytes: 1 * 1024 * 1024, speedBps: 50 * 1024, now });
    now += 70_000;
    monitor.recordProgress({ totalBytes: 1 * 1024 * 1024, speedBps: 50 * 1024, now });
    assert.equal(monitor.isThrottled({ now }).throttled, false);

    // Brief dip (< 60s) on large file recovers when speed rises
    const big = 50 * 1024 * 1024;
    monitor.recordProgress({ totalBytes: big, speedBps: 100 * 1024, now });
    now += 30_000;
    monitor.recordProgress({ totalBytes: big, speedBps: 100 * 1024, now });
    assert.equal(monitor.isThrottled({ now }).throttled, false);

    now += 5_000;
    monitor.recordProgress({ totalBytes: big, speedBps: 2 * 1024 * 1024, now });
    assert.equal(monitor.isThrottled({ now }).throttled, false);

    // Sustained slow speed >= 60s triggers slow throttle
    now += 5_000;
    monitor.recordProgress({ totalBytes: big, speedBps: 120 * 1024, now });
    now += 61_000;
    monitor.recordProgress({ totalBytes: big, speedBps: 100 * 1024, now });

    const check = monitor.isThrottled({ now });
    assert.equal(check.throttled, true);
    assert.equal(check.reason, 'slow');
    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 1);
  });

  it('scales inter-file pacing for large files and degraded state', () => {
    let now = 3_000_000;
    const monitor = new UploadHealthMonitor({ now: () => now });

    assert.equal(monitor.getInterFilePacingMs({ fileSizeBytes: 20 * 1024 * 1024 }), 1500);
    assert.equal(monitor.getInterFilePacingMs({ fileSizeBytes: 150 * 1024 * 1024 }), 3000);

    monitor.recordStall({ now });
    assert.equal(monitor.getInterFilePacingMs({ fileSizeBytes: 20 * 1024 * 1024 }), 5000);
  });

  it('flags budget throttle when rolling 24h bytes meet or exceed dailyBudgetBytes', () => {
    let now = 10_000_000;
    const monitor = new UploadHealthMonitor({ now: () => now });
    const gb = 1024 * 1024 * 1024;

    monitor.recordSuccess({ bytes: 60 * gb, now });
    assert.equal(monitor.isThrottled({ dailyBudgetBytes: 100 * gb, now }).throttled, false);

    now += 10_000;
    monitor.recordSuccess({ bytes: 50 * gb, now });
    const check = monitor.isThrottled({ dailyBudgetBytes: 100 * gb, now });
    assert.equal(check.throttled, true);
    assert.equal(check.reason, 'budget');

    // Prunes entries older than 24h
    now += 24 * 60 * 60 * 1000 + 1000;
    assert.equal(monitor.getSnapshot(now).rollingBytes24h, 0);
    assert.equal(monitor.isThrottled({ dailyBudgetBytes: 100 * gb, now }).throttled, false);
  });

  it('respects smartPacingEnabled=false by keeping base concurrency and disabling stall cooldown', () => {
    const now = 4_000_000;
    const monitor = new UploadHealthMonitor({ now: () => now, smartPacingEnabled: false });

    assert.equal(monitor.recordStall({ now }), 0);
    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 3);
    assert.equal(monitor.getInterFilePacingMs({ fileSizeBytes: 200 * 1024 * 1024 }), 1500);
  });

  it('TransferQueue defers uploadGate on stall and allows preferBotPool uploads to bypass main user gate', async () => {
    const { TransferQueue, TransferTask } = require('../../transfer/transferQueue');

    const deferred = [];
    let mainGateWaits = 0;
    const fakeGate = {
      defer: (sec) => deferred.push(sec),
      wait: async () => { mainGateWaits += 1; },
    };
    const throttles = [];
    const monitor = new UploadHealthMonitor();
    const queue = new TransferQueue({
      uploadGate: fakeGate,
      healthMonitor: monitor,
      onThrottleDetected: (ev) => throttles.push(ev.reason),
      maxAttempts: 2,
      pacingMs: 0,
      sleep: async () => {},
    });

    let calls = 0;
    const stallTask = new TransferTask({
      id: 't1',
      kind: 'upload',
      label: 'big.cbz',
      totalBytes: 20 * 1024 * 1024,
      run: async () => {
        calls += 1;
        if (calls === 1) {
          const err = new Error('Upload stalled — no progress for 120s');
          err.isUploadStall = true;
          throw err;
        }
      },
    });
    await queue.add(stallTask);
    assert.equal(deferred.length, 1);
    assert.equal(deferred[0], 60);
    assert.deepEqual(throttles, ['stall']);
    assert.equal(mainGateWaits, 2);

    const botTask = new TransferTask({
      id: 't2',
      kind: 'upload',
      label: 'bot.cbz',
      totalBytes: 1024,
      metadata: { preferBotPool: true },
      run: async () => {},
    });
    await queue.add(botTask);
    // preferBotPool skips waiting on the main user account uploadGate
    assert.equal(mainGateWaits, 2);
  });

  it('TransferQueue runs preferBotPool uploads in parallel even when main user healthMonitor is degraded', async () => {
    const { TransferQueue, TransferTask } = require('../../transfer/transferQueue');

    const monitor = new UploadHealthMonitor();
    monitor.recordStall();
    assert.equal(monitor.getRecommendedConcurrency({ baseConcurrency: 3 }), 1);

    const queue = new TransferQueue({
      healthMonitor: monitor,
      maxConcurrent: 3,
      pacingMs: 0,
      sleep: async () => {},
    });

    let active = 0;
    let peak = 0;
    const makeBotTask = (id) => new TransferTask({
      id,
      kind: 'upload',
      label: `${id}.cbz`,
      totalBytes: 1024,
      metadata: { preferBotPool: true },
      run: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 20));
        active -= 1;
      },
    });

    await Promise.all([
      queue.add(makeBotTask('b1')),
      queue.add(makeBotTask('b2')),
    ]);
    assert.equal(peak, 2);
  });

  it('TransferQueue isolates preferBotPool uploads from main healthMonitor and inter-file pacing sleep', async () => {
    const { TransferQueue, TransferTask } = require('../../transfer/transferQueue');

    const monitor = new UploadHealthMonitor();
    const sleeps = [];
    const queue = new TransferQueue({
      healthMonitor: monitor,
      maxConcurrent: 2,
      pacingMs: 1500,
      sleep: async (ms) => { sleeps.push(ms); },
    });

    const botTask = new TransferTask({
      id: 'bot-slow',
      kind: 'upload',
      label: 'slow-bot.cbz',
      totalBytes: 10 * 1024 * 1024,
      metadata: { preferBotPool: true },
      run: async (report) => {
        report(0.5);
        report(1);
      },
    });

    await queue.add(botTask);
    assert.equal(sleeps.length, 0);
    assert.equal(monitor.getRollingBytes24h(), 0);
    assert.equal(monitor.getSnapshot().degraded, false);
  });
});
