const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_SLOW_CHECK_BYTES = 5 * 1024 * 1024; // 5 MB
const LARGE_FILE_BYTES = 100 * 1024 * 1024; // 100 MB
const STALL_COOLDOWN_SCHEDULE_MS = [60_000, 300_000, 900_000];
const RECOVERY_STREAK_REQUIRED = 3;

class UploadHealthMonitor {
  /**
   * @param {{
   *   now?: () => number,
   *   smartPacingEnabled?: boolean,
   *   slowSpeedBps?: number,
   *   slowDurationMs?: number,
   *   basePacingMs?: number,
   *   largeFilePacingMs?: number,
   *   degradedPacingMs?: number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this._now = opts.now || Date.now;
    this.smartPacingEnabled = opts.smartPacingEnabled !== false;
    this.slowSpeedBps = Number(opts.slowSpeedBps) > 0 ? Number(opts.slowSpeedBps) : 250 * 1024;
    this.slowDurationMs = Number(opts.slowDurationMs) > 0 ? Number(opts.slowDurationMs) : 60_000;
    this.basePacingMs = opts.basePacingMs ?? 1500;
    this.largeFilePacingMs = opts.largeFilePacingMs ?? 3000;
    this.degradedPacingMs = opts.degradedPacingMs ?? 5000;

    this._degraded = false;
    this._consecutiveStalls = 0;
    this._cleanStreak = 0;
    this._cooldownUntil = 0;
    this._slowSince = 0;
    this._slowDetected = false;
    this._lastFloodAt = 0;
    /** @type {Array<{ ts: number, bytes: number }>} */
    this._uploadEvents = [];
  }

  updateConfig({ smartPacingEnabled, slowSpeedBps, slowDurationMs } = {}) {
    if (typeof smartPacingEnabled === 'boolean') {
      this.smartPacingEnabled = smartPacingEnabled;
    }
    if (Number.isFinite(Number(slowSpeedBps)) && Number(slowSpeedBps) > 0) {
      this.slowSpeedBps = Number(slowSpeedBps);
    }
    if (Number.isFinite(Number(slowDurationMs)) && Number(slowDurationMs) > 0) {
      this.slowDurationMs = Number(slowDurationMs);
    }
  }

  _pruneOldUploads(now) {
    const cutoff = now - DAY_MS;
    if (this._uploadEvents.length === 0) return;
    let firstValid = 0;
    while (firstValid < this._uploadEvents.length && this._uploadEvents[firstValid].ts < cutoff) {
      firstValid += 1;
    }
    if (firstValid > 0) {
      this._uploadEvents.splice(0, firstValid);
    }
  }

  getRollingBytes24h(now = this._now()) {
    this._pruneOldUploads(now);
    let total = 0;
    for (const ev of this._uploadEvents) {
      total += ev.bytes;
    }
    return total;
  }

  recordProgress({ totalBytes = 0, speedBps = 0, now = this._now() } = {}) {
    if (Number(totalBytes) < MIN_SLOW_CHECK_BYTES) {
      this._slowSince = 0;
      return;
    }
    const speed = Number(speedBps) || 0;
    if (speed <= 0) return;

    if (speed < this.slowSpeedBps) {
      if (!this._slowSince) {
        this._slowSince = now;
      } else if (now - this._slowSince >= this.slowDurationMs) {
        this._slowDetected = true;
        this._degraded = true;
        this._cleanStreak = 0;
      }
    } else {
      this._slowSince = 0;
      this._slowDetected = false;
    }
  }

  recordSuccess({ bytes = 0, now = this._now() } = {}) {
    const safeBytes = Math.max(0, Number(bytes) || 0);
    if (safeBytes > 0) {
      this._uploadEvents.push({ ts: now, bytes: safeBytes });
      this._pruneOldUploads(now);
    }
    this._consecutiveStalls = 0;
    this._slowSince = 0;
    this._slowDetected = false;
    if (this._degraded) {
      this._cleanStreak += 1;
      if (this._cleanStreak >= RECOVERY_STREAK_REQUIRED) {
        this._degraded = false;
        this._cleanStreak = 0;
      }
    }
  }

  recordStall({ now = this._now() } = {}) {
    this._consecutiveStalls += 1;
    this._cleanStreak = 0;
    this._degraded = true;
    this._slowSince = 0;

    if (!this.smartPacingEnabled) {
      return 0;
    }
    const idx = Math.min(this._consecutiveStalls - 1, STALL_COOLDOWN_SCHEDULE_MS.length - 1);
    const cooldownMs = STALL_COOLDOWN_SCHEDULE_MS[idx];
    this._cooldownUntil = Math.max(this._cooldownUntil, now + cooldownMs);
    return cooldownMs;
  }

  recordFloodWait({ waitSec = 0, now = this._now() } = {}) {
    this._degraded = true;
    this._cleanStreak = 0;
    this._lastFloodAt = now;
    const ms = Math.max(0, Number(waitSec) || 0) * 1000;
    if (ms > 0) {
      this._cooldownUntil = Math.max(this._cooldownUntil, now + ms);
    }
  }

  getRecommendedConcurrency({ baseConcurrency = 2 } = {}) {
    const base = Math.max(1, Number(baseConcurrency) || 1);
    if (!this.smartPacingEnabled) return base;
    if (this._degraded || this._slowDetected || this._consecutiveStalls > 0) {
      return 1;
    }
    return base;
  }

  getInterFilePacingMs({ fileSizeBytes = 0 } = {}) {
    if (!this.smartPacingEnabled) return this.basePacingMs;
    if (this._degraded || this._slowDetected) return this.degradedPacingMs;
    if (Number(fileSizeBytes) >= LARGE_FILE_BYTES) return this.largeFilePacingMs;
    return this.basePacingMs;
  }

  isThrottled({ dailyBudgetBytes = 0, now = this._now() } = {}) {
    if (this._consecutiveStalls > 0) {
      return { throttled: true, reason: 'stall' };
    }
    if (this._slowDetected) {
      return { throttled: true, reason: 'slow' };
    }
    const budget = Number(dailyBudgetBytes) || 0;
    if (budget > 0 && this.getRollingBytes24h(now) >= budget) {
      return { throttled: true, reason: 'budget' };
    }
    if (this._cooldownUntil > now && this._lastFloodAt > 0) {
      return { throttled: true, reason: 'flood' };
    }
    return { throttled: false, reason: null };
  }

  reset() {
    this._degraded = false;
    this._consecutiveStalls = 0;
    this._cleanStreak = 0;
    this._cooldownUntil = 0;
    this._slowSince = 0;
    this._slowDetected = false;
    this._lastFloodAt = 0;
  }

  getSnapshot(now = this._now(), baseConcurrency = 2) {
    return {
      smartPacingEnabled: this.smartPacingEnabled,
      degraded: this._degraded,
      consecutiveStalls: this._consecutiveStalls,
      slowDetected: this._slowDetected,
      rollingBytes24h: this.getRollingBytes24h(now),
      cooldownUntil: this._cooldownUntil > now ? this._cooldownUntil : 0,
      cooldownRemainingSec: this._cooldownUntil > now ? Math.ceil((this._cooldownUntil - now) / 1000) : 0,
      recommendedConcurrency: this.getRecommendedConcurrency({ baseConcurrency }),
    };
  }
}

module.exports = {
  UploadHealthMonitor,
  STALL_COOLDOWN_SCHEDULE_MS,
  MIN_SLOW_CHECK_BYTES,
  LARGE_FILE_BYTES,
};
