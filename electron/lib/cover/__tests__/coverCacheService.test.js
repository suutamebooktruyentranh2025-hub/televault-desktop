const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CoverCacheService, defaultImageProcessor } = require('../coverCacheService');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tv-cover-test-'));
}

function fakeJpegProcessor(srcPath, destBase) {
  const data = fs.readFileSync(srcPath);
  const outPath = `${destBase}.jpg`;
  fs.writeFileSync(outPath, Buffer.concat([Buffer.from('THUMB:'), data]));
  return outPath;
}

describe('CoverCacheService', () => {
  test('rejects unsafe or malformed chatId, messageId, and driveFileId values', async () => {
    const tmp = makeTempDir();
    try {
      const svc = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        imageProcessor: fakeJpegProcessor,
      });

      assert.equal(svc.getCachedVaultCoverPath('../evil', 10), null);
      assert.equal(svc.getCachedVaultCoverPath(-100123, -5), null);
      assert.equal(svc.getCachedVaultCoverPath(-100123, '10/../../etc'), null);
      assert.equal(svc.getCachedGDriveCoverPath('../secret'), null);
      assert.equal(svc.getCachedGDriveCoverPath('bad\x00id'), null);

      const badVault = await svc.getVaultCover({ chatId: '../x', messageId: 1 });
      assert.equal(badVault.ok, false);
      const badDrive = await svc.getGDriveCover({ driveFileId: '../../passwd' });
      assert.equal(badDrive.ok, false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('uses entry.localPath fast-path without invoking TDLib and serves subsequent calls from disk cache', async () => {
    const tmp = makeTempDir();
    try {
      const srcImg = path.join(tmp, 'source-cover.png');
      fs.writeFileSync(srcImg, 'png-bytes');

      let tdCalls = 0;
      const client = {
        invoke: async () => {
          tdCalls += 1;
          throw new Error('should not call TDLib');
        },
      };
      const db = {
        getByMessageId: (id) =>
          id === 42
            ? { messageId: 42, path: '/Manga/A/cover.png', size: 1200, localPath: srcImg }
            : null,
      };

      const svc = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        imageProcessor: fakeJpegProcessor,
      });

      const res1 = await svc.getVaultCover({ chatId: -100999, messageId: 42, db, client });
      assert.equal(res1.ok, true);
      assert.ok(fs.existsSync(res1.path));
      assert.equal(tdCalls, 0);
      assert.equal(svc.getCachedVaultCoverPath(-100999, 42), res1.path);

      // Delete original source to prove second call hits cached cover directly
      fs.rmSync(srcImg, { force: true });
      const res2 = await svc.getVaultCover({ chatId: -100999, messageId: 42, db: null, client });
      assert.equal(res2.ok, true);
      assert.equal(res2.path, res1.path);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('prefers TDLib document.thumbnail over full document download (even for >20MB image if server thumb exists)', async () => {
    const tmp = makeTempDir();
    try {
      const tdThumbFile = path.join(tmp, 'td-thumb.jpg');
      fs.writeFileSync(tdThumbFile, 'tiny-server-thumb');

      const downloadedFileIds = [];
      const client = {
        invoke: async (req) => {
          if (req._ === 'getMessage') {
            return {
              id: req.message_id,
              content: {
                _: 'messageDocument',
                document: {
                  thumbnail: {
                    file: { id: 777, size: 14_000, local: { is_downloading_completed: false, path: '' } },
                  },
                  document: { id: 888, size: 30 * 1024 * 1024, local: { is_downloading_completed: false, path: '' } },
                },
              },
            };
          }
          if (req._ === 'downloadFile') {
            downloadedFileIds.push(req.file_id);
            return {
              id: req.file_id,
              local: { is_downloading_completed: true, path: tdThumbFile },
            };
          }
          throw new Error(`Unexpected TDLib call: ${req._}`);
        },
      };

      const db = {
        getByMessageId: () => ({
          messageId: 55,
          path: '/Artbook/cover.png',
          size: 30 * 1024 * 1024,
          localPath: null,
        }),
      };

      const svc = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        imageProcessor: fakeJpegProcessor,
      });

      const res = await svc.getVaultCover({ chatId: -100500, messageId: 55, db, client });
      assert.equal(res.ok, true);
      assert.deepEqual(downloadedFileIds, [777]);
      assert.equal(fs.readFileSync(res.path, 'utf8'), 'THUMB:tiny-server-thumb');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('falls back to full document download when document.thumbnail is absent, and blocks >20MB without thumbnail', async () => {
    const tmp = makeTempDir();
    try {
      const tdDocFile = path.join(tmp, 'td-doc.webp');
      fs.writeFileSync(tdDocFile, 'full-webp-bytes');

      const client = {
        invoke: async (req) => {
          if (req._ === 'getMessage') {
            const isHuge = req.message_id === 99;
            return {
              id: req.message_id,
              content: {
                _: 'messageDocument',
                document: {
                  thumbnail: null,
                  document: {
                    id: isHuge ? 990 : 880,
                    size: isHuge ? 25 * 1024 * 1024 : 350_000,
                    local: { is_downloading_completed: false, path: '' },
                  },
                },
              },
            };
          }
          if (req._ === 'downloadFile') {
            return {
              id: req.file_id,
              local: { is_downloading_completed: true, path: tdDocFile },
            };
          }
          throw new Error(`Unexpected: ${req._}`);
        },
      };

      const db = {
        getByMessageId: (id) =>
          id === 99
            ? { messageId: 99, path: '/Huge/raw.png', size: 25 * 1024 * 1024, localPath: null }
            : { messageId: 88, path: '/Manga/B/cover.webp', size: 350_000, localPath: null },
      };

      const svc = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        imageProcessor: fakeJpegProcessor,
      });

      const okRes = await svc.getVaultCover({ chatId: -1001, messageId: 88, db, client });
      assert.equal(okRes.ok, true);

      const hugeRes = await svc.getVaultCover({ chatId: -1001, messageId: 99, db, client });
      assert.equal(hugeRes.ok, false);
      assert.equal(hugeRes.error, 'cover_too_large');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('deduplicates concurrent in-flight requests, enforces maxConcurrency, and caches negative failures briefly', async () => {
    const tmp = makeTempDir();
    try {
      const tdImg = path.join(tmp, 'img.jpg');
      fs.writeFileSync(tdImg, 'jpg-content');

      let active = 0;
      let peakActive = 0;
      let getMessageCalls = 0;

      const client = {
        invoke: async (req) => {
          if (req._ === 'getMessage') {
            getMessageCalls += 1;
            active += 1;
            peakActive = Math.max(peakActive, active);
            await new Promise((r) => setTimeout(r, 25));
            active -= 1;
            if (req.message_id === 404) {
              throw new Error('Message not found');
            }
            return {
              id: req.message_id,
              content: {
                _: 'messageDocument',
                document: {
                  thumbnail: {
                    file: { id: 1000 + req.message_id, local: { is_downloading_completed: true, path: tdImg } },
                  },
                },
              },
            };
          }
          throw new Error('unexpected');
        },
      };

      const svc = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        maxConcurrency: 2,
        failureTtlMs: 5000,
        imageProcessor: fakeJpegProcessor,
      });

      // 4 identical concurrent requests for message 10 -> only 1 getMessage call
      const sameResults = await Promise.all([
        svc.getVaultCover({ chatId: -1007, messageId: 10, client }),
        svc.getVaultCover({ chatId: -1007, messageId: 10, client }),
        svc.getVaultCover({ chatId: -1007, messageId: 10, client }),
        svc.getVaultCover({ chatId: -1007, messageId: 10, client }),
      ]);
      assert.equal(getMessageCalls, 1);
      for (const r of sameResults) assert.equal(r.ok, true);

      // 5 distinct concurrent requests -> peakActive must not exceed maxConcurrency (2)
      await Promise.all(
        [11, 12, 13, 14, 15].map((mid) => svc.getVaultCover({ chatId: -1007, messageId: mid, client })),
      );
      assert.ok(peakActive <= 2, `Expected peakActive <= 2, got ${peakActive}`);

      // Negative cooldown: second call for failing message 404 returns cached failure without calling TDLib again
      const callsBeforeFail = getMessageCalls;
      const fail1 = await svc.getVaultCover({ chatId: -1007, messageId: 404, client });
      const fail2 = await svc.getVaultCover({ chatId: -1007, messageId: 404, client });
      assert.equal(fail1.ok, false);
      assert.equal(fail2.ok, false);
      assert.equal(getMessageCalls - callsBeforeFail, 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('downloads and caches Google Drive cover thumbnail and cleans up temp download file', async () => {
    const tmp = makeTempDir();
    try {
      let downloadedTempPath = null;
      const api = {
        downloadFile: async (fileId, fileName, customTempDir) => {
          fs.mkdirSync(customTempDir, { recursive: true });
          const p = path.join(customTempDir, `${fileId}_${fileName}`);
          fs.writeFileSync(p, 'drive-cover-bytes');
          downloadedTempPath = p;
          return p;
        },
      };
      const db = {
        gdriveCacheNodesGet: (id) =>
          id === '1AbCdEfGhIjKlMnOp'
            ? { id, name: 'cover.jpg', mimeType: 'image/jpeg', isFolder: 0, size: 150_000 }
            : null,
        gdriveManifestGet: () => null,
      };

      const svc = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        imageProcessor: fakeJpegProcessor,
      });

      const res = await svc.getGDriveCover({ driveFileId: '1AbCdEfGhIjKlMnOp', db, api });
      assert.equal(res.ok, true);
      assert.ok(fs.existsSync(res.path));
      assert.equal(fs.readFileSync(res.path, 'utf8'), 'THUMB:drive-cover-bytes');
      assert.ok(downloadedTempPath && !fs.existsSync(downloadedTempPath), 'Temp download file must be cleaned up');
      assert.equal(svc.getCachedGDriveCoverPath('1AbCdEfGhIjKlMnOp'), res.path);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('defaultImageProcessor and CoverCacheService reject .svg, non-image files, and corrupt bytes instead of poisoning .jpg cache', async () => {
    const tmp = makeTempDir();
    try {
      const svgFile = path.join(tmp, 'diagram.svg');
      fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const cbzFile = path.join(tmp, 'vol01.cbz');
      fs.writeFileSync(cbzFile, 'PK\x03\x04fakezip');
      const corruptJpg = path.join(tmp, 'corrupt.jpg');
      fs.writeFileSync(corruptJpg, 'NOT_A_VALID_JPEG_HEADER');

      const destDir = path.join(tmp, 'out');
      fs.mkdirSync(destDir, { recursive: true });

      assert.throws(
        () => defaultImageProcessor(svgFile, path.join(destDir, '1'), { hintExt: '.svg' }),
        /unsupported_cover_format/,
      );
      assert.throws(
        () => defaultImageProcessor(cbzFile, path.join(destDir, '2'), { hintExt: '.cbz' }),
        /unsupported_cover_format/,
      );
      assert.throws(
        () => defaultImageProcessor(corruptJpg, path.join(destDir, '3'), { hintExt: '.jpg' }),
        /cover_decode_unavailable|invalid_image_header/,
      );

      // CoverCacheService must also refuse non-image TDLib documents when no server thumbnail exists
      const svc = new CoverCacheService({ coversDir: path.join(tmp, 'covers') });
      const nonImgRes = await svc.getVaultCover({
        chatId: -1001,
        messageId: 77,
        db: {
          getByMessageId: () => ({ messageId: 77, path: '/Docs/icon.svg', size: 100, localPath: null }),
        },
        client: {
          invoke: async () => ({
            id: 77,
            content: {
              _: 'messageDocument',
              document: {
                file_name: 'icon.svg',
                mime_type: 'image/svg+xml',
                thumbnail: null,
                document: { id: 901, size: 100, local: { is_downloading_completed: true, path: svgFile } },
              },
            },
          }),
        },
      });
      assert.equal(nonImgRes.ok, false);
      assert.equal(svc.getCachedVaultCoverPath(-1001, 77), null);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('isolates Telegram and Google Drive concurrency pools so slow Drive downloads do not starve Vault covers', async () => {
    const tmp = makeTempDir();
    try {
      const validWebp = path.join(tmp, 'thumb.webp');
      // Minimal valid RIFF....WEBP header
      fs.writeFileSync(validWebp, Buffer.from('52494646100000005745425056503820', 'hex'));

      let releaseDrive;
      const driveGate = new Promise((resolve) => {
        releaseDrive = resolve;
      });

      const api = {
        downloadFile: async (fileId, fileName, customTempDir) => {
          await driveGate;
          fs.mkdirSync(customTempDir, { recursive: true });
          const p = path.join(customTempDir, `${fileId}_${fileName}`);
          fs.writeFileSync(p, fs.readFileSync(validWebp));
          return p;
        },
      };

      const svc = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        maxConcurrency: 1,
        imageProcessor: fakeJpegProcessor,
      });

      // Occupy the single GDrive slot
      const drivePromise = svc.getGDriveCover({
        driveFileId: '1DriveSlowCoverId',
        db: { gdriveCacheNodesGet: () => ({ id: '1DriveSlowCoverId', name: 'cover.webp', isFolder: 0, size: 100 }) },
        api,
      });

      // Wait a tick to ensure GDrive slot is held, then verify Vault cover resolves immediately without waiting for driveGate
      await new Promise((r) => setTimeout(r, 15));
      const vaultRes = await svc.getVaultCover({
        chatId: -10055,
        messageId: 12,
        client: {
          invoke: async () => ({
            id: 12,
            content: {
              _: 'messageDocument',
              document: {
                thumbnail: {
                  file: { id: 123, local: { is_downloading_completed: true, path: validWebp } },
                },
              },
            },
          }),
        },
      });
      assert.equal(vaultRes.ok, true);

      releaseDrive();
      const driveRes = await drivePromise;
      assert.equal(driveRes.ok, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('prefetchCovers skips already-cached items, reports live progress, respects concurrency, and supports abort', async () => {
    const tmp = makeTempDir();
    try {
      const svc = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        imageProcessor: fakeJpegProcessor,
      });

      const cachedSet = new Set(['b']);
      const fetched = [];
      const progressEvents = [];

      const res = await svc.prefetchCovers({
        items: [
          { key: 'a', name: 'Midnight' },
          { key: 'b', name: 'Already Cached' },
          { key: 'c', name: 'One Piece' },
          { key: 'd', name: 'Broken' },
        ],
        concurrency: 2,
        isCached: (item) => cachedSet.has(item.key),
        fetchItem: async (item) => {
          fetched.push(item.key);
          await new Promise((r) => setTimeout(r, 15));
          if (item.key === 'd') return { ok: false, error: 'not_found' };
          return { ok: true, path: `/covers/${item.key}.jpg` };
        },
        onProgress: (snap) => progressEvents.push(snap),
      });

      assert.equal(res.cancelled, false);
      assert.equal(res.total, 4);
      assert.equal(res.processed, 4);
      assert.equal(res.downloaded, 2);
      assert.equal(res.cached, 1);
      assert.equal(res.failed, 1);
      assert.equal(fetched.includes('b'), false);
      assert.ok(progressEvents.length >= 2);
      assert.equal(progressEvents.at(-1).running, false);

      // Verify cancellation stops remaining items cleanly
      const controller = new AbortController();
      let cancelFetchCount = 0;
      const cancelRes = await svc.prefetchCovers({
        items: Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, name: `Folder ${i}` })),
        concurrency: 1,
        signal: controller.signal,
        isCached: () => false,
        fetchItem: async () => {
          cancelFetchCount += 1;
          await new Promise((r) => setTimeout(r, 10));
          controller.abort();
          return { ok: true, path: '/ok.jpg' };
        },
      });
      assert.equal(cancelRes.cancelled, true);
      assert.ok(cancelFetchCount < 10);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

test('a cover timeout leaves a foreground TDLib download of the same document running', async (t) => {
  const tmp = makeTempDir();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const active = new Set();
  const client = {
    async invoke(req) {
      if (req._ === 'getMessage') {
        return { content: { _: 'messageDocument', document: { file_name: 'cover.jpg', document: { id: 42, size: 1000 } } } };
      }
      if (req._ === 'cancelDownloadFile') active.delete(req.file_id);
      if (req._ === 'downloadFile') {
        active.add(req.file_id);
        if (req.synchronous) return new Promise(() => {});
      }
    },
  };
  await client.invoke({ _: 'downloadFile', file_id: 42, priority: 32, synchronous: false });
  const service = new CoverCacheService({ coversDir: tmp, tdTimeoutMs: 1000 });
  const result = await service.getVaultCover({ chatId: -100, messageId: 10, client });
  assert.match(result.error, /timeout.*downloadFile/);
  assert.ok(active.has(42));
});

test('Drive image revisions invalidate disk hits and obsolete synced copies', async (t) => {
  const tmp = makeTempDir();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const service = new CoverCacheService({ coversDir: tmp, imageProcessor: fakeJpegProcessor });
  // Both versions are two bytes. A size-only match can incorrectly mark v1 as synced.
  const md5V1 = '6654c734ccab8f440ff0825eb443dc7f';
  const md5V2 = '1b267619c4812cc46ee281747884ca50';
  const node = { name: 'cover.jpg', size: 2, md5Checksum: md5V1, modifiedTime: 'time1' };
  const oldPath = path.join(tmp, 'old.jpg');
  fs.writeFileSync(oldPath, 'v1');
  const db = {
    gdriveCacheNodesGet: () => node,
    gdriveManifestGet: () => ({ md5: node.md5Checksum, driveModifiedTime: node.modifiedTime, vaultPath: '/old.jpg', sha256: 'old' }),
    getEntriesByPath: () => [{ localPath: oldPath, sha256: 'old' }],
  };
  let calls = 0;
  const api = { async downloadFile(id, name, dir) {
    calls++;
    const file = path.join(dir, name);
    fs.writeFileSync(file, node.md5Checksum === md5V2 ? 'v2' : node.modifiedTime);
    return file;
  } };
  const load = () => service.getGDriveCover({ driveFileId: 'image42', db, api });
  const first = await load();
  assert.equal(fs.readFileSync(first.path, 'utf8'), 'THUMB:v1');
  assert.equal(calls, 0);
  for (const revision of ['v2', 'time3', 'time4']) {
    node.md5Checksum = revision === 'v2' ? md5V2 : null;
    node.modifiedTime = revision;
    const next = await load();
    assert.equal(fs.readFileSync(next.path, 'utf8'), 'THUMB:' + revision);
    assert.equal((await load()).path, next.path);
  }
  assert.equal(calls, 3);
});
