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
 * Creates the per-account YouTube sync orchestrator service.
 * @param {{
 *   store: ReturnType<import('./store').openStore>,
 *   engine: ReturnType<import('./engine').createEngine>,
 *   adapter: ReturnType<import('./vaultAdapter').createVaultAdapter>,
 *   emit?: (snapshot: object) => void,
 *   sessionId: string,
 *   probeTools?: () => Promise<{ ok: boolean, errorCode?: string, versions?: object }>,
 * }} deps
 */
function createYoutubeService({ store, engine, adapter, emit, sessionId, probeTools }) {
  let revision = 0;
  let paused = false;
  let pauseRequested = false;
  let disposed = false;
  let disposing = false;
  let toolsStatus = { ok: true };
  let progress = null;
  let activeJob = null;
  let activeAbort = null;
  let pumpPromise = null;
  let retryFilterByJobId = new Map();
  let selectedFilterByJobId = new Map();
  let lastSyncedCountByPlaylistId = new Map();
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
  };
  let sourceModPromise = null;

  async function loadSource() {
    if (!sourceModPromise) sourceModPromise = import('./source.mjs');
    return sourceModPromise;
  }

  function nextJobId() {
    return `yt_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  }

  function findLockingJobForPlaylist(playlistId) {
    if (activeJob && activeJob.source.kind === 'playlist' && activeJob.source.id === playlistId) {
      return activeJob;
    }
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

  function buildSnapshot() {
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
        const activeSaved = (activeJob && activeJob.source?.kind === 'playlist' && activeJob.source?.id === pl.id)
          ? (activeJob.items || []).filter((it) => it.outcome === 'saved' || it.outcome === 'skipped').length
          : 0;
        const baseSynced = lastSyncedCountByPlaylistId.get(pl.id) ?? pl.synced ?? 0;
        const syncedCount = Math.max(baseSynced, activeSaved);
        return clonePlaylist(pl, playlistLiveStatus(pl, syncedCount), syncedCount);
      }),
      active: cloneJob(activeJob),
      queued: queuedJobs.map(cloneJob),
      recent: recentJobs.map(cloneJob),
      progress: progress ? { ...progress } : null,
    };
  }

  function publish() {
    if (disposed) return;
    revision += 1;
    if (typeof emit === 'function') {
      emit(buildSnapshot());
    }
  }

  function persistJob(job) {
    store.updateJob(job);
    const plIdx = playlists.findIndex((p) => job.source.kind === 'playlist' && p.id === job.source.id);
    if (plIdx >= 0 && !TERMINAL_STATUSES.has(job.status)) {
      playlists[plIdx] = { ...playlists[plIdx], status: job.status };
    }
  }

  async function getExistingIdsForConfig(config, candidateIds = []) {
    if (!config?.chatId) return new Set();
    if (typeof adapter.existingIds === 'function') {
      try {
        return await adapter.existingIds(config);
      } catch {
        return new Set();
      }
    }
    const found = new Set();
    for (const vid of candidateIds) {
      try {
        if (await adapter.has(config, vid)) found.add(vid);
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

  function pauseActiveJob(job, interruptedItem = null) {
    if (interruptedItem && interruptedItem.outcome === 'pending') {
      interruptedItem.stage = 'scan';
      interruptedItem.bytes = 0;
      interruptedItem.errorCode = null;
      interruptedItem.errorDetail = null;
    }
    job.status = 'paused';
    persistJob(job);
    paused = true;
    queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
    activeJob = null;
    activeAbort = null;
    progress = null;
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
    progress = null;

    activeJob = null;
    activeAbort = null;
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

  async function runSingleJob(job) {
    activeJob = job;
    const abort = new AbortController();
    activeAbort = abort;
    const signal = abort.signal;
    const retryOnlyIds = retryFilterByJobId.get(job.id) || null;
    const selectedOnlyIds = selectedFilterByJobId.get(job.id) || null;

    if (!toolsStatus?.ok) {
      job.status = 'blocked';
      job.errorCode = toolsStatus?.errorCode || 'TOOLS_MISSING';
      persistJob(job);
      paused = true;
      queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
      activeJob = null;
      activeAbort = null;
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
      queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
      activeJob = null;
      activeAbort = null;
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
            activeJob = null;
            activeAbort = null;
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

    for (let i = 0; i < job.items.length; i += 1) {
      const item = job.items[i];
      if (item.outcome === 'saved' || item.outcome === 'skipped') {
        continue;
      }
      if (signal.aborted) {
        if (disposing) {
          job.status = 'interrupted';
          persistJob(job);
          activeJob = null;
          activeAbort = null;
          return;
        }
        if (pauseRequested) {
          pauseActiveJob(job, item);
          return;
        }
        finalizeJob(job, 'cancelled', null);
        return;
      }

      // Reconcile against Vault index first (critical for recovery after crash & mobile dedup).
      try {
        if (await adapter.has(job.config, item.videoId)) {
          item.stage = 'verify';
          item.outcome = 'skipped';
          item.errorCode = null;
          persistJob(job);
          updateLivePlaylistProgress(job, item.videoId);
          publish();
          if (pauseRequested) {
            job.status = 'paused';
            persistJob(job);
            paused = true;
            queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
            activeJob = null;
            activeAbort = null;
            progress = null;
            publish();
            return;
          }
          continue;
        }
      } catch (err) {
        if (BLOCKING_ERROR_CODES.has(err?.code)) {
          job.status = 'blocked';
          job.errorCode = err.code;
          persistJob(job);
          paused = true;
          queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
          activeJob = null;
          activeAbort = null;
          progress = null;
          publish();
          return;
        }
      }

      // Prepare (download / merge)
      let prepared = null;
      let preserveStaging = false;
      try {
        item.stage = 'download';
        item.outcome = 'pending';
        item.errorCode = null;
        persistJob(job);
        progress = {
          videoId: item.videoId,
          stage: 'download',
          bytes: 0,
          totalBytes: null,
          speedBps: 0,
          etaSec: null,
          uploaderLabel: null,
          uploaderType: null,
        };
        publish();

        prepared = await engine.prepare(
          { id: item.videoId, title: item.title },
          job.config,
          job.id,
          signal,
          (p) => {
            item.stage = p.stage || item.stage;
            item.bytes = p.bytes || 0;
            item.totalBytes = p.totalBytes ?? null;
            progress = {
              videoId: item.videoId,
              stage: p.stage || 'download',
              bytes: p.bytes || 0,
              totalBytes: p.totalBytes ?? null,
              speedBps: p.speedBps || 0,
              etaSec: p.etaSec ?? null,
            };
            publish();
          },
        );

        // Upload & verify
        item.stage = job.config.encrypt ? 'encrypt' : 'upload';
        persistJob(job);
        progress = { videoId: item.videoId, stage: item.stage, bytes: 0, totalBytes: prepared.size || null, speedBps: 0, etaSec: null };
        publish();

        const uploadRes = await adapter.upload({
          config: job.config,
          video: { id: item.videoId, title: item.title },
          localPath: prepared.localPath,
          signal,
          onProgress: (p) => {
            item.stage = 'upload';
            progress = {
              videoId: item.videoId,
              stage: 'upload',
              bytes: Math.round((prepared.size || 0) * (p.fraction || 0)),
              totalBytes: prepared.size || null,
              speedBps: p.speedBps || 0,
              etaSec: null,
              uploaderLabel: p.uploaderLabel ?? progress?.uploaderLabel ?? null,
              uploaderType: p.uploaderType ?? progress?.uploaderType ?? null,
            };
            publish();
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
        progress = null;
        publish();
      } catch (err) {
        if (isAbortErr(err)) {
          if (disposing) {
            preserveStaging = true;
            job.status = 'interrupted';
            persistJob(job);
            activeJob = null;
            activeAbort = null;
            progress = null;
            return;
          }
          if (pauseRequested) {
            preserveStaging = true;
            pauseActiveJob(job, item);
            return;
          }
          finalizeJob(job, 'cancelled', null);
          return;
        }
        if (BLOCKING_ERROR_CODES.has(err?.code)) {
          preserveStaging = true;
          job.status = 'blocked';
          job.errorCode = err.code;
          item.errorCode = err.code;
          item.errorDetail = err?.message ? String(err.message).slice(0, 2000) : null;
          persistJob(job);
          paused = true;
          queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
          activeJob = null;
          activeAbort = null;
          progress = null;
          publish();
          return;
        }
        item.outcome = 'failed';
        item.errorCode = err?.code || 'UPLOAD_FAILED';
        item.errorDetail = err?.message ? String(err.message).slice(0, 2000) : null;
        persistJob(job);
        progress = null;
        publish();
      } finally {
        if (!preserveStaging) {
          engine.release?.(job.id);
        }
      }

      if (pauseRequested) {
        job.status = 'paused';
        persistJob(job);
        paused = true;
        queuedJobs = [job, ...queuedJobs.filter((j) => j.id !== job.id)];
        activeJob = null;
        activeAbort = null;
        progress = null;
        publish();
        return;
      }
    }

    const saved = job.items.filter((it) => it.outcome === 'saved' || it.outcome === 'skipped').length;
    const failed = job.items.filter((it) => it.outcome === 'failed').length;
    const finalStatus = failed === 0 ? 'completed' : (saved > 0 ? 'partial' : 'failed');
    finalizeJob(job, finalStatus, failed > 0 && saved === 0 ? 'JOB_FAILED' : null);
  }

  function ensurePump() {
    if (pumpPromise || disposed || paused || queuedJobs.length === 0) return;
    pumpPromise = (async () => {
      try {
        while (!disposed && !paused && queuedJobs.length > 0) {
          const next = queuedJobs.shift();
          if (!next || TERMINAL_STATUSES.has(next.status)) continue;
          await runSingleJob(next);
        }
      } finally {
        pumpPromise = null;
        if (!disposed && !paused && queuedJobs.length > 0) {
          ensurePump();
        }
      }
    })();
  }

  async function inspectWithCache(source, { force = false } = {}) {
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
    const videos = Array.isArray(raw?.videos) ? raw.videos : [];
    const info = {
      kind: source.kind,
      id: source.id,
      title: raw?.title || (source.kind === 'playlist' ? source.id : 'YouTube Video'),
      thumbnailUrl: raw?.thumbnailUrl || videos[0]?.thumbnailUrl || null,
      videos,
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
        if (!src || (src.kind !== 'video' && src.kind !== 'playlist') || !src.id) {
          throw createServiceError('INVALID_SOURCE', 'Invalid source');
        }
        const info = await inspectWithCache(src);
        if (disposed || disposing) {
          throw createServiceError('SESSION_DISPOSED', 'Session is disposed');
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
        if (activeJob && activeJob.id === targetId) {
          pauseRequested = false;
          activeAbort?.abort();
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
        if (activeJob && (activeJob.status === 'running' || activeJob.status === 'scanning' || activeJob.status === 'pausing')) {
          activeJob.status = 'paused';
          persistJob(activeJob);
          publish();
          activeAbort?.abort();
          return {};
        }
        publish();
        return {};
      }

      case 'resume': {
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
    activeAbort?.abort();
    if (pumpPromise) {
      await pumpPromise.catch(() => {});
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
    getDownloadFolder,
    dispose,
  };
}

module.exports = { createYoutubeService };
