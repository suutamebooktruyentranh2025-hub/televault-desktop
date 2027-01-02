const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn: defaultSpawn } = require('node:child_process');
const { checkDiskSpaceForBytes } = require('../diskSpace');
const { createStaging } = require('./staging');

function createYoutubeError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

const VALID_THUMB_ID_RE = /^[A-Za-z0-9_-]+$/;

function pickThumbnailUrl(entry, videoId) {
  const direct = typeof entry?.thumbnail === 'string' ? entry.thumbnail.trim() : '';
  if (direct.startsWith('https://')) return direct;

  const thumbs = Array.isArray(entry?.thumbnails)
    ? entry.thumbnails.filter((t) => typeof t?.url === 'string' && t.url.trim().startsWith('https://'))
    : [];
  if (thumbs.length > 0) {
    const medium = thumbs.find((t) => {
      const w = Number(t?.width) || 0;
      return w >= 240 && w <= 480;
    });
    return (medium || thumbs[thumbs.length - 1]).url.trim();
  }

  const safeId = String(videoId || '').trim();
  if (safeId && VALID_THUMB_ID_RE.test(safeId)) {
    return `https://i.ytimg.com/vi/${safeId}/mqdefault.jpg`;
  }
  return null;
}

function isAbortError(err) {
  return err?.code === 'CANCELLED' || err?.name === 'AbortError';
}

function normalizeFormat(f) {
  const id = String(f?.format_id ?? f?.id ?? '').trim();
  const ext = String(f?.ext || '').toLowerCase();
  const vcodec = String(f?.vcodec || '').toLowerCase();
  const acodec = String(f?.acodec || '').toLowerCase();
  const height = Number(f?.height) || 0;
  const size = Number(f?.filesize ?? f?.filesize_approx ?? f?.size ?? 0) || 0;
  const tbr = Number(f?.tbr) || 0;
  const hasExplicitAudio = typeof f?.audio === 'boolean' ? f.audio : null;
  const hasAudio = hasExplicitAudio !== null
    ? hasExplicitAudio
    : (acodec !== '' && acodec !== 'none');
  const hasVideo = vcodec === ''
    ? (height > 0 || !ext.startsWith('m4a'))
    : (vcodec !== 'none');
  return { id, ext, vcodec, acodec, height, size, tbr, hasAudio, hasVideo };
}

function isCompatibleVideoCodec(vcodec) {
  if (!vcodec) return true;
  return vcodec.startsWith('avc') || vcodec.includes('h264');
}

function isCompatibleAudioCodec(acodec) {
  if (!acodec) return true;
  return acodec.startsWith('mp4a') || acodec.includes('aac');
}

/**
 * Selects the highest compatible MP4 video (and optional AAC/M4A audio) stream pair
 * not exceeding `quality`. Prefers muxed MP4 with audio when tied at top height.
 * @param {Array<object>} formats
 * @param {number} quality
 * @returns {{ videoId: string, audioId?: string, videoSize?: number, audioSize?: number }}
 */
function selectStreams(formats, quality = 1080) {
  const cap = Number(quality) || 1080;
  const normalized = (Array.isArray(formats) ? formats : [])
    .map(normalizeFormat)
    .filter((f) => f.id);

  const mp4Videos = normalized.filter(
    (f) => f.hasVideo && f.ext === 'mp4' && isCompatibleVideoCodec(f.vcodec) && (f.height === 0 || f.height <= cap),
  );
  if (mp4Videos.length === 0) {
    throw createYoutubeError('NO_FORMAT', `NO_FORMAT: no compatible MP4 format at or below ${cap}p`);
  }

  const muxed = mp4Videos.filter((f) => f.hasAudio);
  const videoOnly = mp4Videos.filter((f) => !f.hasAudio);
  const compatAudios = normalized
    .filter((f) => !f.hasVideo && f.hasAudio && (f.ext === 'm4a' || f.ext === 'mp4') && isCompatibleAudioCodec(f.acodec))
    .sort((a, b) => b.size - a.size);

  const sortByQuality = (a, b) => {
    const hDiff = b.height - a.height;
    if (hDiff !== 0) return hDiff;
    if (a.hasAudio !== b.hasAudio) return a.hasAudio ? -1 : 1;
    return b.size - a.size;
  };

  const candidates = [];
  for (const v of muxed) candidates.push({ video: v, audio: null });
  for (const v of videoOnly) {
    candidates.push({ video: v, audio: compatAudios[0] || null });
  }
  candidates.sort((a, b) => sortByQuality(a.video, b.video));

  const picked = candidates[0];
  if (!picked) {
    throw createYoutubeError('NO_FORMAT', 'NO_FORMAT');
  }
  const result = { videoId: picked.video.id, audioId: picked.audio ? picked.audio.id : undefined };
  return result;
}

function estimateFormatBytes(format, durationSec) {
  if (!format) return 0;
  if (format.size > 0) return format.size;
  if (format.tbr > 0 && durationSec > 0) {
    return Math.round(((format.tbr * 1000) / 8) * durationSec);
  }
  return 0;
}

function estimateStreamBytes(formats, selection, durationSec = 0) {
  const list = Array.isArray(formats) ? formats.map(normalizeFormat) : [];
  const v = list.find((f) => f.id === selection.videoId);
  const a = selection.audioId ? list.find((f) => f.id === selection.audioId) : null;
  return estimateFormatBytes(v, durationSec) + estimateFormatBytes(a, durationSec);
}

/**
 * Computes estimated/exact total bytes for each supported quality cap (360/480/720/1080).
 * @param {Array<object>} formats
 * @param {number | null | undefined} [durationSec]
 * @returns {Record<number, number>}
 */
function computeQualitySizeMap(formats, durationSec = 0) {
  const result = {};
  const list = Array.isArray(formats) ? formats : [];
  if (list.length === 0) return result;
  for (const q of [360, 480, 720, 1080]) {
    try {
      const sel = selectStreams(list, q);
      const bytes = estimateStreamBytes(list, sel, Number(durationSec) || 0);
      if (bytes > 0) result[q] = bytes;
    } catch {
      // quality unavailable for this format list
    }
  }
  return result;
}

function killProcessTree(proc) {
  if (!proc) return;
  try {
    proc.kill?.('SIGTERM');
  } catch { /* ignore */ }
  setTimeout(() => {
    try {
      proc.kill?.('SIGKILL');
    } catch { /* ignore */ }
  }, 150).unref?.();
}

const NON_RETRYABLE_DOWNLOAD_ERRORS = new Set([
  'CANCELLED',
  'ERR_INSUFFICIENT_DISK_SPACE',
  'VIDEO_PRIVATE',
  'LIVE_NOT_SUPPORTED',
  'NO_FORMAT',
  'TOOLS_MISSING',
]);

let cachedAutoJsRuntime;

/**
 * Strips ERROR: prefix, redacts local absolute Unix/Windows paths, collapses whitespace,
 * and caps length at 300 characters so stderr diagnostics are safe to surface.
 * @param {string} rawLine
 * @returns {string}
 */
function sanitizeStderrError(rawLine) {
  const cleaned = String(rawLine || '')
    .trim()
    .replace(/^ERROR:\s*/i, '')
    .replace(/(?:[A-Za-z]:\\|\/(?:Users|home|var|tmp|private)\/)[^\s'"]+/g, '<path>')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > 300 ? `${cleaned.slice(0, 297)}...` : cleaned;
}

function isExecutableFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32' && (stat.mode & 0o111) === 0) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Detects a JavaScript runtime (`deno` or `node`) for yt-dlp `--js-runtimes`.
 * Passing `explicitRuntime` overrides auto-detection (`null` disables it).
 * @param {string | null | undefined} explicitRuntime
 * @returns {string | null}
 */
function detectJsRuntime(explicitRuntime) {
  if (explicitRuntime !== undefined) {
    return explicitRuntime || null;
  }
  if (cachedAutoJsRuntime !== undefined) {
    return cachedAutoJsRuntime;
  }

  const isWin = process.platform === 'win32';
  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const candidates = [];
  for (const name of ['deno', 'node']) {
    const binName = isWin ? `${name}.exe` : name;
    for (const dir of pathDirs) {
      candidates.push({ name, filePath: path.join(dir, binName) });
    }
  }
  if (process.platform === 'darwin') {
    candidates.push(
      { name: 'node', filePath: '/opt/homebrew/bin/node' },
      { name: 'node', filePath: '/usr/local/bin/node' },
      { name: 'deno', filePath: '/opt/homebrew/bin/deno' },
      { name: 'deno', filePath: '/usr/local/bin/deno' },
    );
  }

  let found = null;
  for (const cand of candidates) {
    if (isExecutableFile(cand.filePath)) {
      found = `${cand.name}:${cand.filePath}`;
      break;
    }
  }
  cachedAutoJsRuntime = found;
  return found;
}

function sleepAbortable(ms, signal) {
  if (!(ms > 0)) {
    return signal?.aborted
      ? Promise.reject(createYoutubeError('CANCELLED', 'Cancelled'))
      : Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createYoutubeError('CANCELLED', 'Cancelled'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(createYoutubeError('CANCELLED', 'Cancelled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function runCommand(spawnFn, cmd, args, { signal, timeoutMs = 180000, resetTimeoutOnProgress = false, onStdoutLine, errorCode = 'DOWNLOAD_FAILED' } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createYoutubeError('CANCELLED', 'Cancelled'));
      return;
    }
    let settled = false;
    let stdoutBuf = '';
    let lineRemainder = '';
    let stderrRemainder = '';
    let lastErrorLine = '';
    let lastNonWarningLine = '';
    let stderrFlag = '';
    let timer = null;

    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(val);
    };

    const resetTimer = () => {
      if (settled) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        finish(reject, createYoutubeError('TIMEOUT', 'Command timed out'));
        killProcessTree(proc);
      }, timeoutMs);
    };

    let proc;
    try {
      proc = spawnFn(cmd, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(createYoutubeError(errorCode, err?.code || errorCode));
      return;
    }

    const onAbort = () => {
      finish(reject, createYoutubeError('CANCELLED', 'Cancelled'));
      killProcessTree(proc);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    resetTimer();

    proc.stdout?.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (stdoutBuf.length < 16 * 1024 * 1024) {
        stdoutBuf += text;
      }
      if (resetTimeoutOnProgress && text.trim()) {
        resetTimer();
      }
      if (onStdoutLine) {
        lineRemainder += text;
        const lines = lineRemainder.split(/\r?\n/);
        lineRemainder = lines.pop() || '';
        for (const line of lines) {
          if (line.trim()) onStdoutLine(line);
        }
      }
    });

    const recordStderrLine = (rawLine) => {
      const line = String(rawLine || '').trim();
      if (!line) return;
      if (/^ERROR:/i.test(line)) {
        lastErrorLine = line;
      } else if (!/^WARNING:/i.test(line) && !line.startsWith('[')) {
        lastNonWarningLine = line;
      }
    };

    // Never expose raw stderr; only inspect known tokens and retain a sanitized ERROR line.
    proc.stderr?.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (/no space left on device|ENOSPC/i.test(text)) {
        stderrFlag = 'ENOSPC';
      } else if (/private video/i.test(text)) {
        stderrFlag = 'VIDEO_PRIVATE';
      } else if (/live event/i.test(text)) {
        stderrFlag = 'LIVE_NOT_SUPPORTED';
      }
      stderrRemainder += text;
      const lines = stderrRemainder.split(/\r?\n/);
      stderrRemainder = lines.pop() || '';
      for (const line of lines) {
        recordStderrLine(line);
      }
    });

    proc.on('error', (err) => {
      if (err?.code === 'ENOSPC') {
        finish(reject, createYoutubeError('ERR_INSUFFICIENT_DISK_SPACE', 'Insufficient disk space'));
        return;
      }
      finish(reject, createYoutubeError(errorCode, err?.code || errorCode));
    });

    proc.on('close', (code) => {
      if (lineRemainder.trim() && onStdoutLine) {
        onStdoutLine(lineRemainder);
      }
      if (stderrRemainder.trim()) {
        recordStderrLine(stderrRemainder);
      }
      if (code === 0) {
        finish(resolve, { stdout: stdoutBuf });
        return;
      }
      if (stderrFlag === 'ENOSPC') {
        finish(reject, createYoutubeError('ERR_INSUFFICIENT_DISK_SPACE', 'Insufficient disk space'));
        return;
      }
      if (stderrFlag === 'VIDEO_PRIVATE') {
        finish(reject, createYoutubeError('VIDEO_PRIVATE', 'Video is private'));
        return;
      }
      if (stderrFlag === 'LIVE_NOT_SUPPORTED') {
        finish(reject, createYoutubeError('LIVE_NOT_SUPPORTED', 'Active livestream is not supported'));
        return;
      }
      const detail = sanitizeStderrError(lastErrorLine || lastNonWarningLine);
      const message = detail ? `${errorCode} (exit ${code}): ${detail}` : `${errorCode} (exit ${code})`;
      finish(reject, createYoutubeError(errorCode, message));
    });
  });
}

function parseProgressLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed.startsWith('{')) return null;
  const jsonSafe = trimmed.replace(/(:\s*)(?:NA|None|nan|Infinity|-Infinity)(?=\s*[,}])/gi, '$1null');
  try {
    const obj = JSON.parse(jsonSafe);
    if (obj && typeof obj.downloaded_bytes === 'number') {
      return {
        bytes: obj.downloaded_bytes,
        totalBytes: typeof obj.total_bytes === 'number'
          ? obj.total_bytes
          : (typeof obj.total_bytes_estimate === 'number' ? obj.total_bytes_estimate : null),
        speedBps: typeof obj.speed === 'number' ? obj.speed : 0,
        etaSec: typeof obj.eta === 'number' ? obj.eta : null,
      };
    }
  } catch {
    // ignore non-JSON lines
  }
  return null;
}

/**
 * Creates the YouTube inspect/download/remux engine.
 * @param {{
 *   tools: { downloader: string, ffmpeg: string },
 *   spawn?: typeof defaultSpawn,
 *   checkSpace?: typeof checkDiskSpaceForBytes,
 *   root: string,
 *   timeoutMs?: number,
 *   maxDownloadRetries?: number,
 *   retryDelayMs?: number,
 *   jsRuntime?: string | null,
 * }} opts
 */
function createEngine({
  tools,
  spawn = defaultSpawn,
  checkSpace = checkDiskSpaceForBytes,
  root,
  timeoutMs = 180000,
  maxDownloadRetries = 2,
  retryDelayMs = 1500,
  jsRuntime,
}) {
  const defaultRoot = path.resolve(String(root));
  let staging = createStaging(defaultRoot);
  const jobStagingMap = new Map();
  let sourceModPromise = null;
  const resolvedJsRuntime = detectJsRuntime(jsRuntime);

  const withJsRuntime = (args) => (
    resolvedJsRuntime ? ['--js-runtimes', resolvedJsRuntime, ...args] : args
  );

  function setRoot(nextRoot) {
    const trimmed = typeof nextRoot === 'string' ? nextRoot.trim() : '';
    const target = trimmed ? path.resolve(trimmed) : defaultRoot;
    if (target !== staging.root) {
      staging = createStaging(target);
    }
    return staging.root;
  }

  async function getCanonicalUrl(source) {
    if (!sourceModPromise) sourceModPromise = import('./source.mjs');
    const { canonical } = await sourceModPromise;
    return canonical(source);
  }

  function ensureSpace(requiredBytes, targetDir, context) {
    if (!(Number(requiredBytes) > 0)) return;
    const res = checkSpace({ requiredBytes, targetDir, context });
    if (res && res.ok === false) {
      throw res.error || createYoutubeError('ERR_INSUFFICIENT_DISK_SPACE', 'Insufficient disk space');
    }
  }

  async function inspect(source, signal) {
    if (!tools?.downloader) {
      throw createYoutubeError('TOOLS_MISSING', 'YouTube tools missing');
    }
    const url = await getCanonicalUrl(source);
    const args = ['--ignore-config', '--no-warnings', '--dump-single-json'];
    if (source.kind === 'playlist' || source.kind === 'channel_playlists') {
      args.push('--flat-playlist');
    }
    args.push(url);

    const { stdout } = await runCommand(spawn, tools.downloader, withJsRuntime(args), {
      signal,
      timeoutMs,
      errorCode: 'INSPECT_FAILED',
    });

    let data;
    try {
      data = JSON.parse(stdout);
    } catch {
      throw createYoutubeError('INSPECT_FAILED', 'INSPECT_FAILED: Invalid JSON metadata');
    }

    if (!data || typeof data !== 'object') {
      throw createYoutubeError('INSPECT_FAILED', 'Empty metadata');
    }

    if (source.kind === 'channel_playlists') {
      const seen = new Set();
      const playlists = [];
      for (const entry of Array.isArray(data.entries) ? data.entries : []) {
        let pid = '';
        const rawEntryId = String(entry?.id || '').trim();
        const urlCandidate = String(entry?.url || entry?.webpage_url || '').trim();
        if (urlCandidate) {
          try {
            const parsedUrl = new URL(urlCandidate);
            const listParam = String(parsedUrl.searchParams.get('list') || '').trim();
            if (listParam && VALID_THUMB_ID_RE.test(listParam)) {
              pid = listParam;
            }
          } catch {
            // ignore non-URL entry fields
          }
        }
        if (!pid && rawEntryId && VALID_THUMB_ID_RE.test(rawEntryId) && !rawEntryId.startsWith('UC')) {
          pid = rawEntryId;
        }
        if (!pid || seen.has(pid)) continue;
        seen.add(pid);
        const videoCount = Number.isFinite(Number(entry?.playlist_count)) && Number(entry.playlist_count) >= 0
          ? Number(entry.playlist_count)
          : null;
        playlists.push({
          id: pid,
          title: String(entry?.title || pid),
          thumbnailUrl: pickThumbnailUrl(entry, null),
          videoCount,
        });
      }
      return {
        kind: 'channel_playlists',
        id: source.id,
        title: String(data.title || source.id),
        thumbnailUrl: pickThumbnailUrl(data, null),
        playlists,
      };
    }

    if (source.kind === 'playlist') {
      const seen = new Set();
      const videos = [];
      for (const entry of Array.isArray(data.entries) ? data.entries : []) {
        const id = String(entry?.id || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const dur = typeof entry?.duration === 'number' ? entry.duration : null;
        const sizeMap = Array.isArray(entry?.formats) ? computeQualitySizeMap(entry.formats, dur) : null;
        videos.push({
          id,
          title: String(entry?.title || 'YouTube Video'),
          availability: entry?.availability || 'public',
          durationSec: dur,
          isLive: Boolean(entry?.is_live),
          thumbnailUrl: pickThumbnailUrl(entry, id),
          qualitySizeBytes: sizeMap && Object.keys(sizeMap).length > 0 ? sizeMap : null,
        });
      }
      return {
        title: String(data.title || 'YouTube Playlist'),
        thumbnailUrl: pickThumbnailUrl(data, videos[0]?.id) || videos[0]?.thumbnailUrl || null,
        videos,
      };
    }

    const vid = String(data.id || source.id).trim();
    const vidDur = typeof data.duration === 'number' ? data.duration : null;
    const vidSizes = Array.isArray(data.formats) ? computeQualitySizeMap(data.formats, vidDur) : null;
    return {
      title: String(data.title || 'YouTube Video'),
      videos: [
        {
          id: vid,
          title: String(data.title || 'YouTube Video'),
          availability: data.availability || 'public',
          durationSec: vidDur,
          isLive: Boolean(data.is_live),
          thumbnailUrl: pickThumbnailUrl(data, vid),
          qualitySizeBytes: vidSizes && Object.keys(vidSizes).length > 0 ? vidSizes : null,
        },
      ],
      formats: Array.isArray(data.formats) ? data.formats : [],
    };
  }

  async function downloadFormat(url, formatId, outPath, { signal, onProgress }) {
    const args = withJsRuntime([
      '--ignore-config',
      '--no-warnings',
      '--no-playlist',
      '--continue',
      '--newline',
      '--progress-template',
      '{"status":"%(progress.status)s","downloaded_bytes":%(progress.downloaded_bytes)s,"total_bytes":%(progress.total_bytes)s,"speed":%(progress.speed)s,"eta":%(progress.eta)s}',
      '-f',
      String(formatId),
      '-o',
      outPath,
      url,
    ]);
    const retries = Math.max(0, Number(maxDownloadRetries) || 0);
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        await runCommand(spawn, tools.downloader, args, {
          signal,
          timeoutMs,
          resetTimeoutOnProgress: true,
          errorCode: 'DOWNLOAD_FAILED',
          onStdoutLine: (line) => {
            const p = parseProgressLine(line);
            if (p && onProgress) onProgress(p);
          },
        });
        return;
      } catch (err) {
        const isPermanent = isAbortError(err) || NON_RETRYABLE_DOWNLOAD_ERRORS.has(err?.code);
        if (isPermanent || attempt >= retries) {
          throw err;
        }
        await sleepAbortable(retryDelayMs * (attempt + 1), signal);
      }
    }
  }

  async function prepare(video, config, jobId, signal, onProgress) {
    if (!tools?.downloader || !tools?.ffmpeg) {
      throw createYoutubeError('TOOLS_MISSING', 'YouTube tools missing');
    }
    if (video?.availability === 'private') {
      throw createYoutubeError('VIDEO_PRIVATE', 'Video is private');
    }
    if (video?.isLive) {
      throw createYoutubeError('LIVE_NOT_SUPPORTED', 'Active livestream is not supported');
    }

    const url = await getCanonicalUrl({ kind: 'video', id: video.id });
    const activeStaging = staging;
    jobStagingMap.set(jobId, activeStaging);
    const dir = activeStaging.ensureJobDir(jobId);

    const safeVid = String(video.id || '').replace(/[^A-Za-z0-9_-]/g, '') || crypto.randomBytes(6).toString('hex');
    const qualityTag = Number(config?.quality) || 1080;
    const baseKey = `${safeVid}_${qualityTag}p`;
    const videoFile = path.join(dir, `${baseKey}.video.mp4`);
    const audioFile = path.join(dir, `${baseKey}.audio.m4a`);
    const mergingFile = path.join(dir, `${baseKey}.merging.mp4`);
    const outputFile = path.join(dir, `${baseKey}.out.mp4`);

    // Fast-path resume: if this video was already fully downloaded and merged before pause,
    // skip re-inspecting and re-downloading and go straight to Telegram upload.
    if (fs.existsSync(outputFile) && fs.statSync(outputFile).size > 0 && activeStaging.isInsideStaging(outputFile)) {
      return { localPath: outputFile, size: fs.statSync(outputFile).size };
    }

    const metaRes = await runCommand(
      spawn,
      tools.downloader,
      withJsRuntime(['--ignore-config', '--no-warnings', '--no-playlist', '--dump-single-json', url]),
      { signal, timeoutMs, errorCode: 'INSPECT_FAILED' },
    );

    let meta;
    try {
      meta = JSON.parse(metaRes.stdout);
    } catch {
      throw createYoutubeError('INSPECT_FAILED', 'Invalid video metadata JSON');
    }

    if (meta?.availability === 'private') {
      throw createYoutubeError('VIDEO_PRIVATE', 'Video is private');
    }
    if (meta?.is_live) {
      throw createYoutubeError('LIVE_NOT_SUPPORTED', 'Active livestream is not supported');
    }

    const selection = selectStreams(meta?.formats || [], config?.quality || 1080);
    const estimatedInput = estimateStreamBytes(meta?.formats || [], selection);
    const encryptMultiplier = config?.encrypt ? 2 : 1;
    const downloadSpaceNeed = estimatedInput * (selection.audioId ? 2 : 1) * encryptMultiplier;
    ensureSpace(downloadSpaceNeed, dir, 'tải video YouTube');

    const hasCompleteStream = (filePath) => (
      fs.existsSync(filePath)
      && fs.statSync(filePath).size > 0
      && !fs.existsSync(`${filePath}.part`)
    );

    try {
      if (!hasCompleteStream(videoFile)) {
        await downloadFormat(url, selection.videoId, videoFile, {
          signal,
          onProgress: (p) => onProgress?.({ videoId: video.id, stage: 'download', ...p }),
        });
      }

      if (!selection.audioId) {
        if (!fs.existsSync(videoFile) || fs.statSync(videoFile).size <= 0 || !activeStaging.isInsideStaging(videoFile)) {
          throw createYoutubeError('DOWNLOAD_FAILED', 'Downloaded MP4 missing or empty');
        }
        fs.renameSync(videoFile, outputFile);
        return { localPath: outputFile, size: fs.statSync(outputFile).size };
      }

      if (!hasCompleteStream(audioFile)) {
        await downloadFormat(url, selection.audioId, audioFile, {
          signal,
          onProgress: (p) => onProgress?.({ videoId: video.id, stage: 'download', ...p }),
        });
      }

      const videoSize = fs.existsSync(videoFile) ? fs.statSync(videoFile).size : 0;
      const audioSize = fs.existsSync(audioFile) ? fs.statSync(audioFile).size : 0;
      if (videoSize <= 0 || audioSize <= 0) {
        throw createYoutubeError('DOWNLOAD_FAILED', 'Downloaded stream missing or empty');
      }

      ensureSpace((videoSize + audioSize) * (config?.encrypt ? 2 : 1), dir, 'ghép video YouTube');
      onProgress?.({ videoId: video.id, stage: 'merge', bytes: 0, totalBytes: videoSize + audioSize, speedBps: 0, etaSec: null });

      await runCommand(
        spawn,
        tools.ffmpeg,
        ['-y', '-i', videoFile, '-i', audioFile, '-c', 'copy', '-movflags', '+faststart', mergingFile],
        { signal, timeoutMs, errorCode: 'MERGE_FAILED' },
      );

      if (!fs.existsSync(mergingFile) || fs.statSync(mergingFile).size <= 0 || !activeStaging.isInsideStaging(mergingFile)) {
        throw createYoutubeError('MERGE_FAILED', 'Merged MP4 missing or empty');
      }

      fs.renameSync(mergingFile, outputFile);
      try { fs.unlinkSync(videoFile); } catch { /* ignore */ }
      try { fs.unlinkSync(audioFile); } catch { /* ignore */ }

      return { localPath: outputFile, size: fs.statSync(outputFile).size };
    } catch (err) {
      try { fs.unlinkSync(mergingFile); } catch { /* ignore */ }
      if (isAbortError(err)) {
        // Preserve partial/downloaded files so Resume continues without redownloading from 0%.
        throw err;
      }
      try { fs.unlinkSync(videoFile); } catch { /* ignore */ }
      try { fs.unlinkSync(audioFile); } catch { /* ignore */ }
      try { fs.unlinkSync(outputFile); } catch { /* ignore */ }
      if (err?.code === 'ENOSPC') {
        throw createYoutubeError('ERR_INSUFFICIENT_DISK_SPACE', 'Insufficient disk space');
      }
      throw err;
    }
  }

  function getJobDir(jobId) {
    const id = String(jobId ?? '').trim();
    if (id && jobStagingMap.has(id)) {
      return path.join(jobStagingMap.get(id).root, id);
    }
    return staging.root;
  }

  function releaseVideo(jobId, videoId, quality = 1080) {
    const id = String(jobId ?? '').trim();
    const safeVid = String(videoId ?? '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!id || !safeVid) return;
    const target = jobStagingMap.get(id) || staging;
    const dir = path.join(target.root, id);
    const baseKey = `${safeVid}_${Number(quality) || 1080}p`;
    const candidates = [
      `${baseKey}.out.mp4`,
      `${baseKey}.video.mp4`,
      `${baseKey}.video.mp4.part`,
      `${baseKey}.audio.m4a`,
      `${baseKey}.audio.m4a.part`,
      `${baseKey}.merging.mp4`,
    ];
    for (const name of candidates) {
      const filePath = path.join(dir, name);
      if (!target.isInsideStaging(filePath)) continue;
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore transient unlink failures
      }
    }
  }

  return {
    inspect,
    prepare,
    setRoot,
    getRoot: () => staging.root,
    getJobDir,
    releaseVideo,
    release: (jobId) => {
      const target = jobStagingMap.get(jobId) || staging;
      jobStagingMap.delete(jobId);
      target.release(jobId);
    },
    sweep: (liveIds) => staging.sweep(liveIds),
  };
}

module.exports = {
  selectStreams,
  computeQualitySizeMap,
  parseProgressLine,
  sanitizeStderrError,
  createEngine,
};
