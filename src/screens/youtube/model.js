import {
  inspectSourceUrl,
  parseSource,
  canonical,
  destination,
  normalizeFolder,
  YOUTUBE_SINGLE_VIDEOS_FOLDER,
} from '../../../electron/lib/youtube/source.mjs';

export { inspectSourceUrl, parseSource, canonical, destination, normalizeFolder, YOUTUBE_SINGLE_VIDEOS_FOLDER };

/**
 * Accepts only snapshots from the same session with a strictly newer revision,
 * or a brand-new session when no snapshot exists yet.
 */
export function acceptSnapshot(current, next) {
  if (!next || typeof next !== 'object') return current;
  if (!current || typeof current !== 'object') return next;
  if (next.sessionId !== current.sessionId) return current;
  if (Number(next.revision) <= Number(current.revision)) return current;
  return next;
}

/**
 * Computes job-level progress strictly from item outcomes (never divides by 0).
 */
export function progressSummary(items, total) {
  const list = Array.isArray(items) ? items : [];
  const processed = list.filter((it) => it && it.outcome && it.outcome !== 'pending').length;
  const denom = total == null ? null : Number(total);
  if (!denom || denom <= 0 || !Number.isFinite(denom)) {
    return { processed, percent: null };
  }
  const percent = Math.max(0, Math.min(100, Math.round((processed / denom) * 100)));
  return { processed, percent };
}

/**
 * Counts outcomes in a job's item list.
 */
export function itemOutcomeCounts(items) {
  let saved = 0;
  let skipped = 0;
  let failed = 0;
  for (const it of Array.isArray(items) ? items : []) {
    if (it?.outcome === 'saved') saved += 1;
    else if (it?.outcome === 'skipped') skipped += 1;
    else if (it?.outcome === 'failed') failed += 1;
  }
  return { saved, skipped, failed };
}

/**
 * Validates and builds an enqueue command from raw URL input, mixed scope, and config.
 */
export function buildRequest(rawUrl, scope, config) {
  let source;
  try {
    source = parseSource(rawUrl, scope === 'playlist' ? 'playlist' : 'video');
  } catch (err) {
    return { ok: false, errorCode: err?.code || 'INVALID_URL' };
  }

  const chatId = String(config?.chatId ?? '').trim();
  if (!chatId || !/^-?\d+$/.test(chatId)) {
    return { ok: false, errorCode: 'MISSING_TARGET_VAULT' };
  }

  let folder;
  try {
    folder = config?.folder && String(config.folder).trim()
      ? normalizeFolder(config.folder)
      : destination(
        source,
        config?.title || source.id,
        source.kind === 'video' ? config?.customVideoFolder : config?.customPlaylistFolder,
      );
  } catch (err) {
    return { ok: false, errorCode: err?.code || 'INVALID_FOLDER' };
  }

  const quality = [360, 480, 720, 1080].includes(Number(config?.quality)) ? Number(config.quality) : 1080;
  const command = {
    type: 'enqueue',
    source,
    config: {
      chatId,
      folder,
      quality,
      encrypt: Boolean(config?.encrypt),
    },
  };
  if (typeof config?.title === 'string' && config.title.trim()) {
    command.title = config.title.trim();
  }
  if (Array.isArray(config?.selectedIds) && config.selectedIds.length > 0) {
    command.selectedIds = [...new Set(config.selectedIds.map((id) => String(id).trim()).filter(Boolean))];
  }
  return { ok: true, command };
}

const ESTIMATED_BITRATE_BPS = {
  1080: 4_500_000,
  720: 2_500_000,
  480: 1_200_000,
  360: 700_000,
};

/**
 * Resolves exact byte size from `video.qualitySizeBytes[quality]` when available,
 * or falls back to a bitrate-based estimate using `video.durationSec`.
 * @returns {{ bytes: number | null, exact: boolean }}
 */
export function resolveVideoSizeForQuality(video, quality = 1080) {
  const q = Number(quality) || 1080;
  const exactBytes = Number(video?.qualitySizeBytes?.[q]);
  if (Number.isFinite(exactBytes) && exactBytes > 0) {
    return { bytes: exactBytes, exact: true };
  }
  const dur = Number(video?.durationSec);
  const bitrate = ESTIMATED_BITRATE_BPS[q] || ESTIMATED_BITRATE_BPS[720];
  if (Number.isFinite(dur) && dur > 0) {
    return { bytes: Math.round((bitrate / 8) * dur), exact: false };
  }
  return { bytes: null, exact: false };
}

/**
 * Summarizes count and total byte size for currently selected preview videos at `quality`.
 */
export function summarizeSelectedVideos(videos, selectedIds, quality = 1080) {
  const list = Array.isArray(videos) ? videos : [];
  const selectedSet = selectedIds instanceof Set ? selectedIds : new Set(Array.isArray(selectedIds) ? selectedIds : []);
  let selectedCount = 0;
  let totalBytes = 0;
  let anySize = false;
  let allExact = true;

  for (const v of list) {
    if (!v || !selectedSet.has(v.id)) continue;
    selectedCount += 1;
    const sz = resolveVideoSizeForQuality(v, quality);
    if (sz.bytes != null && sz.bytes > 0) {
      totalBytes += sz.bytes;
      anySize = true;
      if (!sz.exact) allExact = false;
    } else {
      allExact = false;
    }
  }

  return {
    selectedCount,
    totalCount: list.length,
    totalBytes: anySize ? totalBytes : null,
    exact: anySize && allExact,
  };
}

const TRUSTED_THUMB_HOSTS = new Set([
  'img.youtube.com',
  'yt3.ggpht.com',
  'yt3.googleusercontent.com',
]);
const VALID_VIDEO_ID_RE = /^[A-Za-z0-9_-]+$/;

function isTrustedThumbnailUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'ytimg.com' || host.endsWith('.ytimg.com') || TRUSTED_THUMB_HOSTS.has(host);
  } catch {
    return false;
  }
}

/**
 * Resolves a safe HTTPS YouTube thumbnail URL from explicit metadata or falls back
 * to `https://i.ytimg.com/vi/<videoId>/mqdefault.jpg` for valid video IDs.
 */
export function resolveYoutubeThumbnailUrl(explicitUrl, videoId) {
  const candidate = typeof explicitUrl === 'string' ? explicitUrl.trim() : '';
  if (candidate && isTrustedThumbnailUrl(candidate)) {
    return candidate;
  }
  const safeId = String(videoId || '').trim();
  if (safeId && VALID_VIDEO_ID_RE.test(safeId)) {
    return `https://i.ytimg.com/vi/${safeId}/mqdefault.jpg`;
  }
  return null;
}

/**
 * Computes consistent visual tone, translation key, and optional percentage for a job item.
 * Unstarted pending items with stage 'scan' render as 'ytStatusQueued' instead of 'Đang quét'.
 */
export function getJobItemStatus(item, progress) {
  if (!item) {
    return { tone: 'muted', key: 'ytStatusQueued', errorCode: null, percent: null };
  }
  if (item.outcome === 'skipped') {
    return { tone: 'success', key: 'ytOutcomeSkippedExisting', errorCode: null, percent: null };
  }
  if (item.outcome === 'saved') {
    return { tone: 'success', key: 'ytOutcome_saved', errorCode: null, percent: null };
  }
  if (item.outcome === 'failed') {
    return { tone: 'danger', key: null, errorCode: item.errorCode || null, percent: null };
  }

  const isActive = Boolean(progress && progress.videoId === item.videoId);
  if (isActive) {
    const stage = progress.stage || item.stage || 'download';
    const pct = progress.totalBytes > 0
      ? Math.max(0, Math.min(100, Math.round((progress.bytes / progress.totalBytes) * 100)))
      : null;
    return { tone: 'primary', key: `ytStage_${stage}`, errorCode: null, percent: pct };
  }

  if (item.stage === 'scan') {
    return { tone: 'muted', key: 'ytStatusQueued', errorCode: null, percent: null };
  }
  return { tone: 'muted', key: `ytStage_${item.stage}`, errorCode: null, percent: null };
}

/**
 * Picks the best representative video ID for a job's 16:9 thumbnail.
 */
export function resolveJobThumbnailVideoId(job) {
  if (!job) return null;
  if (job.source?.kind === 'video' && job.source?.id) return String(job.source.id);
  const firstItemId = job.items?.[0]?.videoId;
  return firstItemId ? String(firstItemId) : null;
}

/**
 * Splits recent terminal jobs into Errors and History tabs.
 * Partial jobs appear in both so users can retry failed videos and still see completed ones.
 */
export function splitRecentJobs(recent = []) {
  const list = Array.isArray(recent) ? recent : [];
  const errorJobs = [];
  const historyJobs = [];

  for (const job of list) {
    if (!job) continue;
    const hasFailedIds = Array.isArray(job.failedIds) && job.failedIds.length > 0;
    if (job.status === 'failed' || job.status === 'partial' || hasFailedIds) {
      errorJobs.push(job);
    }
    if (job.status === 'completed' || job.status === 'cancelled' || job.status === 'partial') {
      historyJobs.push(job);
    }
  }
  return { errorJobs, historyJobs };
}

/**
 * Classifies a queued/active job into a 2-phase pipeline filter stage.
 */
export function classifyYoutubeQueueStage(job, isActive, progress) {
  if (!job || !isActive) return 'waiting';
  const stage = progress?.stage || 'download';
  if (stage === 'upload' || stage === 'encrypt' || stage === 'verify') {
    return 'telegram';
  }
  return 'youtube';
}

/**
 * Filters YouTube activity rows by search query and optional pipeline stage filter.
 */
export function filterYoutubeActivityItems(
  items = [],
  { query = '', stageFilter = 'all', getTitle, getDest, getStage } = {},
) {
  const list = Array.isArray(items) ? items : [];
  const q = String(query || '').trim().toLowerCase();
  const stage = String(stageFilter || 'all');

  return list.filter((item) => {
    if (stage !== 'all' && typeof getStage === 'function' && getStage(item) !== stage) {
      return false;
    }
    if (!q) return true;
    const title = typeof getTitle === 'function' ? String(getTitle(item) || '').toLowerCase() : '';
    const dest = typeof getDest === 'function' ? String(getDest(item) || '').toLowerCase() : '';
    return title.includes(q) || dest.includes(q);
  });
}

/**
 * Classifies a flattened YouTube queue row into a 2-phase pipeline filter stage.
 */
export function classifyYoutubeQueueRowStage(row, progress) {
  if (!row) return 'waiting';
  const isScanningFallback = Boolean(row.isJobActive && !row.item && row.jobStatus === 'scanning');
  if (!row.isActiveVideo && !isScanningFallback) return 'waiting';
  const stage = progress?.stage || row.stage || 'download';
  if (stage === 'upload' || stage === 'encrypt' || stage === 'verify') {
    return 'telegram';
  }
  return 'youtube';
}

/**
 * Flattens YouTube snapshot jobs (active, queued, recent) into per-video rows
 * across Queue, Errors, and History tabs so each video appears independently.
 */
export function flattenYoutubeActivity(snapshot) {
  const queueRows = [];
  const errorRows = [];
  const historyRows = [];

  if (!snapshot || typeof snapshot !== 'object') {
    return { queueRows, errorRows, historyRows };
  }

  const progress = snapshot.progress || null;
  const activeJob = snapshot.active || null;
  const queued = Array.isArray(snapshot.queued) ? snapshot.queued : [];
  const recent = Array.isArray(snapshot.recent) ? snapshot.recent : [];

  const processJob = (job, { isActive = false, isQueued = false } = {}) => {
    if (!job) return;
    const isTerminal = !isActive && !isQueued;
    const playlistTitle = job.source?.kind === 'playlist' ? (job.title || job.source?.id) : null;
    const items = Array.isArray(job.items) ? job.items : [];

    if (items.length > 0) {
      for (const item of items) {
        if (!item) continue;
        const isActiveVideo = Boolean(isActive && progress?.videoId && progress.videoId === item.videoId);
        const row = {
          key: `${job.id}:${item.videoId}`,
          jobId: job.id,
          videoId: item.videoId,
          title: item.title || job.title || item.videoId,
          playlistTitle,
          config: job.config,
          stage: item.stage || 'scan',
          outcome: item.outcome || 'pending',
          errorCode: item.errorCode || job.errorCode || null,
          errorDetail: item.errorDetail || null,
          destPath: item.destPath || null,
          isActiveVideo,
          isJobActive: Boolean(isActive),
          isTerminal,
          jobStatus: job.status,
          retryAllowed: job.retryAllowed !== false,
          timestamp: job.endedAt || job.createdAt || null,
          job,
          item,
        };

        if (item.outcome === 'failed') {
          errorRows.push(row);
        } else if (item.outcome === 'saved' || item.outcome === 'skipped') {
          historyRows.push(row);
        } else if (isActive || isQueued) {
          queueRows.push(row);
        }
      }
      return;
    }

    // Fallback single row for unscanned or inspect-failed jobs with no items
    const fallbackRow = {
      key: job.id,
      jobId: job.id,
      videoId: resolveJobThumbnailVideoId(job),
      title: job.title || job.source?.id || '',
      playlistTitle,
      config: job.config,
      stage: job.status === 'scanning' ? 'scan' : 'download',
      outcome: isActive || isQueued ? 'pending' : (job.status === 'failed' ? 'failed' : 'saved'),
      errorCode: job.errorCode || null,
      errorDetail: null,
      destPath: null,
      isActiveVideo: Boolean(isActive),
      isJobActive: Boolean(isActive),
      isTerminal,
      jobStatus: job.status,
      retryAllowed: job.retryAllowed !== false,
      timestamp: job.endedAt || job.createdAt || null,
      job,
      item: null,
    };

    if (isActive || isQueued) {
      queueRows.push(fallbackRow);
    } else if (job.status === 'failed') {
      errorRows.push(fallbackRow);
    } else {
      historyRows.push(fallbackRow);
    }
  };

  if (activeJob) processJob(activeJob, { isActive: true });
  for (const job of queued) processJob(job, { isQueued: true });
  for (const job of recent) processJob(job, { isActive: false, isQueued: false });

  // Keep the currently executing video pinned at the top of the queue.
  queueRows.sort((a, b) => {
    if (a.isActiveVideo !== b.isActiveVideo) return a.isActiveVideo ? -1 : 1;
    if (a.isJobActive !== b.isJobActive) return a.isJobActive ? -1 : 1;
    return 0;
  });

  return { queueRows, errorRows, historyRows };
}

const VALID_PIPELINE_STAGES = new Set(['scan', 'download', 'merge', 'encrypt', 'upload', 'verify']);

const PIPELINE_DETAIL_KEYS = {
  scan: 'ytStageDetailScan',
  download: 'ytPipelineYoutubeLabel',
  merge: 'ytStageDetailMerge',
  encrypt: 'ytStageDetailEncrypt',
  upload: 'ytStageDetailUpload',
  verify: 'ytStageDetailVerify',
};

const PIPELINE_BADGES = {
  scan: 'yt-dlp',
  merge: 'FFmpeg',
  encrypt: 'TVENC',
};

/**
 * Resolves the multi-stage pipeline view-model (stepper, tone, indeterminate state,
 * clamped percent, label/detail i18n keys, and engine badge) for a YouTube video row
 * or live activity strip.
 */
export function resolveYoutubePipelineState({
  stage,
  encrypt = false,
  bytes = 0,
  totalBytes = null,
  isScanning = false,
} = {}) {
  const normalizedStage = VALID_PIPELINE_STAGES.has(stage)
    ? stage
    : (isScanning ? 'scan' : 'download');

  const includeEncrypt = Boolean(encrypt) || normalizedStage === 'encrypt';
  const rawSteps = [
    { id: 'download', labelKey: 'ytStepDownload' },
    { id: 'merge', labelKey: 'ytStepMerge' },
  ];
  if (includeEncrypt) {
    rawSteps.push({ id: 'encrypt', labelKey: 'ytStepEncrypt' });
  }
  rawSteps.push({ id: 'upload', labelKey: 'ytStepUpload' });

  let stepIndex = -1;
  if (normalizedStage === 'scan') stepIndex = -1;
  else if (normalizedStage === 'download') stepIndex = 0;
  else if (normalizedStage === 'merge') stepIndex = 1;
  else if (normalizedStage === 'encrypt') stepIndex = 2;
  else if (normalizedStage === 'upload') stepIndex = includeEncrypt ? 3 : 2;
  else if (normalizedStage === 'verify') stepIndex = includeEncrypt ? 4 : 3;

  const steps = rawSteps.map((step, idx) => ({
    ...step,
    status: stepIndex > idx ? 'done' : stepIndex === idx ? 'active' : 'pending',
  }));

  const numericTotal = Number(totalBytes);
  const hasTotals = Number.isFinite(numericTotal) && numericTotal > 0;
  const isDeterminateStage = normalizedStage === 'download' || normalizedStage === 'upload';
  const indeterminate = !isDeterminateStage || !hasTotals;
  const percent = indeterminate
    ? null
    : Math.max(0, Math.min(100, Math.round(((Number(bytes) || 0) / numericTotal) * 100)));

  let tone = 'primary';
  if (normalizedStage === 'merge') tone = 'warning';
  else if (normalizedStage === 'upload' || normalizedStage === 'verify') tone = 'success';

  return {
    stage: normalizedStage,
    tone,
    labelKey: `ytStage_${normalizedStage}`,
    detailKey: PIPELINE_DETAIL_KEYS[normalizedStage] || 'ytPipelineYoutubeLabel',
    badgeText: PIPELINE_BADGES[normalizedStage] || null,
    indeterminate,
    percent,
    steps,
  };
}
