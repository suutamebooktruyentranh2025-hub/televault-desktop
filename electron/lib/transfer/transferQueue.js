const { createSpeedTracker } = require('./transferMetrics');
const { parseFloodWaitSeconds } = require('../telegram/floodRetry');

class TransferTask {
  /**
   * @param {{ id: string, kind: string, label: string, run: (report: (f: number) => void, signal?: AbortSignal) => Promise<void> }} opts
   */
  constructor({ id, kind, label, run, localPath, destPath, messageId, totalBytes, persistId, metadata }) {
    this.id = id;
    this.kind = kind;
    this.label = label;
    this.run = run;
    this.localPath = localPath ?? null;
    this.destPath = destPath ?? null;
    this.messageId = messageId ?? null;
    this.totalBytes = totalBytes ?? null;
    this.persistId = persistId ?? null;
    this.metadata = metadata ?? null;
    this.status = 'queued';
    this.phase = 'queued';
    this.error = null;
    this.lastProgress = 0;
    this.abortController = new AbortController();
    this.speedTracker = createSpeedTracker();
    /** @type {Set<(f: number) => void>} */
    this._listeners = new Set();
  }

  /** @param {(f: number) => void} fn */
  onProgress(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  /** @param {number} f */
  _report(f) {
    this.lastProgress = f;
    if (this.totalBytes != null) {
      this.speedTracker.update(f, this.totalBytes);
    }
    for (const fn of this._listeners) fn(f);
  }
}

const MAX_CONCURRENT_HARD_CAP = 20;

class TransferQueue {
  /**
   * @param {{
   *   uploadGate?: import('../telegram/uploadGate').UploadGate,
   *   maxConcurrent?: number,
   *   baseBackoffMs?: number,
   *   maxAttempts?: number,
   *   onChange?: () => void,
   *   sleep?: (ms: number) => Promise<void>,
   * }} [opts]
   */
  constructor(opts = {}) {
    this.uploadGate = opts.uploadGate;
    this.healthMonitor = opts.healthMonitor || null;
    this.onUploadSuccess = opts.onUploadSuccess || null;
    this.onThrottleDetected = opts.onThrottleDetected || null;
    this.maxConcurrent = opts.maxConcurrent ?? 2;
    this.baseBackoffMs = opts.baseBackoffMs ?? 2000;
    this.maxAttempts = opts.maxAttempts ?? 3;
    this.onChange = opts.onChange || (() => {});
    this.onStatusChange = opts.onStatusChange || null;
    this._statusListeners = new Set();
    this.isPaused = false;
    this.pausedForFlood = false;
    this.pacingMs = opts.pacingMs ?? 1500;
    this._sleep = opts.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    /** @type {TransferTask[]} */
    this.tasks = [];
    /** @type {Array<[TransferTask, (value?: void) => void, (reason?: unknown) => void]>} */
    this._waiting = [];
    this._running = 0;
    this._lastProgressNotifyAt = 0;
  }

  _touchProgressNotify() {
    const now = Date.now();
    if (now - this._lastProgressNotifyAt >= 200) {
      this._lastProgressNotifyAt = now;
      this.onChange();
    }
  }

  setMaxConcurrent(n) {
    const parsed = Math.floor(Number(n) || 1);
    this.maxConcurrent = Math.max(1, Math.min(MAX_CONCURRENT_HARD_CAP, parsed));
    this._pump();
  }

  pause() {
    if (this.isPaused) return;
    this.isPaused = true;
    this.onChange();
  }

  resume() {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.pausedForFlood = false;
    this.onChange();
    this._pump();
  }

  /** @param {TransferTask} task */
  add(task) {
    return new Promise((resolve, reject) => {
      this.tasks.push(task);
      this._waiting.push([task, resolve, reject]);
      this.onChange();
      this._pump();
    });
  }

  restorePaused(task) {
    if (task.status === 'queued') task.status = 'paused';
    this.tasks.push(task);
    this.onChange();
  }

  removeTask(taskId) {
    this.tasks = this.tasks.filter((t) => t.id !== taskId);
    this.onChange();
  }

  /**
   * Reorder waiting (non-running) tasks matching `kind` (or all if null)
   * in both `this._waiting` and `this.tasks`.
   * @param {string[]} orderedTaskIds
   * @param {string | null} [kind]
   */
  reorderWaiting(orderedTaskIds, kind = null) {
    if (!Array.isArray(orderedTaskIds) || orderedTaskIds.length === 0) return;
    const rank = new Map();
    orderedTaskIds.forEach((id, idx) => {
      if (id && !rank.has(id)) rank.set(id, idx);
    });
    const matchesKind = (task) => !kind || task?.kind === kind;

    // 1. Reorder matching entries inside this._waiting while leaving other-kind slots intact
    const waitingPositions = [];
    const matchingWaiting = [];
    for (let i = 0; i < this._waiting.length; i += 1) {
      if (matchesKind(this._waiting[i][0])) {
        waitingPositions.push(i);
        matchingWaiting.push(this._waiting[i]);
      }
    }
    if (matchingWaiting.length > 1) {
      matchingWaiting.sort((a, b) => {
        const ra = rank.has(a[0].id) ? rank.get(a[0].id) : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b[0].id) ? rank.get(b[0].id) : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
      for (let k = 0; k < waitingPositions.length; k += 1) {
        this._waiting[waitingPositions[k]] = matchingWaiting[k];
      }
    }

    // 2. Reorder matching non-running (queued/paused) entries inside this.tasks
    const taskPositions = [];
    const matchingTasks = [];
    for (let i = 0; i < this.tasks.length; i += 1) {
      const t = this.tasks[i];
      if (matchesKind(t) && (t.status === 'queued' || t.status === 'paused')) {
        taskPositions.push(i);
        matchingTasks.push(t);
      }
    }
    if (matchingTasks.length > 1) {
      matchingTasks.sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
      for (let k = 0; k < taskPositions.length; k += 1) {
        this.tasks[taskPositions[k]] = matchingTasks[k];
      }
    }

    this.onChange();
  }

  /**
   * Sort waiting (non-running) tasks matching `kind` (or all if null) by `name` or `size`.
   * @param {{ field?: 'name' | 'size', direction?: 'asc' | 'desc', kind?: string | null }} [opts]
   */
  sortWaiting({ field = 'name', direction = 'asc', kind = null } = {}) {
    const sortField = field === 'size' ? 'size' : 'name';
    const dir = direction === 'desc' ? -1 : 1;
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const matchesKind = (task) => !kind || task?.kind === kind;

    const candidates = this.tasks.filter(
      (t) => matchesKind(t) && (t.status === 'queued' || t.status === 'paused'),
    );
    if (candidates.length <= 1) return;

    candidates.sort((a, b) => {
      if (sortField === 'size') {
        const diff = (Number(a.totalBytes) || 0) - (Number(b.totalBytes) || 0);
        if (diff !== 0) return diff * dir;
        return collator.compare(String(a.label || ''), String(b.label || ''));
      }
      return collator.compare(String(a.label || ''), String(b.label || '')) * dir;
    });

    this.reorderWaiting(candidates.map((t) => t.id), kind);
  }

  startTask(task) {
    if (task.status === 'paused' || task.status === 'failed') {
      task.error = null;
      task.lastProgress = 0;
      task.phase = 'queued';
      task.speedTracker.reset();
      task.abortController = new AbortController();
      task.status = 'queued';
    }
    if (task.status !== 'queued') return Promise.resolve();
    const done = new Promise((resolve, reject) => {
      this._waiting.push([task, resolve, reject]);
      this._notify(task);
      this._pump();
    });
    done.catch(() => {});
    task._donePromise = done;
    return done;
  }

  /** @param {TransferTask} task @param {(value?: void) => void} resolve @param {(reason?: unknown) => void} reject */
  _settle(task, resolve, reject) {
    if (task.status === 'failed') {
      reject(task.error || new Error('Transfer failed'));
      return;
    }
    if (task.status === 'cancelled') {
      const cancelled = new Error('Transfer cancelled');
      cancelled.name = 'AbortError';
      reject(cancelled);
      return;
    }
    resolve();
  }

  addStatusListener(fn) {
    if (typeof fn !== 'function') return () => {};
    this._statusListeners.add(fn);
    return () => this._statusListeners.delete(fn);
  }

  _notify(task) {
    this.onChange();
    if (this.onStatusChange) this.onStatusChange(task);
    for (const fn of this._statusListeners) fn(task);
  }

  cancel(taskId) {
    const waitingIdx = this._waiting.findIndex(([task]) => task.id === taskId && task.status === 'queued');
    if (waitingIdx !== -1) {
      const [task, , reject] = this._waiting.splice(waitingIdx, 1)[0];
      task.status = 'cancelled';
      this._notify(task);
      reject?.(new Error('Transfer cancelled'));
      return true;
    }
    const task = this.tasks.find(
      (t) => t.id === taskId && (t.status === 'running' || t.status === 'paused'),
    );
    if (task) {
      const wasRunning = task.status === 'running';
      const wasPaused = task.status === 'paused';
      task.status = 'cancelled';
      if (wasRunning) {
        task.abortController.abort();
      }
      this._notify(task);
      if (wasPaused) {
        task._rejectOnCancel?.();
      }
      return true;
    }
    return false;
  }

  cancelAll() {
    const activeIds = this.tasks
      .filter((t) => t.status === 'queued' || t.status === 'running' || t.status === 'paused')
      .map((t) => t.id);
    for (const id of activeIds) {
      this.cancel(id);
    }
    return activeIds.length;
  }

  pauseTask(taskId) {
    const waitingIdx = this._waiting.findIndex(([task]) => task.id === taskId && task.status === 'queued');
    if (waitingIdx !== -1) {
      const [task] = this._waiting.splice(waitingIdx, 1)[0];
      task.status = 'paused';
      this._notify(task);
      return true;
    }
    const runningTask = this.tasks.find((t) => t.id === taskId && t.status === 'running');
    if (runningTask) {
      runningTask.status = 'paused';
      runningTask.abortController.abort();
      this._notify(runningTask);
      return true;
    }
    return false;
  }

  clearFinished() {
    this.tasks = this.tasks.filter(
      (t) => t.status !== 'done' && t.status !== 'cancelled' && t.status !== 'failed',
    );
    this.onChange();
  }

  snapshot() {
    return this.tasks.map((t) => {
      const metrics = t.speedTracker.getSnapshot();
      return {
        id: t.id,
        kind: t.kind,
        label: t.label,
        status: t.status,
        phase: t.phase,
        progress: t.lastProgress,
        error: t.error ? String(t.error.message || t.error) : null,
        metadata: t.metadata,
        bytesDone: metrics.bytesDone,
        totalBytes: t.totalBytes,
        speedBps: metrics.speedBps,
        etaSeconds: metrics.etaSeconds,
      };
    });
  }

  _effectiveMaxConcurrent(nextTask = null) {
    if (nextTask?.metadata?.preferBotPool) return this.maxConcurrent;
    if (!this.healthMonitor) return this.maxConcurrent;
    return Math.min(
      this.maxConcurrent,
      this.healthMonitor.getRecommendedConcurrency({ baseConcurrency: this.maxConcurrent }),
    );
  }

  _pump() {
    if (this.isPaused) return;
    while (this._waiting.length > 0 && this._running < this._effectiveMaxConcurrent(this._waiting[0]?.[0])) {
      if (this.isPaused) return;
      const [task, resolve, reject] = this._waiting.shift();
      if (task.status === 'cancelled') {
        this._settle(task, resolve, reject);
        continue;
      }
      this._running += 1;
      this._execute(task).finally(() => {
        this._running -= 1;
        this._settle(task, resolve, reject);
        this._notify(task);
        this._pump();
      });
    }
  }

  /** @param {TransferTask} task */
  async _execute(task) {
    const isBotPoolTask = Boolean(task.metadata?.preferBotPool);
    task.status = 'running';
    this._notify(task);
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      if (task.status === 'cancelled') return;
      try {
        if (attempt > 1) {
          task.lastProgress = 0;
          task.speedTracker.reset();
          task.abortController = new AbortController();
        }
        if (task.kind === 'upload' && this.uploadGate && !isBotPoolTask) {
          await this.uploadGate.wait(task.abortController.signal);
        }
        task.error = null;
        let slowReportedForAttempt = false;
        await task.run((f) => {
          task._report(f);
          if (task.kind === 'upload' && this.healthMonitor && !isBotPoolTask) {
            const snap = task.speedTracker.getSnapshot();
            this.healthMonitor.recordProgress({
              totalBytes: task.totalBytes || 0,
              speedBps: snap.speedBps,
            });
            const throttleState = this.healthMonitor.isThrottled();
            if (throttleState.throttled && throttleState.reason === 'slow' && !slowReportedForAttempt) {
              slowReportedForAttempt = true;
              this.onThrottleDetected?.({ reason: 'slow', task });
            }
          }
          this._touchProgressNotify();
        }, task.abortController.signal);

        if (task.status === 'cancelled' || task.status === 'paused') return;
        task.status = 'done';
        task.phase = 'done';
        if (task.kind === 'upload' && !isBotPoolTask) {
          this.healthMonitor?.recordSuccess({ bytes: task.totalBytes || 0 });
          this.onUploadSuccess?.({ bytes: task.totalBytes || 0, task });
          const effectivePacingMs = this.healthMonitor
            ? this.healthMonitor.getInterFilePacingMs({ fileSizeBytes: task.totalBytes || 0 })
            : this.pacingMs;
          if (effectivePacingMs > 0) {
            await this._sleep(effectivePacingMs);
          }
        }
        return;
      } catch (e) {
        if (task.status === 'cancelled' || task.status === 'paused') return;
        task.error = e;
        const floodWaitSec = parseFloodWaitSeconds(e);
        const isStall = Boolean(e?.isUploadStall) || /Upload stalled/i.test(String(e?.message || ''));
        if (task.kind === 'upload' && !isBotPoolTask && floodWaitSec != null) {
          this.healthMonitor?.recordFloodWait({ waitSec: floodWaitSec });
          this.onThrottleDetected?.({ reason: 'flood', waitSec: floodWaitSec, task, error: e });
        } else if (task.kind === 'upload' && !isBotPoolTask && isStall) {
          const cooldownMs = this.healthMonitor?.recordStall() ?? 0;
          if (cooldownMs > 0 && this.uploadGate) {
            this.uploadGate.defer(Math.ceil(cooldownMs / 1000));
          }
          this.onThrottleDetected?.({ reason: 'stall', cooldownMs, task, error: e });
        }
        const gated = !isBotPoolTask && floodWaitSec != null && this.uploadGate;
        if (gated) this.uploadGate.defer(floodWaitSec);
        if (attempt === this.maxAttempts || (gated && floodWaitSec > 60)) {
          task.status = 'failed';
          if (floodWaitSec != null && !isBotPoolTask) {
            this.pausedForFlood = true;
            if (gated && task.kind === 'upload') task.error = Object.assign(new Error(e.message || String(e), { cause: e }), {
              uploadPaused: true, code: 429, waitSec: floodWaitSec,
            });
            this.pause();
          }
          return;
        }
        if (gated && task.kind === 'upload') continue;
        if (isStall && !isBotPoolTask && task.kind === 'upload' && this.uploadGate) continue;
        const delayMs = floodWaitSec != null
          ? floodWaitSec * 1000
          : this.baseBackoffMs * attempt;
        await this._sleep(delayMs);
      }
    }
  }
}

module.exports = { TransferQueue, TransferTask };
