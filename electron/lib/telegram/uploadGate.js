const { setTimeout: delay } = require('node:timers/promises');

// One per Telegram client, including all shared vaults and multipart sends.
class UploadGate {
  constructor({ now = Date.now, sleep = delay, until = 0, onWait = () => {} } = {}) {
    this.now = now;
    this.sleep = sleep;
    this.onWait = onWait;
    this.until = until;
    this.nextSend = 0;
  }

  defer(seconds) {
    const until = this.now() + (seconds + 2) * 1000;
    if (until <= this.until) return;
    this.until = until;
    this.onWait(until);
  }

  async wait(signal, sending = false) {
    for (;;) {
      signal?.throwIfAborted();
      const now = this.now();
      const remaining = Math.max(this.until, sending ? this.nextSend : 0) - now;
      if (remaining <= 0) {
        if (sending) this.nextSend = now + 1500;
        return;
      }
      // Recheck after waking in case a parallel request extended the deadline.
      await this.sleep(Math.min(remaining, 2147483647), undefined, { signal });
    }
  }
}

module.exports = { UploadGate };
