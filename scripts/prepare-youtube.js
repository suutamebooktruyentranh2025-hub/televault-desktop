#!/usr/bin/env node
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(__dirname, 'youtube-tools.json');
const STAGING_ROOT = path.join(ROOT, 'build', 'youtube-tools');

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function validateManifestTarget(manifest, platform, arch) {
  const key = `${platform}-${arch}`;
  const target = manifest?.targets?.[key];
  if (!target) {
    const err = new Error(`UNSUPPORTED_PLATFORM: no manifest target for ${key}`);
    err.code = 'UNSUPPORTED_PLATFORM';
    throw err;
  }
  if (target.platform !== platform || target.arch !== arch) {
    const err = new Error(`ARCH_MISMATCH: expected ${key}, got ${target.platform}-${target.arch}`);
    err.code = 'ARCH_MISMATCH';
    throw err;
  }
  return { key, target };
}

function verifyBinaryFile(filePath, spec, opts = {}) {
  const platform = opts.platform || process.platform;
  if (!fs.existsSync(filePath)) {
    const err = new Error(`TOOLS_MISSING: ${path.basename(filePath)}`);
    err.code = 'TOOLS_MISSING';
    throw err;
  }

  if (platform !== 'win32') {
    const st = fs.statSync(filePath);
    if ((st.mode & 0o111) === 0) {
      const err = new Error(`NOT_EXECUTABLE: ${path.basename(filePath)}`);
      err.code = 'NOT_EXECUTABLE';
      throw err;
    }
  }

  const actualHash = sha256File(filePath);
  if (!spec?.sha256 || !/^[a-f0-9]{64}$/i.test(String(spec.sha256))) {
    const err = new Error(`CHECKSUM_MISSING: ${path.basename(filePath)} has no pinned SHA-256 in manifest`);
    err.code = 'CHECKSUM_MISSING';
    throw err;
  }
  if (actualHash.toLowerCase() !== String(spec.sha256).toLowerCase()) {
    const err = new Error(`CHECKSUM_MISMATCH: ${path.basename(filePath)}`);
    err.code = 'CHECKSUM_MISMATCH';
    throw err;
  }

  if (spec.version && opts.versionOutput != null) {
    const normalized = String(opts.versionOutput).trim();
    if (!normalized.includes(String(spec.version))) {
      const err = new Error(`VERSION_MISMATCH: ${path.basename(filePath)} expected ${spec.version}`);
      err.code = 'VERSION_MISMATCH';
      throw err;
    }
  }

  return { ok: true, sha256: actualHash };
}

function runVersionProbe(filePath, isFfmpeg) {
  const args = isFfmpeg ? ['-version'] : ['--version'];
  const res = spawnSync(filePath, args, {
    shell: false,
    timeout: 15000,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    const err = new Error(`TOOLS_INVALID: ${path.basename(filePath)} exited with ${res.status}`);
    err.code = 'TOOLS_INVALID';
    throw err;
  }
  return `${res.stdout || ''}\n${res.stderr || ''}`.trim();
}

function downloadFile(url, destPath, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'televault-desktop' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('Too many redirects'));
          return;
        }
        const nextUrl = new URL(res.headers.location, url).toString();
        downloadFile(nextUrl, destPath, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} downloading ${path.basename(destPath)}`));
        return;
      }
      const out = fs.createWriteStream(destPath);
      res.pipe(out);
      out.on('finish', () => {
        out.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      out.on('error', (err) => {
        fs.rmSync(destPath, { force: true });
        reject(err);
      });
    });
    req.on('error', (err) => {
      fs.rmSync(destPath, { force: true });
      reject(err);
    });
    req.setTimeout(120000, () => {
      req.destroy(new Error(`Timeout downloading ${path.basename(destPath)}`));
    });
  });
}

async function ensureBinary(binPath, spec, platform) {
  if (fs.existsSync(binPath)) {
    try {
      if (platform !== 'win32') fs.chmodSync(binPath, 0o755);
      verifyBinaryFile(binPath, spec, { platform });
      return;
    } catch {
      // Fall through to re-download when staged binary is missing, corrupt, or outdated.
    }
  }

  const tmpPath = `${binPath}.tmp`;
  fs.rmSync(tmpPath, { force: true });
  console.log(`[prepare-youtube] Downloading ${spec.name} ${spec.version} (${spec.binaryName})...`);
  try {
    await downloadFile(spec.url, tmpPath);
    if (platform !== 'win32') {
      fs.chmodSync(tmpPath, 0o755);
    }
    verifyBinaryFile(tmpPath, spec, { platform });
    fs.renameSync(tmpPath, binPath);
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const platform = args[0] || process.platform;
  const arch = args[1] || process.arch;
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const { key, target } = validateManifestTarget(manifest, platform, arch);
  const targetDir = path.join(STAGING_ROOT, key);
  fs.mkdirSync(targetDir, { recursive: true });

  const canProbeNative = platform === process.platform && arch === process.arch;

  for (const [toolKey, spec] of Object.entries(target.tools || {})) {
    const binPath = path.join(targetDir, spec.binaryName);
    await ensureBinary(binPath, spec, platform);
    if (canProbeNative) {
      const versionOutput = runVersionProbe(binPath, toolKey === 'ffmpeg');
      verifyBinaryFile(binPath, spec, { platform, versionOutput });
    } else {
      verifyBinaryFile(binPath, spec, { platform });
    }
    console.log(`[prepare-youtube] Verified ${toolKey} (${spec.binaryName} ${spec.version}) for ${key}`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[prepare-youtube] Verification failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  MANIFEST_PATH,
  STAGING_ROOT,
  sha256File,
  validateManifestTarget,
  verifyBinaryFile,
};
