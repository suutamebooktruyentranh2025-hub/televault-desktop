const crypto = require('node:crypto');
const { ALLOWED_QUALITIES, DEFAULT_QUALITY } = require('./types');

const TERMINAL_STATUSES = new Set(['completed', 'partial', 'failed', 'cancelled']);
const LOCKING_STATUSES = new Set(['queued', 'scanning', 'running', 'pausing', 'paused', 'interrupted', 'blocked']);
const BLOCKING_ERROR_CODES = new Set([
  'ERR_INSUFFICIENT_DISK_SPACE',
  'ENOSPC',
  'VAULT_READ_ONLY',
  'VAULT_UNAVAILABLE',
  'TVENC_LOCKED',
  'UPLOAD_FORBIDDEN',
  'TOOLS_MISSING',
]);

function createServiceError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function normalizeConfig(raw) {
  const q = Number(raw?.quality);
  return {
    chatId: String(raw?.chatId ?? '').trim(),
    folder: String(raw?.folder ?? '').trim(),
    quality: ALLOWED_QUALITIES.includes(q) ? q : DEFAULT_QUALITY,
    encrypt: Boolean(raw?.encrypt),
  };
}

function isAbortErr(err) {
  return err?.code === 'CANCELLED' || err?.name === 'AbortError';
}

function cloneJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    source: { kind: job.source.kind, id: job.source.id },
    title: job.title || job.source.id,
    config: { ...job.config },
    status: job.status,
    total: job.total ?? null,
    items: (job.items || []).map((it) => ({ ...it })),
    failedIds: [...(job.failedIds || [])],
    retryAllowed: job.retryAllowed !== false,
    errorCode: job.errorCode || null,
    createdAt: job.createdAt,
    endedAt: job.endedAt || null,
  };
}

function clonePlaylist(pl, liveStatus, syncedCount) {
  return {
    id: pl.id,
    title: pl.title,
    config: { ...pl.config },
    revision: pl.revision,
    synced: syncedCount != null ? syncedCount : (pl.synced || 0),
    total: pl.total ?? null,
    thumbnailUrl: pl.thumbnailUrl || null,
    firstVideoId: Array.isArray(pl.knownVideoIds) && pl.knownVideoIds.length > 0 ? pl.knownVideoIds[0] : null,
    lastSyncAt: pl.lastSyncAt || null,
    status: liveStatus || pl.status || 'never_synced',
  };
}

/**
 * Abortable semaphore whose limit is read dynamically on every acquire/release/kick.
 * @param {() => number} getLimit
 */
function createSemaphore(getLimit) {
  let active = 0;
  const waiters = [];

  const effectiveLimit = () => {
    const n = Number(getLimit?.());
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
  };

  function drain() {
    while (waiters.length > 0 && active < effectiveLimit()) {
      const waiter = waiters.shift();
      if (!waiter || waiter.done) continue;
      waiter.done = true;
      waiter.cleanup?.();
      active += 1;
      waiter.resolve(makeRelease());
    }
  }

  function makeRelease() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
      drain();
    };
  }

  function acquire(signal) {
    if (signal?.aborted) {
      return Promise.reject(createServiceError('CANCELLED', 'Cancelled'));
    }
    if (active < effectiveLimit() && waiters.length === 0) {
      active += 1;
      return Promise.resolve(makeRelease());
    }
    return new Promise((resolve, reject) => {
      const waiter = { done: false, resolve, reject, cleanup: null };
      const onAbort = () => {
        if (waiter.done) return;
        waiter.done = true;
        const idx = waiters.indexOf(waiter);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(createServiceError('CANCELLED', 'Cancelled'));
      };
      waiter.cleanup = () => signal?.removeEventListener('abort', onAbort);
      signal?.addEventListener('abort', onAbort, { once: true });
      waiters.push(waiter);
      drain();
    });
  }

  return {
    acquire,
    kick: drain,
  };
}

/**
 * Creates the per-account YouTube sync orchestrator service.
 * @param {{
 *   store: ReturnType<import('./store').openStore>,
 *   engine: ReturnType<import('./engine').createEngine>,
 *   adapter: ReturnType<import('./vaultAdapter').createVaultAdapter>,
 *   emit?: (snapshot: object) => void,
 *   sessionId: string,
 *   probeTools?: () => Promise<{ ok: boolean, errorCode?: string, versions?: object }>,
 *   getDesiredConcurrency?: () => { maxConcurrency?: number, downloadConcurrency?: number },
 *   progressThrottleMs?: number,
 * }} deps
 */
function createYoutubeService({
  store,
  engine,
  adapter,
  emit,
  sessionId,
  probeTools,
  getDesiredConcurrency,
  progressThrottleMs = 250,
}) {
  let revision = 0;
  let paused = false;
  let pauseRequested = false;
  let disposed = false;
  let disposing = false;
  let toolsStatus = { ok: true };
  let reprobePromise = null;
  let activeJobs = [];
  let activeAborts = new Map();
  let activeProgressByVideoId = new Map();
  let runningJobPromises = new Set();
  let retryFilterByJobId = new Map();
  let selectedFilterByJobId = new Map();
  let lastSyncedCountByPlaylistId = new Map();
  let activeBatchProgress = new Map();
  let lastProgressPublishAt = 0;
  let progressPublishTimer = null;
  let inspectCache = new Map();
  const INSPECT_CACHE_TTL_MS = 10 * 60 * 1000;
  const INSPECT_CACHE_MAX = 10;
  let queuedJobs = [];
  let recentJobs = [];
  let playlists = [];
  let prefs = {
    chatId: null,
    quality: DEFAULT_QUALITY,
    encrypt: false,
    customVideoFolder: null,
    customPlaylistFolder: null,
    tempDir: null,
    dedupeAcrossPlaylists: true,
  };
  let sourceModPromise = null;

  function resolveConcurrency() {
    if (typeof getDesiredConcurrency !== 'function') {
      return { maxConcurrency: 1, downloadConcurrency: 1 };
    }
    const raw = getDesiredConcurrency() || {};
    const maxConcurrency = Math.max(1, Math.min(20, Math.floor(Number(raw.maxConcurrency) || 1)));
    const rawDl = Number(raw.downloadConcurrency);
    const downloadConcurrency = Number.isFinite(rawDl) && rawDl >= 1
      ? Math.max(1, Math.min(maxConcurrency, Math.floor(rawDl)))
      : Math.max(1, Math.min(3, maxConcurrency));
    return { maxConcurrency, downloadConcurrency };
  }

  const itemSlots = createSemaphore(() => resolveConcurrency().maxConcurrency);
  const downloadSlots = createSemaphore(() => resolveConcurrency().downloadConcurrency);

  function removeActiveJob(jobId) {
    activeJobs = activeJobs.filter((j) => j.id !== jobId);
    activeAborts.delete(jobId);
  }

  function clearJobProgress(job) {
    if (!job || !Array.isArray(job.items)) return;
    for (const it of job.items) {
      if (it?.videoId) activeProgressByVideoId.delete(it.videoId);
    }
    if (job.source?.id) activeProgressByVideoId.delete(job.source.id);
  }

  async function loadSource() {
    if (!sourceModPromise) sourceModPromise = import('./source.mjs');
    return sourceModPromise;
  }

  function nextJobId() {
    return `yt_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  }

  function findLockingJobForPlaylist(playlistId) {
    const activeMatch = activeJobs.find(
      (j) => j.source.kind === 'playlist' && j.source.id === playlistId,
    );
    if (activeMatch) return activeMatch;
    return queuedJobs.find(
      (j) => j.source.kind === 'playlist' && j.source.id === playlistId && LOCKING_STATUSES.has(j.status),
    ) || null;
  }

  function playlistLiveStatus(pl, syncedCount = null) {
    const lock = findLockingJobForPlaylist(pl.id);
    if (lock) return lock.status;
    const effectiveSynced = syncedCount != null ? syncedCount : (lastSyncedCountByPlaylistId.get(pl.id) ?? pl.synced ?? 0);
    if (
      pl.total != null
      && pl.total > 0
      && effectiveSynced >= pl.total
      && ['partial', 'failed', 'never_synced'].includes(pl.status)
    ) {
      return 'completed';
    }
    return pl.status || 'never_synced';
  }

  function reloadFromStore() {
    const data = store.read();
    prefs = data.prefs;
    playlists = data.playlists;
    const pending = [];
    const done = [];
    for (const job of data.jobs) {
      if (TERMINAL_STATUSES.has(job.status)) done.push(job);
      else pending.push(job);
    }
    queuedJobs = pending;
    recentJobs = done.reverse().slice(0, 30);
  }

  function refreshRecentFromStore() {
    const data = store.read();
    recentJobs = data.jobs.filter((j) => TERMINAL_STATUSES.has(j.status)).reverse().slice(0, 30);
  }

  function updateLivePlaylistProgress(job, savedVideoId = null) {
    if (!job) return;
    if (savedVideoId && job.config?.chatId && job.config?.folder && typeof store.clearFailedVideo === 'function') {
      const cleared = store.clearFailedVideo(savedVideoId, job.config.chatId, job.config.folder);
      if (cleared?.deletedCount > 0) {
        refreshRecentFromStore();
      }
    }
    if (job.source?.kind === 'playlist') {
      const savedCount = (job.items || []).filter((it) => it.outcome === 'saved' || it.outcome === 'skipped').length;
      if (savedCount > 0) {
        lastSyncedCountByPlaylistId.set(
          job.source.id,
          Math.max(lastSyncedCountByPlaylistId.get(job.source.id) || 0, savedCount),
        );
      }
      return;
    }
    if (job.source?.kind === 'video' && savedVideoId) {
      for (const pl of playlists) {
        if (
          String(pl.config?.chatId) === String(job.config?.chatId)
          && String(pl.config?.folder) === String(job.config?.folder)
          && Array.isArray(pl.knownVideoIds)
          && pl.knownVideoIds.includes(savedVideoId)
        ) {
          void refreshPlaylistSyncedCount(pl).then(() => {
            if (!disposed && !disposing) publish();
          });
        }
      }
    }
  }

  function aggregateBatchProgress() {
    if (activeBatchProgress.size === 0) return null;
    let total = 0;
    let processed = 0;
    let added = 0;
    let skipped = 0;
    let failed = 0;
    let expanding = false;
    for (const entry of activeBatchProgress.values()) {
      total += entry.total || 0;
      processed += entry.processed || 0;
      added += entry.added || 0;
      skipped += entry.skipped || 0;
      failed += entry.failed || 0;
      if (entry.expanding) expanding = true;
    }
    return { total, processed, added, skipped, failed, expanding };
  }

  function buildSnapshot() {
    const firstActive = activeJobs[0] || null;
    const progressEntries = [...activeProgressByVideoId.entries()];
    const firstProgress = progressEntries.length > 0 ? progressEntries[0][1] : null;
    const progressByVideoId = {};
    for (const [vid, val] of progressEntries) {
      progressByVideoId[vid] = { ...val };
    }
    return {
      sessionId,
      revision,
      paused,
      toolsStatus: {
        ok: Boolean(toolsStatus?.ok),
        errorCode: toolsStatus?.errorCode || null,
        versions: toolsStatus?.versions ? { ...toolsStatus.versions } : undefined,
      },
      prefs: { ...prefs },
      playlists: playlists.map((pl) => {
        const activeMatch = activeJobs.find(
          (j) => j.source?.kind === 'playlist' && j.source?.id === pl.id,
        );
        const activeSaved = activeMatch
          ? (activeMatch.items || []).filter((it) => it.outcome === 'saved' || it.outcome === 'skipped').length
          : 0;
        const baseSynced = lastSyncedCountByPlaylistId.get(pl.id) ?? pl.synced ?? 0;
        const syncedCount = Math.max(baseSynced, activeSaved);
        return clonePlaylist(pl, playlistLiveStatus(pl, syncedCount), syncedCount);
      }),
      active: cloneJob(firstActive),
      activeJobs: activeJobs.map(cloneJob),
      queued: queuedJobs.map(cloneJob),
      recent: recentJobs.map(cloneJob),
      progress: firstProgress ? { ...firstProgress } : null,
      progressByVideoId,
      batchProgress: aggregateBatchProgress(),
    };
  }

  function publish() {
    if (progressPublishTimer) {
      clearTimeout(progressPublishTimer);
      progressPublishTimer = null;
    }
    if (disposed) return;
    lastProgressPublishAt = Date.now();
    revision += 1;
    if (typeof emit === 'function') {
      emit(buildSnapshot());
    }
  }

  function publishProgress(force = false) {
    if (disposed || disposing) return;
    const interval = Math.max(0, Number(progressThrottleMs) || 0);
    if (force || interval === 0) {
      publish();
      return;
    }
    const elapsed = Date.now() - lastProgressPublishAt;
    if (elapsed >= interval) {
      publish();
      return;
    }
    if (!progressPublishTimer) {
      progressPublishTimer = setTimeout(() => {
        progressPublishTimer = null;
        if (!disposed && !disposing) publish();
      }, Math.max(10, interval - elapsed));
      progressPublishTimer.unref?.();
    }
  }

  function persistJob(job) {
    store.updateJob(job);
    const plIdx = playlists.findIndex((p) => job.source.kind === 'playlist' && p.id === job.source.id);
    if (plIdx >= 0 && !TERMINAL_STATUSES.has(job.status)) {
      playlists[plIdx] = { ...playlists[plIdx], status: job.status };
    }
  }

  async function getExistingIdsForConfig(config, candidateIds = [], { acrossVault = false } = {}) {
    if (!config?.chatId) return new Set();
    if (typeof adapter.existingIds === 'function') {
      try {
        return await adapter.existingIds(config, acrossVault ? { acrossVault: true } : undefined);
      } catch {
        return new Set();
      }
    }
    const found = new Set();
    for (const vid of candidateIds) {
      try {
        if (await adapter.has(config, vid, acrossVault ? { acrossVault: true } : undefined)) found.add(vid);
      } catch {
        // ignore transient lookup failure
      }
    }
    return found;
  }

  async function refreshPlaylistSyncedCount(pl) {
    const ids = Array.isArray(pl.knownVideoIds) ? pl.knownVideoIds : [];
    if (ids.length === 0) {
      lastSyncedCountByPlaylistId.set(pl.id, 0);
      return 0;
    }
    const existingSet = await getExistingIdsForConfig(pl.config, ids);
    let count = 0;
    for (const vid of ids) {
      if (existingSet.has(vid)) count += 1;
    }
    lastSyncedCountByPlaylistId.set(pl.id, count);
    if (
      pl.total != null
      && pl.total > 0
      && count >= pl.total
      && !findLockingJobForPlaylist(pl.id)
      && ['partial', 'failed', 'never_synced'].includes(pl.status)
    ) {
      try {
        const updated = store.savePlaylist({
          ...pl,
          status: 'completed',
          lastSyncAt: pl.lastSyncAt || new Date().toISOString(),
        }, pl.revision);
        const idx = playlists.findIndex((p) => p.id === updated.id);
        if (idx >= 0) playlists[idx] = updated;
      } catch {
        // ignore if playlist revision changed concurrently
      }
    }
    return count;
  }

  async function init() {
    if (disposed) return;
    reloadFromStore();
    const { interruptedCount } = store.recover();
    reloadFromStore();

    if (typeof engine.setRoot === 'function') {
      engine.setRoot(prefs.tempDir || null);
    }

    // Sweep orphaned staging dirs while keeping files for paused/interrupted/queued jobs.
    try {
      engine.sweep(queuedJobs.map((j) => j.id));
    } catch {
      // ignore
    }

    if (interruptedCount > 0 || queuedJobs.length > 0) {
      paused = true;
    }

    // Publish local SQLite state immediately so the YouTube tab renders without
    // waiting for slow external CLI probes (e.g. yt-dlp cold start) or Vault scans.
    publish();

    const tasks = [];

    if (typeof probeTools === 'function') {
      tasks.push(
        Promise.resolve()
          .then(() => probeTools())
          .catch(() => ({ ok: false, errorCode: 'TOOLS_INVALID' }))
          .then((status) => {
            if (disposed || disposing) return;
            toolsStatus = status;
            publish();
          }),
      );
    }

    if (playlists.length > 0) {
      tasks.push(
        Promise.all(playlists.map((pl) => refreshPlaylistSyncedCount(pl)))
          .then(() => {
            if (disposed || disposing) return;
            publish();
          }),
      );
    }

    await Promise.all(tasks);
  }

  function pauseActiveJob(job, interruptedItems = null) {
    const list = Array.isArray(interruptedItems)
      ? interruptedItems
      : (interruptedItems ? [interruptedItems] : []);
    for (const item of list) {
      if (item && item.outcome === 'pending') {
        item.stage = 'scan';
        item.bytes = 0;
        item.errorCode = null;
        item.errorDetail = null;
      }
    }
    job.status = 'paused';
    persistJob(job);
    paused = true;
    clearJobProgress(job);
    removeActiveJob(job.id);
    queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
    publish();
  }

  function finalizeJob(job, status, errorCode = null) {
    job.status = status;
    job.errorCode = errorCode;
    job.endedAt = new Date().toISOString();
    job.failedIds = job.items.filter((it) => it.outcome === 'failed').map((it) => it.videoId);
    persistJob(job);
    retryFilterByJobId.delete(job.id);
    selectedFilterByJobId.delete(job.id);
    clearJobProgress(job);
    removeActiveJob(job.id);
    queuedJobs = queuedJobs.filter((j) => j.id !== job.id);
    recentJobs = [cloneJob(job), ...recentJobs.filter((j) => j.id !== job.id)].slice(0, 30);

    if (job.source.kind === 'playlist') {
      const existingPl = playlists.find((p) => p.id === job.source.id);
      if (existingPl) {
        const knownIds = job.items.length > 0 && job.items.every((it) => it.videoId)
          ? (existingPl.knownVideoIds?.length >= job.items.length ? existingPl.knownVideoIds : job.items.map((it) => it.videoId))
          : existingPl.knownVideoIds;
        const savedCount = job.items.filter((it) => it.outcome === 'saved' || it.outcome === 'skipped').length;
        const nextTotal = job.total != null && job.total >= (existingPl.total || 0) ? job.total : existingPl.total;
        try {
          const updated = store.savePlaylist({
            ...existingPl,
            title: job.title || existingPl.title,
            total: nextTotal,
            knownVideoIds: knownIds,
            lastSyncAt: savedCount > 0 || status === 'completed' || status === 'partial' ? job.endedAt : existingPl.lastSyncAt,
            status,
          }, existingPl.revision);
          const idx = playlists.findIndex((p) => p.id === updated.id);
          if (idx >= 0) playlists[idx] = updated;
          if (savedCount > 0 || status === 'completed' || status === 'partial') {
            lastSyncedCountByPlaylistId.set(updated.id, Math.max(savedCount, lastSyncedCountByPlaylistId.get(updated.id) || 0));
          }
        } catch {
          // ignore if playlist was removed mid-job
        }
      }
    }

    engine.release?.(job.id);
    publish();
  }

  async function ensureToolsReady() {
    if (toolsStatus?.ok || typeof probeTools !== 'function') {
      return toolsStatus;
    }
    if (reprobePromise) {
      return reprobePromise;
    }
    reprobePromise = Promise.resolve()
      .then(() => probeTools())
      .catch(() => ({ ok: false, errorCode: 'TOOLS_INVALID' }))
      .then((status) => {
        if (!disposed && !disposing) {
          toolsStatus = status;
          publish();
        }
        return toolsStatus;
      })
      .finally(() => {
        reprobePromise = null;
      });
    return reprobePromise;
  }

  async function runSingleJob(job) {
    const abort = new AbortController();
    activeJobs.push(job);
    activeAborts.set(job.id, abort);
    const signal = abort.signal;
    const retryOnlyIds = retryFilterByJobId.get(job.id) || null;
    const selectedOnlyIds = selectedFilterByJobId.get(job.id) || null;

    if (!toolsStatus?.ok) {
      await ensureToolsReady();
    }
    if (!toolsStatus?.ok) {
      job.status = 'blocked';
      job.errorCode = toolsStatus?.errorCode || 'TOOLS_MISSING';
      persistJob(job);
      paused = true;
      removeActiveJob(job.id);
      queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
      publish();
      return;
    }

    try {
      await adapter.check(job.config);
    } catch (err) {
      job.status = 'blocked';
      job.errorCode = err?.code || 'VAULT_UNAVAILABLE';
      persistJob(job);
      paused = true;
      removeActiveJob(job.id);
      queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
      publish();
      return;
    }

    // Scan step if job does not yet have items (e.g. fresh job or retry).
    if (!Array.isArray(job.items) || job.items.length === 0) {
      job.status = 'scanning';
      job.errorCode = null;
      persistJob(job);
      publish();

      try {
        const info = await engine.inspect(job.source, signal);
        if (info?.title) job.title = info.title;
        let videos = Array.isArray(info?.videos) ? info.videos : [];
        if (retryOnlyIds) {
          const allow = new Set(retryOnlyIds);
          videos = videos.filter((v) => allow.has(v.id));
        } else if (selectedOnlyIds) {
          const allow = new Set(selectedOnlyIds);
          videos = videos.filter((v) => allow.has(v.id));
        }
        job.items = videos.map((v) => ({
          videoId: v.id,
          title: v.title || 'YouTube Video',
          stage: 'scan',
          outcome: 'pending',
          errorCode: null,
          destPath: null,
          bytes: 0,
          totalBytes: null,
        }));
        job.total = videos.length;
        persistJob(job);

        if (job.source.kind === 'playlist' && !retryOnlyIds && !selectedOnlyIds) {
          const existingPl = playlists.find((p) => p.id === job.source.id);
          if (existingPl) {
            try {
              const updated = store.savePlaylist({
                ...existingPl,
                title: job.title || existingPl.title,
                total: videos.length,
                knownVideoIds: videos.map((v) => v.id),
                status: 'running',
              }, existingPl.revision);
              const idx = playlists.findIndex((p) => p.id === updated.id);
              if (idx >= 0) playlists[idx] = updated;
            } catch {
              // ignore
            }
          }
        }
        publish();
      } catch (err) {
        if (isAbortErr(err)) {
          if (disposing) {
            job.status = 'interrupted';
            persistJob(job);
            clearJobProgress(job);
            removeActiveJob(job.id);
            return;
          }
          if (pauseRequested) {
            pauseActiveJob(job, null);
            return;
          }
          finalizeJob(job, 'cancelled', null);
          return;
        }
        finalizeJob(job, 'failed', err?.code || 'INSPECT_FAILED');
        return;
      }
    }

    job.status = pauseRequested ? 'pausing' : 'running';
    job.errorCode = null;
    if (job.total == null) job.total = job.items.length;
    persistJob(job);
    publish();

    const pendingItems = job.items.filter((it) => it.outcome !== 'saved' && it.outcome !== 'skipped');
    let nextIndex = 0;
    let blockingError = null;
    const interruptedItems = [];
    const { maxConcurrency } = resolveConcurrency();
    const workerCount = Math.min(maxConcurrency, Math.max(1, pendingItems.length));

    async function processItem(item) {
      let releaseItem = null;
      let preserveStaging = false;
      try {
        releaseItem = await itemSlots.acquire(signal);
        if (signal.aborted || blockingError || pauseRequested || disposing) {
          interruptedItems.push(item);
          return;
        }

        // Reconcile against Vault index first (critical for recovery after crash & mobile dedup).
        try {
          const acrossVault = prefs.dedupeAcrossPlaylists !== false;
          if (await adapter.has(job.config, item.videoId, { acrossVault })) {
            item.stage = 'verify';
            item.outcome = 'skipped';
            item.errorCode = null;
            persistJob(job);
            updateLivePlaylistProgress(job, item.videoId);
            publish();
            return;
          }
        } catch (err) {
          if (BLOCKING_ERROR_CODES.has(err?.code)) {
            blockingError = err.code;
            interruptedItems.push(item);
            abort.abort();
            return;
          }
        }

        if (signal.aborted || blockingError || pauseRequested || disposing) {
          interruptedItems.push(item);
          return;
        }

        let prepared = null;
        let releaseDownload = null;
        try {
          releaseDownload = await downloadSlots.acquire(signal);
          item.stage = 'download';
          item.outcome = 'pending';
          item.errorCode = null;
          persistJob(job);
          activeProgressByVideoId.set(item.videoId, {
            videoId: item.videoId,
            stage: 'download',
            bytes: 0,
            totalBytes: null,
            speedBps: 0,
            etaSec: null,
            uploaderLabel: null,
            uploaderType: null,
          });
          publish();

          prepared = await engine.prepare(
            { id: item.videoId, title: item.title },
            job.config,
            job.id,
            signal,
            (p) => {
              const prevStage = item.stage;
              const nextStage = p.stage || item.stage;
              item.stage = nextStage;
              item.bytes = p.bytes || 0;
              item.totalBytes = p.totalBytes ?? null;
              activeProgressByVideoId.set(item.videoId, {
                videoId: item.videoId,
                stage: p.stage || 'download',
                bytes: p.bytes || 0,
                totalBytes: p.totalBytes ?? null,
                speedBps: p.speedBps || 0,
                etaSec: p.etaSec ?? null,
              });
              publishProgress(nextStage !== prevStage);
            },
          );
        } finally {
          releaseDownload?.();
        }

        // Upload & verify (download slot already released so next video downloads while this uploads)
        item.stage = job.config.encrypt ? 'encrypt' : 'upload';
        persistJob(job);
        activeProgressByVideoId.set(item.videoId, {
          videoId: item.videoId,
          stage: item.stage,
          bytes: 0,
          totalBytes: prepared.size || null,
          speedBps: 0,
          etaSec: null,
        });
        publish();

        const uploadRes = await adapter.upload({
          config: job.config,
          video: { id: item.videoId, title: item.title },
          localPath: prepared.localPath,
          signal,
          onProgress: (p) => {
            const prevStage = item.stage;
            item.stage = 'upload';
            const prev = activeProgressByVideoId.get(item.videoId);
            const nextUploaderLabel = p.uploaderLabel ?? prev?.uploaderLabel ?? null;
            const uploaderChanged = nextUploaderLabel !== (prev?.uploaderLabel ?? null);
            activeProgressByVideoId.set(item.videoId, {
              videoId: item.videoId,
              stage: 'upload',
              bytes: Math.round((prepared.size || 0) * (p.fraction || 0)),
              totalBytes: prepared.size || null,
              speedBps: p.speedBps || 0,
              etaSec: null,
              uploaderLabel: nextUploaderLabel,
              uploaderType: p.uploaderType ?? prev?.uploaderType ?? null,
            });
            publishProgress(prevStage !== 'upload' || uploaderChanged);
          },
        });

        item.stage = 'verify';
        item.outcome = uploadRes.outcome;
        item.destPath = uploadRes.destPath || null;
        item.errorCode = null;
        item.errorDetail = null;
        persistJob(job);
        if (uploadRes.outcome === 'saved' || uploadRes.outcome === 'skipped') {
          updateLivePlaylistProgress(job, item.videoId);
        }
        activeProgressByVideoId.delete(item.videoId);
        publish();
        ensurePump();
      } catch (err) {
        if (isAbortErr(err)) {
          if (disposing || pauseRequested) {
            preserveStaging = true;
          }
          interruptedItems.push(item);
          return;
        }
        if (BLOCKING_ERROR_CODES.has(err?.code)) {
          preserveStaging = true;
          blockingError = err.code;
          item.errorCode = err.code;
          item.errorDetail = err?.message ? String(err.message).slice(0, 2000) : null;
          persistJob(job);
          interruptedItems.push(item);
          abort.abort();
          return;
        }
        item.outcome = 'failed';
        item.errorCode = err?.code || 'UPLOAD_FAILED';
        item.errorDetail = err?.message ? String(err.message).slice(0, 2000) : null;
        persistJob(job);
        activeProgressByVideoId.delete(item.videoId);
        publish();
      } finally {
        if (!preserveStaging) {
          if (typeof engine.releaseVideo === 'function') {
            engine.releaseVideo(job.id, item.videoId, job.config?.quality);
          } else if (maxConcurrency === 1) {
            engine.release?.(job.id);
          }
        }
        releaseItem?.();
      }
    }

    const workers = [];
    for (let w = 0; w < workerCount; w += 1) {
      workers.push((async () => {
        while (!signal.aborted && !blockingError && !pauseRequested && !disposing) {
          const idx = nextIndex;
          nextIndex += 1;
          if (idx >= pendingItems.length) break;
          await processItem(pendingItems[idx]);
        }
      })());
    }
    await Promise.all(workers);

    if (disposing) {
      job.status = 'interrupted';
      persistJob(job);
      clearJobProgress(job);
      removeActiveJob(job.id);
      return;
    }
    if (blockingError) {
      job.status = 'blocked';
      job.errorCode = blockingError;
      persistJob(job);
      paused = true;
      clearJobProgress(job);
      removeActiveJob(job.id);
      queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
      publish();
      return;
    }
    if (pauseRequested) {
      pauseActiveJob(job, interruptedItems);
      return;
    }
    if (signal.aborted) {
      finalizeJob(job, 'cancelled', null);
      return;
    }

    const saved = job.items.filter((it) => it.outcome === 'saved' || it.outcome === 'skipped').length;
    const failed = job.items.filter((it) => it.outcome === 'failed').length;
    const finalStatus = failed === 0 ? 'completed' : (saved > 0 ? 'partial' : 'failed');
    finalizeJob(job, finalStatus, failed > 0 && saved === 0 ? 'JOB_FAILED' : null);
  }

  function activePendingSlotCount(maxConcurrency) {
    let total = 0;
    for (const j of activeJobs) {
      if (Array.isArray(j.items) && j.items.length > 0) {
        total += j.items.filter((it) => !it.outcome || it.outcome === 'pending').length;
      } else if (j.source?.kind === 'video') {
        total += 1;
      } else if (Number(j.total) > 0) {
        total += Number(j.total);
      } else {
        total += maxConcurrency;
      }
    }
    return total;
  }

  function ensurePump() {
    if (disposed || paused || queuedJobs.length === 0) return;
    const { maxConcurrency } = resolveConcurrency();
    while (
      !disposed
      && !paused
      && queuedJobs.length > 0
      && activeJobs.length < maxConcurrency
      && activePendingSlotCount(maxConcurrency) < maxConcurrency
    ) {
      const next = queuedJobs.shift();
      if (!next || TERMINAL_STATUSES.has(next.status)) continue;
      let promise;
      promise = (async () => {
        try {
          await runSingleJob(next);
        } finally {
          runningJobPromises.delete(promise);
          if (!disposed && !paused && queuedJobs.length > 0) {
            ensurePump();
          }
        }
      })();
      runningJobPromises.add(promise);
    }
  }

  function syncConcurrency() {
    itemSlots.kick();
    downloadSlots.kick();
    ensurePump();
  }

  async function inspectWithCache(source, { force = false } = {}) {
    if (!toolsStatus?.ok) {
      await ensureToolsReady();
    }
    if (!toolsStatus?.ok) {
      throw createServiceError(toolsStatus?.errorCode || 'TOOLS_MISSING', 'YouTube tools missing');
    }
    const key = `${source.kind}:${source.id}`;
    if (!force) {
      const cached = inspectCache.get(key);
      if (cached && (Date.now() - cached.cachedAt) < INSPECT_CACHE_TTL_MS) {
        return cached.info;
      }
    }
    const raw = await engine.inspect(source);
    const info = source.kind === 'channel_playlists'
      ? {
          kind: 'channel_playlists',
          id: source.id,
          title: raw?.title || source.id,
          thumbnailUrl: raw?.thumbnailUrl || null,
          playlists: Array.isArray(raw?.playlists) ? raw.playlists : [],
          videos: [],
        }
      : {
          kind: source.kind,
          id: source.id,
          title: raw?.title || (source.kind === 'playlist' ? source.id : 'YouTube Video'),
          thumbnailUrl: raw?.thumbnailUrl || (Array.isArray(raw?.videos) ? raw.videos[0]?.thumbnailUrl : null) || null,
          videos: Array.isArray(raw?.videos) ? raw.videos : [],
        };
    if (inspectCache.size >= INSPECT_CACHE_MAX) {
      const oldestKey = inspectCache.keys().next().value;
      if (oldestKey) inspectCache.delete(oldestKey);
    }
    inspectCache.set(key, { info, cachedAt: Date.now() });
    return info;
  }

  async function resolveFolderForSource(source, config, titleHint) {
    const { normalizeFolder, destination } = await loadSource();
    if (config?.folder && String(config.folder).trim().length > 0) {
      return normalizeFolder(config.folder);
    }
    if (source.kind === 'video') {
      return destination(source, '', prefs.customVideoFolder);
    }
    return destination(source, titleHint || source.id, prefs.customPlaylistFolder);
  }

  async function dispatch(command) {
    if (disposed || disposing) {
      throw createServiceError('SESSION_DISPOSED', 'Session is disposed');
    }
    if (!command || typeof command !== 'object') {
      throw createServiceError('INVALID_COMMAND', 'Invalid command');
    }

    switch (command.type) {
      case 'inspect': {
        const src = command.source;
        if (
          !src
          || (src.kind !== 'video' && src.kind !== 'playlist' && src.kind !== 'channel_playlists')
          || !src.id
        ) {
          throw createServiceError('INVALID_SOURCE', 'Invalid source');
        }
        const info = await inspectWithCache(src);
        if (disposed || disposing) {
          throw createServiceError('SESSION_DISPOSED', 'Session is disposed');
        }
        if (src.kind === 'channel_playlists') {
          const annotatedPlaylists = (Array.isArray(info.playlists) ? info.playlists : []).map((pl) => {
            const savedPl = playlists.find((p) => p.id === pl.id);
            const alreadyQueued = Boolean(findLockingJobForPlaylist(pl.id));
            const savedStatus = savedPl ? playlistLiveStatus(savedPl) : null;
            const alreadyCompleted = Boolean(savedPl && savedStatus === 'completed');
            return {
              ...pl,
              savedStatus,
              alreadyQueued,
              alreadyCompleted,
            };
          });
          return {
            info: {
              ...info,
              playlists: annotatedPlaylists,
            },
          };
        }
        const savedPl = src.kind === 'playlist' ? playlists.find((p) => p.id === src.id) : null;
        const targetChatId = savedPl?.config?.chatId || command.chatId || prefs.chatId || '';
        let annotatedVideos = info.videos;
        let alreadyInVaultCount = 0;
        if (targetChatId) {
          const targetFolder = savedPl?.config?.folder
            || await resolveFolderForSource(src, { folder: command.folder || '' }, info.title);
          const existingSet = await getExistingIdsForConfig(
            { chatId: targetChatId, folder: targetFolder },
            info.videos.map((v) => v.id),
            { acrossVault: prefs.dedupeAcrossPlaylists !== false },
          );
          annotatedVideos = info.videos.map((v) => {
            const exists = existingSet.has(v.id);
            if (exists) alreadyInVaultCount += 1;
            return { ...v, alreadyInVault: exists };
          });
        }
        return {
          info: {
            ...info,
            videos: annotatedVideos,
            alreadyInVaultCount,
          },
        };
      }

      case 'refreshPlaylist': {
        const pid = String(command.playlistId || '').trim();
        const pl = playlists.find((p) => p.id === pid);
        if (!pl) throw createServiceError('NOT_FOUND', 'Playlist not found');
        if (findLockingJobForPlaylist(pid)) {
          throw createServiceError('PLAYLIST_LOCKED', 'Playlist is currently queued or running');
        }
        const info = await inspectWithCache({ kind: 'playlist', id: pid }, { force: true });
        if (disposed || disposing) {
          throw createServiceError('SESSION_DISPOSED', 'Session is disposed');
        }
        const knownVideoIds = info.videos.map((v) => v.id);
        const total = knownVideoIds.length;
        const updated = store.savePlaylist({
          ...pl,
          title: info.title || pl.title,
          thumbnailUrl: info.thumbnailUrl || pl.thumbnailUrl || null,
          total,
          knownVideoIds,
        }, pl.revision);
        reloadFromStore();
        const synced = await refreshPlaylistSyncedCount(updated);
        publish();
        return { playlistId: pid, total, synced, newCount: Math.max(0, total - synced) };
      }

      case 'savePrefs': {
        prefs = store.savePrefs(command.prefs);
        if (typeof engine.setRoot === 'function') {
          engine.setRoot(prefs.tempDir || null);
        }
        publish();
        return {};
      }

      case 'savePlaylist': {
        const src = command.source;
        if (!src || src.kind !== 'playlist' || !src.id) {
          throw createServiceError('INVALID_SOURCE', 'Invalid playlist source');
        }
        if (findLockingJobForPlaylist(src.id)) {
          throw createServiceError('PLAYLIST_LOCKED', 'Playlist is currently queued or running');
        }
        const existing = playlists.find((p) => p.id === src.id);
        const cfg = normalizeConfig(command.config);
        let title = (command.title && command.title !== src.id)
          ? command.title
          : ((existing?.title && existing.title !== src.id) ? existing.title : '');
        let total = existing?.total ?? null;
        let knownVideoIds = existing?.knownVideoIds ?? [];
        let thumbnailUrl = existing?.thumbnailUrl ?? null;

        const folderIsRawId = cfg.folder === `/YouTube/${src.id}/` || cfg.folder === `/YouTube/${src.id}`;
        if (!title || !existing || folderIsRawId || !thumbnailUrl) {
          const info = await inspectWithCache(src);
          if (disposed || disposing) {
            throw createServiceError('SESSION_DISPOSED', 'Session is disposed');
          }
          if (!title || title === src.id) title = info.title || src.id;
          if (!existing || total == null) total = info.videos.length;
          if (!existing || knownVideoIds.length === 0) knownVideoIds = info.videos.map((v) => v.id);
          if (!thumbnailUrl && info.thumbnailUrl) thumbnailUrl = info.thumbnailUrl;
        }

        if (!title) title = src.id;
        if (folderIsRawId) cfg.folder = '';
        cfg.folder = await resolveFolderForSource(src, cfg, title);

        if (existing) {
          const destChanged = existing.config.chatId !== cfg.chatId || existing.config.folder !== cfg.folder;
          if (destChanged && command.confirmChange !== true) {
            throw createServiceError('CONFIRM_REQUIRED', 'Destination change requires confirmation');
          }
        }

        const saved = store.savePlaylist({
          id: src.id,
          title,
          config: cfg,
          total,
          knownVideoIds,
          thumbnailUrl,
          lastSyncAt: existing?.lastSyncAt ?? null,
          status: existing?.status ?? 'never_synced',
        }, command.expectedRevision);

        reloadFromStore();
        await refreshPlaylistSyncedCount(saved);
        publish();
        return { playlistId: saved.id };
      }

      case 'removePlaylist': {
        const pid = String(command.playlistId || '').trim();
        if (!pid) throw createServiceError('INVALID_SOURCE', 'Missing playlistId');
        if (findLockingJobForPlaylist(pid)) {
          throw createServiceError('PLAYLIST_LOCKED', 'Playlist is currently queued or running');
        }
        store.removePlaylist(pid);
        lastSyncedCountByPlaylistId.delete(pid);
        reloadFromStore();
        publish();
        return { playlistId: pid };
      }

      case 'enqueue': {
        const src = command.source;
        if (!src || (src.kind !== 'video' && src.kind !== 'playlist') || !src.id) {
          throw createServiceError('INVALID_SOURCE', 'Invalid source');
        }
        if (!toolsStatus?.ok) {
          await ensureToolsReady();
        }
        if (!toolsStatus?.ok) {
          throw createServiceError(toolsStatus?.errorCode || 'TOOLS_MISSING', 'YouTube tools missing');
        }
        const cfg = normalizeConfig(command.config);
        const existingPl = src.kind === 'playlist' ? playlists.find((p) => p.id === src.id) : null;
        let title = (command.title && command.title !== src.id)
          ? command.title
          : ((existingPl?.title && existingPl.title !== src.id) ? existingPl.title : '');
        let inspectedInfo = null;
        const folderIsRawId = cfg.folder === `/YouTube/${src.id}/` || cfg.folder === `/YouTube/${src.id}`;

        if (src.kind === 'playlist') {
          if (!title || !cfg.folder || folderIsRawId || !existingPl) {
            inspectedInfo = await inspectWithCache(src);
            if (disposed || disposing) {
              throw createServiceError('SESSION_DISPOSED', 'Session is disposed');
            }
            if (!title) title = inspectedInfo.title || src.id;
          }
          if (folderIsRawId) cfg.folder = '';
        } else if (!title) {
          const cached = inspectCache.get(`${src.kind}:${src.id}`);
          if (cached?.info?.title) title = cached.info.title;
        }

        if (!title) title = src.id;
        cfg.folder = await resolveFolderForSource(src, cfg, title);

        await adapter.check(cfg);

        if (src.kind === 'playlist' && !existingPl) {
          try {
            store.savePlaylist({
              id: src.id,
              title,
              config: cfg,
              total: inspectedInfo ? inspectedInfo.videos.length : null,
              knownVideoIds: inspectedInfo ? inspectedInfo.videos.map((v) => v.id) : [],
              thumbnailUrl: inspectedInfo?.thumbnailUrl || null,
              lastSyncAt: null,
              status: 'queued',
            }, 0);
            reloadFromStore();
          } catch {
            // ignore if already registered concurrently
          }
        }

        const selectedIds = Array.isArray(command.selectedIds) && command.selectedIds.length > 0
          ? [...new Set(command.selectedIds)]
          : null;
        const jobItems = selectedIds && inspectedInfo?.videos?.length > 0
          ? inspectedInfo.videos
            .filter((v) => selectedIds.includes(v.id))
            .map((v) => ({
              videoId: v.id,
              title: v.title || 'YouTube Video',
              stage: 'scan',
              outcome: 'pending',
              errorCode: null,
              destPath: null,
              bytes: 0,
              totalBytes: null,
            }))
          : [];

        const job = {
          id: nextJobId(),
          source: { kind: src.kind, id: src.id },
          title,
          config: cfg,
          status: 'queued',
          total: jobItems.length > 0
            ? jobItems.length
            : (src.kind === 'video' ? 1 : (selectedIds ? selectedIds.length : (inspectedInfo ? inspectedInfo.videos.length : null))),
          items: jobItems,
          failedIds: [],
          retryAllowed: true,
          errorCode: null,
          createdAt: new Date().toISOString(),
          endedAt: null,
        };
        if (selectedIds) {
          selectedFilterByJobId.set(job.id, selectedIds);
        }
        store.enqueue(job);
        if (src.kind === 'video' && typeof store.clearFailedVideo === 'function') {
          const cleared = store.clearFailedVideo(src.id, cfg.chatId, cfg.folder);
          if (cleared?.deletedCount > 0) {
            refreshRecentFromStore();
          }
        }
        queuedJobs.push(job);
        publish();
        ensurePump();
        return { jobId: job.id };
      }

      case 'enqueueBatch': {
        if (!toolsStatus?.ok) {
          await ensureToolsReady();
        }
        if (!toolsStatus?.ok) {
          throw createServiceError(toolsStatus?.errorCode || 'TOOLS_MISSING', 'YouTube tools missing');
        }
        const baseCfg = normalizeConfig(command.config);
        await adapter.check(baseCfg);

        const rawSources = Array.isArray(command.sources) ? command.sources : [];
        const uniqueSources = [];
        const seenKeys = new Set();
        const jobIds = [];
        let skipped = 0;
        const failed = [];

        const batchId = `batch_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
        const hasChannelSource = rawSources.some((s) => s?.kind === 'channel_playlists');
        const batchEntry = {
          total: 0,
          processed: 0,
          added: 0,
          skipped: 0,
          failed: 0,
          expanding: hasChannelSource,
        };
        activeBatchProgress.set(batchId, batchEntry);
        if (hasChannelSource) publish();

        try {
          for (const s of rawSources) {
            if (!s || !s.id) continue;
            if (s.kind === 'channel_playlists') {
              const channelId = String(s.id).trim();
              if (!channelId) continue;
              try {
                const info = await inspectWithCache({ kind: 'channel_playlists', id: channelId });
                for (const pl of Array.isArray(info.playlists) ? info.playlists : []) {
                  const pid = String(pl?.id || '').trim();
                  if (!pid) continue;
                  const key = `playlist:${pid}`;
                  if (seenKeys.has(key)) continue;
                  const savedPl = playlists.find((p) => p.id === pid);
                  const isLocked = Boolean(findLockingJobForPlaylist(pid));
                  const isCompleted = Boolean(savedPl && playlistLiveStatus(savedPl) === 'completed');
                  if (isLocked || isCompleted) {
                    seenKeys.add(key);
                    skipped += 1;
                    batchEntry.skipped += 1;
                    batchEntry.processed += 1;
                    batchEntry.total += 1;
                    continue;
                  }
                  seenKeys.add(key);
                  uniqueSources.push({ kind: 'playlist', id: pid });
                }
                publish();
              } catch (err) {
                failed.push({ source: { kind: 'channel_playlists', id: channelId }, errorCode: err?.code || 'INSPECT_FAILED' });
                batchEntry.failed += 1;
                batchEntry.processed += 1;
                batchEntry.total += 1;
                publish();
              }
              continue;
            }
            if (s.kind !== 'video' && s.kind !== 'playlist') continue;
            const id = String(s.id).trim();
            const key = `${s.kind}:${id}`;
            if (!id || seenKeys.has(key)) continue;
            seenKeys.add(key);
            uniqueSources.push({ kind: s.kind, id });
          }

          batchEntry.expanding = false;
          batchEntry.total = batchEntry.processed + uniqueSources.length;
          publish();

          let cursor = 0;
          const BATCH_CONCURRENCY = Math.min(3, Math.max(1, uniqueSources.length));

          async function runWorker() {
            while (!disposed && !disposing) {
              const idx = cursor;
              cursor += 1;
              if (idx >= uniqueSources.length) break;
              const src = uniqueSources[idx];
              try {
                if (src.kind === 'playlist') {
                  if (findLockingJobForPlaylist(src.id)) {
                    skipped += 1;
                    batchEntry.skipped += 1;
                    batchEntry.processed += 1;
                    publish();
                    continue;
                  }
                  const savedPl = playlists.find((p) => p.id === src.id);
                  if (savedPl) {
                    const res = await dispatch({
                      type: 'enqueue',
                      source: { kind: 'playlist', id: savedPl.id },
                      title: savedPl.title,
                      config: savedPl.config,
                    });
                    if (res?.jobId) jobIds.push(res.jobId);
                    batchEntry.added += 1;
                    batchEntry.processed += 1;
                    publish();
                    continue;
                  }
                }

                const res = await dispatch({
                  type: 'enqueue',
                  source: src,
                  config: {
                    chatId: baseCfg.chatId,
                    folder: '',
                    quality: baseCfg.quality,
                    encrypt: baseCfg.encrypt,
                  },
                });
                if (res?.jobId) jobIds.push(res.jobId);
                batchEntry.added += 1;
                batchEntry.processed += 1;
                publish();
              } catch (err) {
                if (err?.code === 'DUPLICATE_JOB') {
                  skipped += 1;
                  batchEntry.skipped += 1;
                } else {
                  failed.push({ source: src, errorCode: err?.code || 'COMMAND_FAILED' });
                  batchEntry.failed += 1;
                }
                batchEntry.processed += 1;
                publish();
              }
            }
          }

          await Promise.all(Array.from({ length: BATCH_CONCURRENCY }, () => runWorker()));
        } finally {
          activeBatchProgress.delete(batchId);
          publish();
        }
        return {
          added: jobIds.length,
          skipped,
          failed,
          jobIds,
        };
      }

      case 'syncPlaylist': {
        const pid = String(command.playlistId || '').trim();
        const pl = playlists.find((p) => p.id === pid);
        if (!pl) throw createServiceError('NOT_FOUND', 'Playlist not found');
        const lock = findLockingJobForPlaylist(pid);
        if (lock) return { jobId: lock.id };
        return dispatch({
          type: 'enqueue',
          source: { kind: 'playlist', id: pl.id },
          title: pl.title,
          config: pl.config,
        });
      }

      case 'retry': {
        const origId = String(command.jobId || '').trim();
        const orig = recentJobs.find((j) => j.id === origId);
        if (!orig) throw createServiceError('NOT_FOUND', 'Job not found');
        if (orig.retryAllowed === false) {
          throw createServiceError('RETRY_DISABLED', 'Retry is disabled for removed playlist history');
        }
        if (!Array.isArray(orig.failedIds) || orig.failedIds.length === 0) {
          throw createServiceError('NO_FAILED_ITEMS', 'Job has no failed videos to retry');
        }
        if (orig.source.kind === 'playlist' && findLockingJobForPlaylist(orig.source.id)) {
          throw createServiceError('PLAYLIST_LOCKED', 'Playlist is currently queued or running');
        }
        await adapter.check(orig.config);
        const retryJob = {
          id: nextJobId(),
          source: { kind: orig.source.kind, id: orig.source.id },
          title: orig.title,
          config: { ...orig.config },
          status: 'queued',
          total: orig.failedIds.length,
          items: [],
          failedIds: [],
          retryAllowed: true,
          errorCode: null,
          createdAt: new Date().toISOString(),
          endedAt: null,
        };
        retryFilterByJobId.set(retryJob.id, [...orig.failedIds]);
        store.enqueue(retryJob);
        if (typeof store.deleteJobItems === 'function') {
          store.deleteJobItems(orig.failedIds.map((vid) => ({ jobId: orig.id, videoId: vid })));
          refreshRecentFromStore();
        }
        queuedJobs.push(retryJob);
        publish();
        ensurePump();
        return { jobId: retryJob.id };
      }

      case 'cancel': {
        const targetId = String(command.jobId || '').trim();
        const activeTarget = activeJobs.find((j) => j.id === targetId);
        if (activeTarget) {
          activeAborts.get(targetId)?.abort();
          return { jobId: targetId };
        }
        const idx = queuedJobs.findIndex((j) => j.id === targetId);
        if (idx >= 0) {
          const [removed] = queuedJobs.splice(idx, 1);
          engine.release?.(removed.id);
          finalizeJob(removed, 'cancelled', null);
          return { jobId: targetId };
        }
        return {};
      }

      case 'removeJobs': {
        const res = store.deleteJobs(command.jobIds);
        reloadFromStore();
        publish();
        return res;
      }

      case 'removeJobItems': {
        const res = store.deleteJobItems(command.items);
        reloadFromStore();
        publish();
        return res;
      }

      case 'clearRecent': {
        const res = store.clearRecentJobs(command.scope);
        reloadFromStore();
        publish();
        return res;
      }

      case 'pause': {
        pauseRequested = true;
        paused = true;
        let hadRunning = false;
        for (const job of activeJobs) {
          if (job.status === 'running' || job.status === 'scanning' || job.status === 'pausing') {
            job.status = 'pausing';
            persistJob(job);
            hadRunning = true;
          }
        }
        publish();
        if (hadRunning) {
          for (const controller of activeAborts.values()) {
            controller.abort();
          }
        }
        return {};
      }

      case 'resume': {
        if (!toolsStatus?.ok) {
          await ensureToolsReady();
        }
        if (toolsStatus?.ok) {
          for (const qJob of queuedJobs) {
            if (qJob.status === 'blocked' && String(qJob.errorCode || '').startsWith('TOOLS_')) {
              qJob.status = 'queued';
              qJob.errorCode = null;
              persistJob(qJob);
            }
          }
        }
        pauseRequested = false;
        paused = false;
        publish();
        ensurePump();
        return {};
      }

      default:
        throw createServiceError('INVALID_COMMAND', `Unknown command: ${command.type}`);
    }
  }

  async function dispose() {
    if (disposed) return;
    disposing = true;
    pauseRequested = true;
    if (progressPublishTimer) {
      clearTimeout(progressPublishTimer);
      progressPublishTimer = null;
    }
    for (const controller of activeAborts.values()) {
      controller.abort();
    }
    if (runningJobPromises.size > 0) {
      await Promise.allSettled([...runningJobPromises]);
    }
    disposed = true;
    try {
      store.close();
    } catch {
      // ignore
    }
  }

  function getDownloadFolder(jobId = null) {
    const fs = require('node:fs');
    const jobDir = jobId ? engine.getJobDir?.(jobId) : null;
    if (jobDir && fs.existsSync(jobDir)) return jobDir;
    return engine.getRoot?.() || prefs.tempDir || null;
  }

  return {
    init,
    snapshot: buildSnapshot,
    dispatch,
    syncConcurrency,
    getDownloadFolder,
    dispose,
  };
}

module.exports = { createYoutubeService };
