const fs = require('node:fs');
const path = require('node:path');
const { spawn: defaultSpawn } = require('node:child_process');

/**
 * Resolves paths to bundled YouTube CLI tools outside app.asar.
 * @param {{ packaged?: boolean, resourcesPath?: string, platform?: string, arch?: string, projectRoot?: string }} [opts]
 * @returns {{ downloader: string, ffmpeg: string, runtime?: string }}
 */
function resolveTools(opts = {}) {
  const packaged = Boolean(opts.packaged);
  const platform = opts.platform || process.platform;
  const arch = opts.arch || process.arch;
  const isWin = platform === 'win32';
  const downloaderName = isWin ? 'yt-dlp.exe' : 'yt-dlp';
  const ffmpegName = isWin ? 'ffmpeg.exe' : 'ffmpeg';

  const baseDir = packaged
    ? path.join(String(opts.resourcesPath || ''), 'youtube')
    : path.join(
      String(opts.projectRoot || path.resolve(__dirname, '..', '..', '..')),
      'build',
      'youtube-tools',
      `${platform}-${arch}`,
    );

  return {
    downloader: path.join(baseDir, downloaderName),
    ffmpeg: path.join(baseDir, ffmpegName),
  };
}

function isExecutable(filePath, platform) {
  if (!fs.existsSync(filePath)) return { ok: false, errorCode: 'TOOLS_MISSING' };
  if (platform === 'win32') return { ok: true };
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return { ok: false, errorCode: 'TOOLS_INVALID' };
    if ((stat.mode & 0o111) === 0) return { ok: false, errorCode: 'TOOLS_NOT_EXECUTABLE' };
    return { ok: true };
  } catch {
    return { ok: false, errorCode: 'TOOLS_MISSING' };
  }
}

function runProbeCommand(spawnFn, cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    let proc;
    try {
      proc = spawnFn(cmd, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      finish({ ok: false, errorCode: 'TOOLS_INVALID' });
      return;
    }

    const timer = setTimeout(() => {
      try { proc.kill?.('SIGKILL'); } catch { /* ignore */ }
      finish({ ok: false, errorCode: 'TOOLS_TIMEOUT' });
    }, timeoutMs);

    proc.stdout?.on('data', (chunk) => {
      if (stdout.length < 4096) stdout += chunk.toString('utf8');
    });
    proc.on('error', () => finish({ ok: false, errorCode: 'TOOLS_INVALID' }));
    proc.on('close', (code) => {
      if (code === 0) finish({ ok: true, output: stdout.trim() });
      else finish({ ok: false, errorCode: 'TOOLS_INVALID' });
    });
  });
}

function extractFfmpegVersion(output) {
  const match = /ffmpeg\s+version\s+([^\s]+)/i.exec(String(output || ''));
  return match ? match[1] : String(output || '').split('\n')[0]?.trim() || null;
}

async function runProbeWithRetry(spawnFn, cmd, args, timeoutMs, retries) {
  let res;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    res = await runProbeCommand(spawnFn, cmd, args, timeoutMs);
    if (res.ok || res.errorCode !== 'TOOLS_TIMEOUT') {
      return res;
    }
  }
  return res;
}

/**
 * Probes YouTube helper executables with timeout and optional expected version checks.
 * @param {{ downloader: string, ffmpeg: string, runtime?: string }} tools
 * @param {{ spawn?: typeof defaultSpawn, timeoutMs?: number, maxRetries?: number, platform?: string, expectedVersions?: { downloader?: string, ffmpeg?: string } }} [opts]
 * @returns {Promise<{ ok: boolean, errorCode?: string, versions?: { downloader: string | null, ffmpeg: string | null } }>}
 */
async function probeTools(tools, opts = {}) {
  const platform = opts.platform || process.platform;
  const spawnFn = opts.spawn || defaultSpawn;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 45000;
  const maxRetries = Number.isFinite(opts.maxRetries)
    ? Math.max(0, Math.floor(opts.maxRetries))
    : (timeoutMs >= 1000 ? 1 : 0);
  const expected = opts.expectedVersions || {};

  if (!tools?.downloader || !tools?.ffmpeg) {
    return { ok: false, errorCode: 'TOOLS_MISSING' };
  }

  for (const filePath of [tools.downloader, tools.ffmpeg]) {
    const check = isExecutable(filePath, platform);
    if (!check.ok) return { ok: false, errorCode: check.errorCode };
  }

  const [dlRes, ffRes] = await Promise.all([
    runProbeWithRetry(spawnFn, tools.downloader, ['--version'], timeoutMs, maxRetries),
    runProbeWithRetry(spawnFn, tools.ffmpeg, ['-version'], timeoutMs, maxRetries),
  ]);
  if (!dlRes.ok) return { ok: false, errorCode: dlRes.errorCode };
  if (!ffRes.ok) return { ok: false, errorCode: ffRes.errorCode };

  const dlVersion = dlRes.output.split('\n')[0]?.trim() || null;
  const ffVersion = extractFfmpegVersion(ffRes.output);

  if (expected.downloader && (!dlVersion || !dlVersion.includes(expected.downloader))) {
    return { ok: false, errorCode: 'TOOLS_VERSION_MISMATCH' };
  }
  if (expected.ffmpeg && (!ffVersion || !ffVersion.includes(expected.ffmpeg))) {
    return { ok: false, errorCode: 'TOOLS_VERSION_MISMATCH' };
  }

  return {
    ok: true,
    versions: {
      downloader: dlVersion,
      ffmpeg: ffVersion,
    },
  };
}

module.exports = {
  resolveTools,
  probeTools,
};
