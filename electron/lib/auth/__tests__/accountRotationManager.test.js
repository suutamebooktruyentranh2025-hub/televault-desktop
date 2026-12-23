const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AccountRotationManager } = require('../accountRotationManager');

describe('AccountRotationManager', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rot-mgr-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists config and reloads across instances', () => {
    const mgr1 = new AccountRotationManager(tmpDir);
    mgr1.setConfig({
      smartPacingEnabled: true,
      autoRotateEnabled: true,
      dailyBudgetGb: 200,
      slowSpeedKbps: 300,
      cooldownMinutes: 120,
    });

    const mgr2 = new AccountRotationManager(tmpDir);
    assert.deepEqual(mgr2.getConfig(), {
      smartPacingEnabled: true,
      autoRotateEnabled: true,
      dailyBudgetGb: 200,
      slowSpeedKbps: 300,
      cooldownMinutes: 120,
    });
  });

  it('tracks rolling 24h uploaded bytes per account and prunes stale buckets', () => {
    const mgr = new AccountRotationManager(tmpDir);
    const hourMs = 60 * 60 * 1000;
    const t0 = 1000 * hourMs;
    const gb = 1024 * 1024 * 1024;

    mgr.recordUploadedBytes('acc-1', 60 * gb, t0);
    mgr.recordUploadedBytes('acc-1', 40 * gb, t0 + 2 * hourMs);
    assert.equal(mgr.getBytes24h('acc-1', t0 + 3 * hourMs), 100 * gb);

    // 25 hours after t0: first 60 GB bucket expires, second 40 GB bucket remains
    assert.equal(mgr.getBytes24h('acc-1', t0 + 25 * hourMs), 40 * gb);

    // Persisted reload preserves recent bucket
    const reloaded = new AccountRotationManager(tmpDir);
    assert.equal(reloaded.getBytes24h('acc-1', t0 + 25 * hourMs), 40 * gb);
  });

  it('pickNextAccount returns null for personal vault (no targetChatId)', () => {
    const mgr = new AccountRotationManager(tmpDir);
    mgr.recordWritableVaults('acc-1', [-1001]);
    mgr.recordWritableVaults('acc-2', [-1001]);

    assert.equal(
      mgr.pickNextAccount({
        activeAccountId: 'acc-1',
        targetChatId: null,
        allAccountIds: ['acc-1', 'acc-2'],
      }),
      null,
    );
  });

  it('picks eligible alternate writable account with lowest 24h bytes, skipping cooldown and over-budget accounts', () => {
    const mgr = new AccountRotationManager(tmpDir);
    const now = 5_000_000_000;
    const gb = 1024 * 1024 * 1024;

    mgr.setConfig({ autoRotateEnabled: true, dailyBudgetGb: 150, cooldownMinutes: 180 });
    mgr.recordWritableVaults('acc-1', [-10099]);
    mgr.recordWritableVaults('acc-2', [-10099]);
    mgr.recordWritableVaults('acc-3', [-10099]);
    mgr.recordWritableVaults('acc-4', [-10088]); // cannot write to -10099
    mgr.recordWritableVaults('acc-5', [-10099]);

    mgr.recordUploadedBytes('acc-2', 80 * gb, now);
    mgr.recordUploadedBytes('acc-3', 20 * gb, now);
    mgr.recordUploadedBytes('acc-5', 160 * gb, now); // over budget (150 GB)

    // acc-3 has lowest bytes among eligible writable accounts
    assert.equal(
      mgr.pickNextAccount({
        activeAccountId: 'acc-1',
        targetChatId: -10099,
        allAccountIds: ['acc-1', 'acc-2', 'acc-3', 'acc-4', 'acc-5'],
        now,
      }),
      'acc-3',
    );

    // Put acc-3 in cooldown -> falls back to acc-2
    mgr.markCooldown('acc-3', { reason: 'stall', now });
    assert.equal(
      mgr.pickNextAccount({
        activeAccountId: 'acc-1',
        targetChatId: -10099,
        allAccountIds: ['acc-1', 'acc-2', 'acc-3', 'acc-4', 'acc-5'],
        now,
      }),
      'acc-2',
    );

    // Clear cooldown on acc-3 -> acc-3 becomes best choice again
    mgr.clearCooldown('acc-3');
    assert.equal(
      mgr.pickNextAccount({
        activeAccountId: 'acc-1',
        targetChatId: -10099,
        allAccountIds: ['acc-1', 'acc-2', 'acc-3', 'acc-4', 'acc-5'],
        now,
      }),
      'acc-3',
    );
  });

  it('builds structured status for UI including eligibility and cooldown remaining', () => {
    const mgr = new AccountRotationManager(tmpDir);
    const now = 10_000_000_000;
    const gb = 1024 * 1024 * 1024;
    mgr.recordWritableVaults('acc-1', [-1001]);
    mgr.recordUploadedBytes('acc-1', 12 * gb, now);
    mgr.markCooldown('acc-1', { reason: 'slow', cooldownMs: 120_000, now });

    const status = mgr.getStatus({
      allAccounts: [
        { id: 'acc-1', name: 'Alice', username: 'alice' },
        { id: 'acc-2', name: 'Bob', username: '' },
      ],
      activeAccountId: 'acc-1',
      targetChatId: -1001,
      now,
    });

    assert.equal(status.accounts.length, 2);
    assert.equal(status.accounts[0].bytes24h, 12 * gb);
    assert.equal(status.accounts[0].canWriteTarget, true);
    assert.equal(status.accounts[0].cooldownRemainingSec, 120);
    assert.equal(status.accounts[0].lastThrottleReason, 'slow');
    assert.equal(status.accounts[1].canWriteTarget, false);
  });
});
