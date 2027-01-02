const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

function fakeSpawn(outputs) {
  return (cmd, args) => {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = () => {};
    queueMicrotask(() => {
      const handler = typeof outputs === 'function' ? outputs(cmd, args) : outputs;
      if (handler?.error) {
        proc.emit('error', handler.error);
        return;
      }
      if (handler?.stdout) proc.stdout.emit('data', Buffer.from(handler.stdout));
      if (handler?.stderr) proc.stderr.emit('data', Buffer.from(handler.stderr));
      if (!handler?.hang) {
        proc.emit('close', handler?.code ?? 0);
      }
    });
    return proc;
  };
}

describe('youtube/tools', () => {
  test('packaged tools', async () => {
    const { resolveTools, probeTools } = require('../tools');
    const tools = resolveTools({
      packaged: true,
      resourcesPath: '/App Resources',
      platform: 'win32',
      arch: 'x64',
    });
    assert.match(tools.downloader, /yt-dlp\.exe$/);
    assert.ok(!tools.ffmpeg.includes('app.asar'));
    assert.equal((await probeTools(tools)).errorCode, 'TOOLS_MISSING');
  });

  test('dev tools resolve to staging dir under projectRoot', () => {
    const { resolveTools } = require('../tools');
    const tools = resolveTools({
      packaged: false,
      projectRoot: '/repo',
      platform: 'darwin',
      arch: 'arm64',
    });
    assert.equal(tools.downloader, path.join('/repo', 'build', 'youtube-tools', 'darwin-arm64', 'yt-dlp'));
    assert.equal(tools.ffmpeg, path.join('/repo', 'build', 'youtube-tools', 'darwin-arm64', 'ffmpeg'));
  });

  test('probeTools handles non-executable, version mismatch, timeout, and success', async () => {
    const { probeTools } = require('../tools');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-tools-test-'));
    try {
      const downloader = path.join(dir, 'yt-dlp');
      const ffmpeg = path.join(dir, 'ffmpeg');
      fs.writeFileSync(downloader, '#!/bin/sh\necho 2026.12.01\n');
      fs.writeFileSync(ffmpeg, '#!/bin/sh\necho ffmpeg version 7.1\n');

      if (process.platform !== 'win32') {
        fs.chmodSync(downloader, 0o644);
        fs.chmodSync(ffmpeg, 0o644);
        const resNoExec = await probeTools({ downloader, ffmpeg }, { platform: 'darwin' });
        assert.equal(resNoExec.ok, false);
        assert.equal(resNoExec.errorCode, 'TOOLS_NOT_EXECUTABLE');
        fs.chmodSync(downloader, 0o755);
        fs.chmodSync(ffmpeg, 0o755);
      }

      const resMismatch = await probeTools(
        { downloader, ffmpeg },
        {
          platform: process.platform,
          expectedVersions: { downloader: '2026.12.01', ffmpeg: '7.1' },
          spawn: fakeSpawn((cmd) => ({
            stdout: cmd === downloader ? '2025.01.01\n' : 'ffmpeg version 7.1\n',
          })),
        },
      );
      assert.equal(resMismatch.ok, false);
      assert.equal(resMismatch.errorCode, 'TOOLS_VERSION_MISMATCH');

      const resTimeout = await probeTools(
        { downloader, ffmpeg },
        {
          platform: process.platform,
          timeoutMs: 25,
          spawn: fakeSpawn(() => ({ hang: true })),
        },
      );
      assert.equal(resTimeout.ok, false);
      assert.equal(resTimeout.errorCode, 'TOOLS_TIMEOUT');

      const resOk = await probeTools(
        { downloader, ffmpeg },
        {
          platform: process.platform,
          expectedVersions: { downloader: '2026.12.01', ffmpeg: '7.1' },
          spawn: fakeSpawn((cmd) => ({
            stdout: cmd === downloader ? '2026.12.01\n' : 'ffmpeg version 7.1 copyright\n',
          })),
        },
      );
      assert.equal(resOk.ok, true);
      assert.equal(resOk.versions.downloader, '2026.12.01');
      assert.equal(resOk.versions.ffmpeg, '7.1');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('prepare-youtube verifyBinary rejects checksum mismatch, wrong arch, missing exec, and version mismatch', () => {
    const { verifyBinaryFile, validateManifestTarget } = require('../../../../scripts/prepare-youtube');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-prep-test-'));
    try {
      const content = Buffer.from('fake-binary');
      const goodHash = crypto.createHash('sha256').update(content).digest('hex');
      const binPath = path.join(dir, 'yt-dlp');
      fs.writeFileSync(binPath, content);
      if (process.platform !== 'win32') {
        fs.chmodSync(binPath, 0o755);
      }

      assert.throws(
        () => verifyBinaryFile(binPath, { sha256: '0'.repeat(64), version: '2026.12.01' }, { platform: process.platform, versionOutput: '2026.12.01' }),
        /CHECKSUM_MISMATCH/,
      );

      if (process.platform !== 'win32') {
        fs.chmodSync(binPath, 0o644);
        assert.throws(
          () => verifyBinaryFile(binPath, { sha256: goodHash, version: '2026.12.01' }, { platform: 'darwin', versionOutput: '2026.12.01' }),
          /NOT_EXECUTABLE/,
        );
        fs.chmodSync(binPath, 0o755);
      }

      assert.throws(
        () => verifyBinaryFile(binPath, { sha256: goodHash, version: '2026.12.01' }, { platform: process.platform, versionOutput: '2025.01.01' }),
        /VERSION_MISMATCH/,
      );

      assert.throws(
        () => validateManifestTarget({ targets: {} }, 'linux', 'x64'),
        /UNSUPPORTED_PLATFORM/,
      );

      assert.throws(
        () => validateManifestTarget(
          { targets: { 'darwin-arm64': { arch: 'x64', platform: 'darwin', tools: {} } } },
          'darwin',
          'arm64',
        ),
        /ARCH_MISMATCH/,
      );

      const ok = verifyBinaryFile(
        binPath,
        { sha256: goodHash, version: '2026.12.01' },
        { platform: process.platform, versionOutput: '2026.12.01\n' },
      );
      assert.equal(ok.sha256, goodHash);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('youtube-tools.json pins valid HTTPS URLs and SHA-256 checksums for all targets', () => {
    const manifestPath = path.resolve(__dirname, '../../../../scripts/youtube-tools.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    for (const targetKey of ['darwin-arm64', 'darwin-x64', 'win32-x64']) {
      const target = manifest.targets?.[targetKey];
      assert.ok(target, `missing target ${targetKey}`);
      for (const toolKey of ['downloader', 'ffmpeg']) {
        const spec = target.tools?.[toolKey];
        assert.ok(spec, `missing ${toolKey} in ${targetKey}`);
        assert.match(String(spec.url || ''), /^https:\/\/.+/, `invalid URL for ${targetKey}.${toolKey}`);
        assert.ok(!/latest/i.test(spec.url), `URL must be pinned (no latest) for ${targetKey}.${toolKey}`);
        assert.match(String(spec.sha256 || ''), /^[a-f0-9]{64}$/i, `missing/invalid sha256 for ${targetKey}.${toolKey}`);
      }
    }
  });

  test('probeTools runs downloader and ffmpeg version checks concurrently', async () => {
    const { probeTools } = require('../tools');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-tools-par-'));
    const dlPath = path.join(dir, 'yt-dlp');
    const ffPath = path.join(dir, 'ffmpeg');
    fs.writeFileSync(dlPath, '#!/bin/sh\necho 1\n');
    fs.writeFileSync(ffPath, '#!/bin/sh\necho 1\n');
    if (process.platform !== 'win32') {
      fs.chmodSync(dlPath, 0o755);
      fs.chmodSync(ffPath, 0o755);
    }

    const spawned = [];
    const mockSpawn = (cmd) => {
      spawned.push(cmd);
      const listeners = {};
      const stdoutListeners = [];
      const proc = {
        stdout: { on: (ev, cb) => { if (ev === 'data') stdoutListeners.push(cb); } },
        on: (ev, cb) => { listeners[ev] = cb; },
        kill: () => {},
      };
      setImmediate(() => {
        const text = cmd === dlPath ? '2026.12.12\n' : 'ffmpeg version 7.1\n';
        stdoutListeners.forEach((cb) => cb(Buffer.from(text)));
        listeners.close?.(0);
      });
      return proc;
    };

    try {
      const res = await probeTools({ downloader: dlPath, ffmpeg: ffPath }, { spawn: mockSpawn, timeoutMs: 2000 });
      assert.equal(res.ok, true);
      assert.equal(spawned.length, 2);
      assert.deepEqual(new Set(spawned), new Set([dlPath, ffPath]));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('probeTools retries transient TOOLS_TIMEOUT when maxRetries is enabled', async () => {
    const { probeTools } = require('../tools');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-tools-retry-'));
    const dlPath = path.join(dir, 'yt-dlp');
    const ffPath = path.join(dir, 'ffmpeg');
    fs.writeFileSync(dlPath, '#!/bin/sh\necho 1\n');
    fs.writeFileSync(ffPath, '#!/bin/sh\necho 1\n');
    if (process.platform !== 'win32') {
      fs.chmodSync(dlPath, 0o755);
      fs.chmodSync(ffPath, 0o755);
    }

    let dlCalls = 0;
    const mockSpawn = (cmd) => {
      const listeners = {};
      const stdoutListeners = [];
      const proc = {
        stdout: { on: (ev, cb) => { if (ev === 'data') stdoutListeners.push(cb); } },
        on: (ev, cb) => { listeners[ev] = cb; },
        kill: () => {},
      };
      if (cmd === dlPath) {
        dlCalls += 1;
        if (dlCalls === 1) {
          // Hang first attempt so it hits TOOLS_TIMEOUT
          return proc;
        }
        setImmediate(() => {
          stdoutListeners.forEach((cb) => cb(Buffer.from('2026.12.12\n')));
          listeners.close?.(0);
        });
      } else {
        setImmediate(() => {
          stdoutListeners.forEach((cb) => cb(Buffer.from('ffmpeg version 6.0\n')));
          listeners.close?.(0);
        });
      }
      return proc;
    };

    try {
      const res = await probeTools(
        { downloader: dlPath, ffmpeg: ffPath },
        { spawn: mockSpawn, timeoutMs: 40, maxRetries: 1 },
      );
      assert.equal(res.ok, true);
      assert.equal(dlCalls, 2);
      assert.equal(res.versions?.downloader, '2026.12.12');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('package.json extraResources map to manifest targets without ${os} macro', () => {
    const pkgPath = path.resolve(__dirname, '../../../../package.json');
    const manifestPath = path.resolve(__dirname, '../../../../scripts/youtube-tools.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(pkg.build?.extraResources, undefined, 'top-level extraResources must not use ${os}');

    const macRes = pkg.build?.mac?.extraResources || [];
    const winRes = pkg.build?.win?.extraResources || [];
    const macYt = macRes.find((r) => r.to === 'youtube');
    const winYt = winRes.find((r) => r.to === 'youtube');

    assert.ok(macYt, 'build.mac.extraResources must include to: "youtube"');
    assert.ok(winYt, 'build.win.extraResources must include to: "youtube"');
    assert.equal(macYt.from, 'build/youtube-tools/darwin-${arch}');
    assert.equal(winYt.from, 'build/youtube-tools/win32-${arch}');
    assert.ok(!macYt.from.includes('${os}'));
    assert.ok(!winYt.from.includes('${os}'));

    assert.ok(manifest.targets?.['darwin-arm64']);
    assert.ok(manifest.targets?.['darwin-x64']);
    assert.ok(manifest.targets?.['win32-x64']);
  });
});
