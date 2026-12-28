const { createAbortError } = require('./gdriveFloodController');

const MiB = 1024 * 1024;

function downloadLimit(size) {
  const bytes = Number(size);
  if (!(bytes > 0) || bytes > 500 * MiB) return 1;
  return bytes > 100 * MiB ? 2 : 3;
}

// One gate per sync service. Normal workers leave blocked files in SQLite.
// Direct retries have no queued row, so they wait here in arrival order.
class DownloadGate {
  active = new Set();
  pending = new Set();
  waiters = new Set();

  canStart(size) {
    return !this.pending.size && this._fits(downloadLimit(size));
  }

  _fits(limit) {
    if (this.active.size >= limit) return false;
    for (const request of this.active) {
      if (this.active.size >= request.limit) return false;
    }
    return true;
  }

  waitForChange(signal) {
    return new Promise(resolve => {
      const wake = () => {
        this.waiters.delete(wake);
        signal?.removeEventListener('abort', wake);
        resolve();
      };
      if (signal?.aborted) return wake();
      this.waiters.add(wake);
      signal?.addEventListener('abort', wake, { once: true });
    });
  }

  notifyChange() {
    for (const wake of this.waiters) wake();
  }

  async run(size, signal, download) {
    const request = { limit: downloadLimit(size) };
    this.pending.add(request);
    try {
      // Reserve synchronously before the next worker can claim a row.
      while (this.pending.values().next().value !== request || !this._fits(request.limit)) {
        if (signal?.aborted) throw createAbortError();
        await this.waitForChange(signal);
      }
      if (signal?.aborted) throw createAbortError();
      this.pending.delete(request);
      this.active.add(request);
      return await download();
    } finally {
      this.pending.delete(request);
      this.active.delete(request);
      // Let the worker's promise handlers apply throttle and flood responses
      // before waking other workers to claim the next files.
      process.nextTick(() => this.notifyChange());
    }
  }
}

module.exports = { DownloadGate };
