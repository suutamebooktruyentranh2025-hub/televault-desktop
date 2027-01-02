const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

function makeSpawn(handler) {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.killed = false;
    proc.kill = (sig) => {
      proc.killed = true;
      proc.emit('close', null, sig || 'SIGKILL');
    };
    queueMicrotask(() => {
      handler(cmd, args, opts, proc);
    });
    return proc;
  };
  return { spawn, calls };
}

function makeTempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yt-engine-test-'));
}

describe('youtube/engine', () => {
  test('cap and audio', () => {
    const { selectStreams } = require('../engine');
    const formats = [
      { id: 'hi', height: 1080, ext: 'mp4', audio: true },
      { id: 'mid', height: 720, ext: 'mp4', audio: true },
    ];
    assert.equal(selectStreams(formats, 720).videoId, 'mid');
    assert.throws(() => selectStreams(formats, 360), /NO_FORMAT/);
  });

  test('selectStreams prefers muxed at tie height and pairs video+audio when needed', () => {
    const { selectStreams } = require('../engine');
    const tieFormats = [
      { format_id: 'v720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'none', filesize: 1000 },
      { format_id: 'm720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'mp4a.40.2', filesize: 1200 },
      { format_id: 'a140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', filesize: 200 },
    ];
    assert.deepEqual(selectStreams(tieFormats, 720), { videoId: 'm720', audioId: undefined });

    const adaptiveFormats = [
      { format_id: 'v1080', height: 1080, ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', filesize: 5000 },
      { format_id: 'm360', height: 360, ext: 'mp4', vcodec: 'avc1.42001E', acodec: 'mp4a.40.2', filesize: 1000 },
      { format_id: 'a140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', filesize: 500 },
    ];
    assert.deepEqual(selectStreams(adaptiveFormats, 1080), { videoId: 'v1080', audioId: 'a140' });

    // Video without audio when no audio stream exists still selects video-only mp4
    const noAudioFormats = [
      { format_id: 'v720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'none', filesize: 2000 },
    ];
    assert.deepEqual(selectStreams(noAudioFormats, 720), { videoId: 'v720', audioId: undefined });
  });

  test('computeQualitySizeMap computes byte totals per quality cap using filesize or tbr*duration', () => {
    const { computeQualitySizeMap } = require('../engine');
    const formats = [
      { format_id: 'v1080', height: 1080, ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', filesize: 10000 },
      { format_id: 'v720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'none', tbr: 800 },
      { format_id: 'm360', height: 360, ext: 'mp4', vcodec: 'avc1.42001E', acodec: 'mp4a.40.2', filesize_approx: 3000 },
      { format_id: 'a140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', filesize: 1000 },
    ];
    const sizes = computeQualitySizeMap(formats, 10);
    assert.equal(sizes[1080], 11000);
    assert.equal(sizes[720], Math.round((800 * 1000 / 8) * 10) + 1000);
    assert.equal(sizes[480], 3000);
    assert.equal(sizes[360], 3000);
  });

  test('inspect deduplicates playlist IDs, preserves order, handles empty and broken JSON', async () => {
    const { createEngine } = require('../engine');
    const root = makeTempRoot();
    try {
      const playlistJson = JSON.stringify({
        title: 'My Playlist',
        entries: [
          { id: 'vid_1', title: 'First', availability: 'public', thumbnails: [{ url: 'https://i.ytimg.com/vi/vid_1/mqdefault.jpg', width: 320, height: 180 }] },
          { id: 'vid_1', title: 'Duplicate', availability: 'public' },
          { id: 'vid_2', title: 'Private video', availability: 'private' },
          { id: 'vid_3', title: 'Live now', is_live: true, availability: 'public' },
        ],
      });
      const { spawn, calls } = makeSpawn((_cmd, _args, _opts, proc) => {
        proc.stdout.emit('data', Buffer.from(playlistJson));
        proc.emit('close', 0);
      });
      const engine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      const info = await engine.inspect({ kind: 'playlist', id: 'PL123' });
      assert.equal(info.title, 'My Playlist');
      assert.deepEqual(info.videos.map((v) => v.id), ['vid_1', 'vid_2', 'vid_3']);
      assert.equal(info.videos[1].availability, 'private');
      assert.equal(info.videos[2].isLive, true);
      assert.equal(info.videos[0].thumbnailUrl, 'https://i.ytimg.com/vi/vid_1/mqdefault.jpg');
      assert.equal(info.videos[1].thumbnailUrl, 'https://i.ytimg.com/vi/vid_2/mqdefault.jpg');
      assert.equal(calls[0].opts.shell, false);
      assert.ok(calls[0].args.includes('--ignore-config'));
      assert.ok(calls[0].args.includes('https://www.youtube.com/playlist?list=PL123'));

      const broken = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn: makeSpawn((_c, _a, _o, proc) => {
          proc.stdout.emit('data', Buffer.from('{bad json'));
          proc.emit('close', 0);
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      await assert.rejects(() => broken.inspect({ kind: 'video', id: 'AbCd1234567' }), /INSPECT_FAILED/);

      const emptyPl = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn: makeSpawn((_c, _a, _o, proc) => {
          proc.stdout.emit('data', Buffer.from(JSON.stringify({ title: 'Empty', entries: [] })));
          proc.emit('close', 0);
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      const emptyRes = await emptyPl.inspect({ kind: 'playlist', id: 'PLempty' });
      assert.deepEqual(emptyRes.videos, []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('prepare downloads, remuxes adaptive streams, checks disk space, handles abort, and keeps live staging dirs', async () => {
    const { createEngine } = require('../engine');
    const root = makeTempRoot();
    try {
      const metadata = {
        id: 'AbCd1234567',
        title: 'Clip',
        formats: [
          { format_id: 'v720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'none', filesize: 1000 },
          { format_id: 'a140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', filesize: 200 },
        ],
      };
      const { spawn } = makeSpawn((cmd, args, _opts, proc) => {
        if (args.includes('--dump-single-json')) {
          proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
          proc.emit('close', 0);
          return;
        }
        if (cmd === '/bin/yt-dlp') {
          const outIdx = args.indexOf('-o');
          const outPath = args[outIdx + 1];
          fs.writeFileSync(outPath, Buffer.alloc(64, 1));
          proc.stdout.emit('data', Buffer.from('{"status":"downloading","downloaded_bytes":64,"total_bytes":64}\n'));
          proc.emit('close', 0);
          return;
        }
        if (cmd === '/bin/ffmpeg') {
          const outPath = args[args.length - 1];
          fs.writeFileSync(outPath, Buffer.alloc(128, 2));
          proc.emit('close', 0);
        }
      });

      const engine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });

      const progressEvents = [];
      const res = await engine.prepare(
        { id: 'AbCd1234567', title: 'Clip', availability: 'public' },
        { quality: 720, encrypt: true },
        'job-live',
        undefined,
        (p) => progressEvents.push(p),
      );
      assert.ok(fs.existsSync(res.localPath));
      assert.equal(res.size, 128);
      assert.ok(res.localPath.startsWith(root));
      assert.ok(progressEvents.some((p) => p.stage === 'merge'));

      // Sweep must NOT remove job-live, but MUST remove job-orphan
      const orphanDir = path.join(root, 'job-orphan');
      fs.mkdirSync(orphanDir, { recursive: true });
      engine.sweep(['job-live']);
      assert.ok(fs.existsSync(res.localPath));
      assert.ok(!fs.existsSync(orphanDir));

      engine.release('job-live');
      assert.ok(!fs.existsSync(res.localPath));

      // Insufficient disk space blocks download
      const noSpace = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn: makeSpawn((_c, args, _o, proc) => {
          if (args.includes('--dump-single-json')) {
            proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
            proc.emit('close', 0);
          }
        }).spawn,
        checkSpace: () => {
          const err = new Error('No space');
          err.code = 'ERR_INSUFFICIENT_DISK_SPACE';
          return { ok: false, error: err };
        },
        root,
      });
      await assert.rejects(
        () => noSpace.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-nospace'),
        (e) => e.code === 'ERR_INSUFFICIENT_DISK_SPACE',
      );

      // FFmpeg merge failure throws MERGE_FAILED
      const badMerge = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn: makeSpawn((cmd, args, _o, proc) => {
          if (args.includes('--dump-single-json')) {
            proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
            proc.emit('close', 0);
          } else if (cmd === '/bin/yt-dlp') {
            const outPath = args[args.indexOf('-o') + 1];
            fs.writeFileSync(outPath, Buffer.alloc(64, 1));
            proc.emit('close', 0);
          } else {
            proc.emit('close', 1);
          }
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      await assert.rejects(
        () => badMerge.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-badmerge'),
        (e) => e.code === 'MERGE_FAILED',
      );

      // Abort cancels running process
      const ac = new AbortController();
      const abortEngine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn: makeSpawn(() => {
          // Hang until aborted
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      const p = abortEngine.inspect({ kind: 'video', id: 'AbCd1234567' }, ac.signal);
      setTimeout(() => ac.abort(), 15);
      await assert.rejects(() => p, (e) => e.code === 'CANCELLED' || e.name === 'AbortError');

      // Abort mid-download preserves partial files, and existing .out.mp4 fast-paths resume
      const resumeJobDir = path.join(root, 'job-resume');
      fs.mkdirSync(resumeJobDir, { recursive: true });
      const partialVideo = path.join(resumeJobDir, 'AbCd1234567_720p.video.mp4');
      const ac2 = new AbortController();
      const preserveEngine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn: makeSpawn((cmd, args, _o, proc) => {
          if (args.includes('--dump-single-json')) {
            proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
            proc.emit('close', 0);
          } else if (cmd === '/bin/yt-dlp') {
            fs.writeFileSync(partialVideo, Buffer.alloc(32, 2));
            setTimeout(() => ac2.abort(), 10);
          }
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      await assert.rejects(
        () => preserveEngine.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-resume', ac2.signal),
        (e) => e.code === 'CANCELLED' || e.name === 'AbortError',
      );
      assert.equal(fs.existsSync(partialVideo), true);

      const readyOut = path.join(resumeJobDir, 'AbCd1234567_720p.out.mp4');
      fs.writeFileSync(readyOut, Buffer.alloc(128, 3));
      let spawnCount = 0;
      const fastPathEngine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        spawn: makeSpawn(() => { spawnCount += 1; }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      const resumed = await fastPathEngine.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-resume');
      assert.equal(resumed.localPath, readyOut);
      assert.equal(resumed.size, 128);
      assert.equal(spawnCount, 0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('parseProgressLine handles bare NA/None tokens from yt-dlp progress template', () => {
    const { parseProgressLine } = require('../engine');
    const parsed = parseProgressLine(
      '{"status":"downloading","downloaded_bytes":10037780,"total_bytes":1727759078,"speed":NA,"eta":NA}',
    );
    assert.deepEqual(parsed, {
      bytes: 10037780,
      totalBytes: 1727759078,
      speedBps: 0,
      etaSec: null,
    });

    const withNone = parseProgressLine(
      '{"status":"downloading","downloaded_bytes":512,"total_bytes":None,"speed":None,"eta":nan}',
    );
    assert.deepEqual(withNone, {
      bytes: 512,
      totalBytes: null,
      speedBps: 0,
      etaSec: null,
    });
  });

  test('surfaces sanitized stderr ERROR line and redacts local paths', async () => {
    const { createEngine } = require('../engine');
    const root = makeTempRoot();
    try {
      const metadata = {
        id: 'AbCd1234567',
        title: 'Clip',
        formats: [{ format_id: 'm720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'mp4a.40.2', filesize: 1000 }],
      };
      const engine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: null,
        maxDownloadRetries: 0,
        spawn: makeSpawn((_cmd, args, _opts, proc) => {
          if (args.includes('--dump-single-json')) {
            proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
            proc.emit('close', 0);
          } else {
            proc.stderr.emit('data', Buffer.from('WARNING: ignore me\nERROR: unable to download /Users/alice/tmp/video.mp4: HTTP Error 403: Forbidden\n'));
            proc.emit('close', 1);
          }
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });

      await assert.rejects(
        () => engine.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-err'),
        (err) => {
          assert.equal(err.code, 'DOWNLOAD_FAILED');
          assert.match(err.message, /HTTP Error 403: Forbidden/);
          assert.ok(!err.message.includes('/Users/alice/'));
          return true;
        },
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('retries transient download failure preserving .part file and skips retry on permanent errors', async () => {
    const { createEngine } = require('../engine');
    const root = makeTempRoot();
    try {
      const metadata = {
        id: 'AbCd1234567',
        title: 'Clip',
        formats: [{ format_id: 'm720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'mp4a.40.2', filesize: 1000 }],
      };
      let downloadAttempts = 0;
      let sawPartOnRetry = false;
      const engine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: null,
        maxDownloadRetries: 2,
        retryDelayMs: 5,
        spawn: makeSpawn((_cmd, args, _opts, proc) => {
          if (args.includes('--dump-single-json')) {
            proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
            proc.emit('close', 0);
            return;
          }
          downloadAttempts += 1;
          const outPath = args[args.indexOf('-o') + 1];
          const partPath = `${outPath}.part`;
          if (downloadAttempts === 1) {
            fs.writeFileSync(partPath, Buffer.alloc(32, 7));
            proc.stderr.emit('data', Buffer.from('ERROR: HTTP Error 403: Forbidden\n'));
            proc.emit('close', 1);
            return;
          }
          assert.ok(args.includes('--continue'));
          sawPartOnRetry = fs.existsSync(partPath);
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
          fs.writeFileSync(outPath, Buffer.alloc(64, 8));
          proc.emit('close', 0);
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });

      const res = await engine.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-retry');
      assert.equal(downloadAttempts, 2);
      assert.equal(sawPartOnRetry, true);
      assert.equal(res.size, 64);

      // Permanent error must NOT retry
      let permAttempts = 0;
      const permEngine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: null,
        maxDownloadRetries: 2,
        retryDelayMs: 5,
        spawn: makeSpawn((_cmd, args, _opts, proc) => {
          if (args.includes('--dump-single-json')) {
            proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
            proc.emit('close', 0);
            return;
          }
          permAttempts += 1;
          proc.stderr.emit('data', Buffer.from('ERROR: Private video\n'));
          proc.emit('close', 1);
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      await assert.rejects(
        () => permEngine.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-perm'),
        (err) => err.code === 'VIDEO_PRIVATE',
      );
      assert.equal(permAttempts, 1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('download timeout resets on progress and fires when stalled', async () => {
    const { createEngine } = require('../engine');
    const root = makeTempRoot();
    try {
      const metadata = {
        id: 'AbCd1234567',
        title: 'Clip',
        formats: [{ format_id: 'm720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'mp4a.40.2', filesize: 1000 }],
      };

      const steadyEngine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: null,
        timeoutMs: 80,
        maxDownloadRetries: 0,
        spawn: makeSpawn((_cmd, args, _opts, proc) => {
          if (args.includes('--dump-single-json')) {
            proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
            proc.emit('close', 0);
            return;
          }
          const outPath = args[args.indexOf('-o') + 1];
          let count = 0;
          const iv = setInterval(() => {
            count += 1;
            proc.stdout.emit('data', Buffer.from(`{"status":"downloading","downloaded_bytes":${count * 10},"total_bytes":50,"speed":100,"eta":1}\n`));
            if (count >= 5) {
              clearInterval(iv);
              fs.writeFileSync(outPath, Buffer.alloc(50, 1));
              proc.emit('close', 0);
            }
          }, 30);
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      const res = await steadyEngine.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-steady');
      assert.equal(res.size, 50);

      const stalledEngine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: null,
        timeoutMs: 80,
        maxDownloadRetries: 0,
        spawn: makeSpawn((_cmd, args, _opts, proc) => {
          if (args.includes('--dump-single-json')) {
            proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
            proc.emit('close', 0);
          }
          // Stall without emitting progress
        }).spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      await assert.rejects(
        () => stalledEngine.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-stall'),
        (err) => err.code === 'TIMEOUT',
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('forwards --js-runtimes when provided and omits it when null', async () => {
    const { createEngine } = require('../engine');
    const root = makeTempRoot();
    try {
      const metadata = {
        id: 'AbCd1234567',
        title: 'Clip',
        formats: [{ format_id: 'm720', height: 720, ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'mp4a.40.2', filesize: 1000 }],
      };
      const withRt = makeSpawn((_cmd, args, _opts, proc) => {
        if (args.includes('--dump-single-json')) {
          proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
          proc.emit('close', 0);
        } else {
          fs.writeFileSync(args[args.indexOf('-o') + 1], Buffer.alloc(16, 1));
          proc.emit('close', 0);
        }
      });
      const engineWithRt = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: 'node:/usr/local/bin/node',
        spawn: withRt.spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      await engineWithRt.inspect({ kind: 'video', id: 'AbCd1234567' });
      await engineWithRt.prepare({ id: 'AbCd1234567', title: 'Clip' }, { quality: 720, encrypt: false }, 'job-rt');
      assert.ok(withRt.calls.length >= 3);
      for (const call of withRt.calls) {
        const idx = call.args.indexOf('--js-runtimes');
        assert.ok(idx >= 0, 'Expected --js-runtimes flag');
        assert.equal(call.args[idx + 1], 'node:/usr/local/bin/node');
      }

      const withoutRt = makeSpawn((_cmd, args, _opts, proc) => {
        proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
        proc.emit('close', 0);
      });
      const engineWithoutRt = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: null,
        spawn: withoutRt.spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });
      await engineWithoutRt.inspect({ kind: 'video', id: 'AbCd1234567' });
      assert.equal(withoutRt.calls[0].args.includes('--js-runtimes'), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('releaseVideo removes only target video staging files and keeps sibling videos', () => {
    const { createEngine } = require('../engine');
    const root = makeTempRoot();
    try {
      const engine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: null,
        root,
      });
      const jobDir = path.join(root, 'job-multi');
      fs.mkdirSync(jobDir, { recursive: true });
      const v1Files = [
        'vid1_1080p.out.mp4',
        'vid1_1080p.video.mp4',
        'vid1_1080p.video.mp4.part',
        'vid1_1080p.audio.m4a',
        'vid1_1080p.audio.m4a.part',
        'vid1_1080p.merging.mp4',
      ].map((f) => path.join(jobDir, f));
      const v2Out = path.join(jobDir, 'vid2_1080p.out.mp4');
      for (const f of [...v1Files, v2Out]) fs.writeFileSync(f, 'x');

      engine.releaseVideo('job-multi', 'vid1', 1080);

      for (const f of v1Files) assert.equal(fs.existsSync(f), false, `expected ${f} removed`);
      assert.equal(fs.existsSync(v2Out), true, 'expected sibling video kept');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('inspect handles channel_playlists using --flat-playlist and deduplicates playlists', async () => {
    const { createEngine } = require('../engine');
    const root = makeTempRoot();
    try {
      const metadata = {
        title: 'Truyen hinh hom nay - Playlists',
        thumbnails: [{ url: 'https://yt3.ggpht.com/ch-thumb.jpg', width: 320 }],
        entries: [
          {
            id: 'PL_AAA_1',
            title: 'Playlist One',
            playlist_count: 12,
            thumbnails: [{ url: 'https://i.ytimg.com/vi/abc/mqdefault.jpg', width: 320 }],
          },
          {
            id: 'PL_AAA_1',
            title: 'Playlist One Duplicate',
          },
          {
            id: 'UC_BAD_NOT_PLAYLIST',
            url: 'https://www.youtube.com/playlist?list=PL_BBB_2',
            title: 'Playlist Two From URL',
          },
          {
            id: '',
            webpage_url: 'https://www.youtube.com/playlist?list=PL_CCC_3',
            title: 'Playlist Three From Webpage URL',
          },
          {
            id: '',
            url: 'https://www.youtube.com/watch?v=NOT_A_PLAYLIST',
            title: 'Ignored Entry',
          },
        ],
      };

      const { spawn, calls } = makeSpawn((_cmd, _args, _opts, proc) => {
        proc.stdout.emit('data', Buffer.from(JSON.stringify(metadata)));
        proc.emit('close', 0);
      });

      const engine = createEngine({
        tools: { downloader: '/bin/yt-dlp', ffmpeg: '/bin/ffmpeg' },
        jsRuntime: null,
        spawn,
        checkSpace: () => ({ ok: true }),
        root,
      });

      const info = await engine.inspect({ kind: 'channel_playlists', id: '@Truyenhinhhomnay' });
      assert.ok(calls[0].args.includes('--flat-playlist'));
      assert.ok(calls[0].args.includes('--dump-single-json'));
      assert.ok(calls[0].args.includes('https://www.youtube.com/@Truyenhinhhomnay/playlists'));
      assert.equal(info.kind, 'channel_playlists');
      assert.equal(info.id, '@Truyenhinhhomnay');
      assert.equal(info.title, 'Truyen hinh hom nay - Playlists');
      assert.equal(info.thumbnailUrl, 'https://yt3.ggpht.com/ch-thumb.jpg');
      assert.deepEqual(
        info.playlists.map((p) => ({ id: p.id, title: p.title, videoCount: p.videoCount })),
        [
          { id: 'PL_AAA_1', title: 'Playlist One', videoCount: 12 },
          { id: 'PL_BBB_2', title: 'Playlist Two From URL', videoCount: null },
          { id: 'PL_CCC_3', title: 'Playlist Three From Webpage URL', videoCount: null },
        ],
      );
      assert.equal(info.playlists[0].thumbnailUrl, 'https://i.ytimg.com/vi/abc/mqdefault.jpg');
      assert.equal(info.playlists[1].thumbnailUrl, null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
