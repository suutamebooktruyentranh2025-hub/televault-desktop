const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openIndexDb } = require('../../db/indexDb');
const { registerBrowseHandlers } = require('../../ipc/vault/browseHandlers');
const { CoverCacheService } = require('../../cover/coverCacheService');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tv-browse-cover-'));
}

describe('Vault browse cover listing & IPC', () => {
  test('vault:getListing, vault:getFlatStories, and vault:getFoldersDetails include coverMessageId, coverLocalPath, and formats', async () => {
    const tmp = makeTempDir();
    let db;
    try {
      db = openIndexDb(path.join(tmp, 'index.db'));
      const localCover = path.join(tmp, 'midnight-cover.jpg');
      fs.writeFileSync(localCover, 'jpeg-bytes');

      db.upsert({
        messageId: 10,
        path: '/Manga/Midnight/cover.jpg',
        size: 180_000,
        sha256: 'sha10',
        mtime: new Date('2026-12-17T00:00:00Z'),
        tags: [],
        localPath: localCover,
      });
      db.upsert({
        messageId: 11,
        path: '/Manga/Midnight/Tập 01.cbz',
        size: 80_000_000,
        sha256: 'sha11',
        mtime: new Date('2026-12-17T01:00:00Z'),
        tags: [],
        localPath: null,
      });
      db.upsert({
        messageId: 12,
        path: '/Manga/Midnight/Tập 01.mobi',
        size: 40_000_000,
        sha256: 'sha12',
        mtime: new Date('2026-12-17T02:00:00Z'),
        tags: [],
        localPath: null,
      });
      db.upsert({
        messageId: 20,
        path: '/Manga/One Piece/CBZ/poster.png',
        size: 210_000,
        sha256: 'sha20',
        mtime: new Date('2026-12-01T00:00:00Z'),
        tags: [],
        localPath: null,
      });
      db.upsert({
        messageId: 21,
        path: '/Manga/One Piece/CBZ/Vol 01.cbz',
        size: 95_000_000,
        sha256: 'sha21',
        mtime: new Date('2026-12-01T01:00:00Z'),
        tags: [],
        localPath: null,
      });

      const coverService = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        imageProcessor: (src, destBase) => {
          const out = `${destBase}.jpg`;
          fs.writeFileSync(out, fs.readFileSync(src));
          return out;
        },
      });

      const handlers = new Map();
      const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
      registerBrowseHandlers(ipcMain, {
        isReady: () => true,
        getDb: () => db,
        getChatId: () => -100111,
        getActiveVaultChatId: () => -100111,
        getCoverCacheService: () => coverService,
      });

      for (const channel of ['vault:getListing', 'vault:getFlatFiles', 'vault:getFlatStories', 'vault:allTags', 'vault:getFoldersDetails']) {
        const stale = await handlers.get(channel)(null, { expectedChatId: -100222, folder: '/' });
        assert.equal(stale.ok, false, channel);
      }

      // 1. Hierarchical folder listing under /Manga/
      const listing = await handlers.get('vault:getListing')(null, {
        folder: '/Manga/',
        sortField: 'name',
        sortDirection: 'asc',
      });
      assert.equal(listing.ok, true);
      assert.equal(listing.folders.length, 2);
      const midnightFolder = listing.folders.find((f) => f.name === 'Midnight');
      assert.equal(midnightFolder.coverMessageId, 10);
      assert.equal(midnightFolder.coverLocalPath, localCover);
      assert.deepEqual(midnightFolder.formats, ['cbz', 'mobi']);

      const opFolder = listing.folders.find((f) => f.name === 'One Piece');
      assert.equal(opFolder.coverMessageId, 20);
      assert.equal(opFolder.coverLocalPath, null);
      assert.deepEqual(opFolder.formats, ['cbz']);

      // 2. Flat Stories scope (Bộ truyện)
      const stories = await handlers.get('vault:getFlatStories')(null, {
        sortField: 'name',
        sortDirection: 'asc',
      });
      assert.equal(stories.ok, true);
      assert.equal(stories.folders.length, 2);
      const midnightStory = stories.folders.find((f) => f.name === 'Midnight');
      assert.equal(midnightStory.coverMessageId, 10);
      assert.equal(midnightStory.coverLocalPath, localCover);
      assert.deepEqual(midnightStory.formats, ['cbz', 'mobi']);

      const opStory = stories.folders.find((f) => f.name === 'One Piece');
      assert.equal(opStory.coverMessageId, 20);
      assert.deepEqual(opStory.formats, ['cbz']);

      // 3. Tag folder details
      const details = await handlers.get('vault:getFoldersDetails')(null, {
        paths: ['/Manga/Midnight/', '/Manga/One Piece/'],
      });
      assert.equal(details.ok, true);
      assert.equal(details.folders[0].coverMessageId, 10);
      assert.deepEqual(details.folders[0].formats, ['cbz', 'mobi']);
      assert.equal(details.folders[1].coverMessageId, 20);
      assert.deepEqual(details.folders[1].formats, ['cbz']);
    } finally {
      db?.close?.();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('vault:getCoverThumbnail resolves thumbnails for both Personal Vault and Shared Vaults', async () => {
    const tmp = makeTempDir();
    let personalDb;
    let sharedDb;
    try {
      personalDb = openIndexDb(path.join(tmp, 'personal.db'));
      sharedDb = openIndexDb(path.join(tmp, 'shared.db'));

      const tdFile = path.join(tmp, 'td-shared-thumb.jpg');
      fs.writeFileSync(tdFile, 'shared-thumb-data');

      personalDb.upsert({
        messageId: 100,
        path: '/Personal/cover.jpg',
        size: 100_000,
        sha256: 'p100',
        mtime: new Date(),
        tags: [],
        localPath: tdFile,
      });
      sharedDb.upsert({
        messageId: 200,
        path: '/Shared/cover.jpg',
        size: 120_000,
        sha256: 's200',
        mtime: new Date(),
        tags: [],
        localPath: null,
      });

      const coverService = new CoverCacheService({
        coversDir: path.join(tmp, 'covers'),
        imageProcessor: (src, destBase) => {
          const out = `${destBase}.jpg`;
          fs.writeFileSync(out, fs.readFileSync(src));
          return out;
        },
      });

      const client = {
        invoke: async (req) => {
          if (req._ === 'getMessage' && req.chat_id === -100888 && req.message_id === 200) {
            return {
              id: 200,
              content: {
                _: 'messageDocument',
                document: {
                  thumbnail: {
                    file: { id: 5001, local: { is_downloading_completed: true, path: tdFile } },
                  },
                },
              },
            };
          }
          throw new Error(`Unexpected TDLib call: ${JSON.stringify(req)}`);
        },
      };

      const handlers = new Map();
      const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
      registerBrowseHandlers(ipcMain, {
        isReady: () => true,
        getDb: () => personalDb,
        getClient: () => client,
        getChatId: () => -100111,
        getActiveVaultChatId: () => -100111,
        getCoverCacheService: () => coverService,
        getSharedVaults: () => ({
          getInstance: (chatId) => (Number(chatId) === -100888 ? { db: sharedDb } : null),
        }),
      });

      const getCover = handlers.get('vault:getCoverThumbnail');
      assert.ok(getCover, 'vault:getCoverThumbnail handler must be registered');

      const personalRes = await getCover(null, { messageId: 100 });
      assert.equal(personalRes.ok, true);
      assert.ok(fs.existsSync(personalRes.path));

      const sharedRes = await getCover(null, { chatId: -100888, messageId: 200 });
      assert.equal(sharedRes.ok, true);
      assert.ok(fs.existsSync(sharedRes.path));

      // Verify shared vault listing keeps file.localPath === null while exposing file.thumbnailPath
      const { readListing, buildListing } = require('../../vault/listing');
      sharedDb.upsert({
        messageId: 200,
        path: '/Shared/cover.jpg',
        size: 120_000,
        sha256: 's200',
        mtime: new Date(),
        tags: [],
        localPath: '/uploader/machine/leak.jpg',
      });
      const sharedListing = readListing(
        sharedDb,
        'folders',
        {
          chatId: -100888,
          folder: '/Shared/',
          resolveCachedCover: (mid) => coverService.getCachedVaultCoverPath(-100888, mid),
        },
        () => buildListing(sharedDb, { folder: '/Shared/' }),
      );
      assert.equal(sharedListing.files.length, 1);
      assert.equal(sharedListing.files[0].localPath, null);
      assert.equal(sharedListing.files[0].thumbnailPath, sharedRes.path);

      // Verify getFoldersDetails without trailing slash does NOT prefix-match sibling folders
      personalDb.upsert({
        messageId: 101,
        path: '/PersonalExtra/book.mobi',
        size: 500_000,
        sha256: 'p101',
        mtime: new Date(),
        tags: [],
        localPath: null,
      });
      const detailsNoSlash = await handlers.get('vault:getFoldersDetails')(null, {
        paths: ['/Personal'],
      });
      assert.deepEqual(detailsNoSlash.folders[0].formats, []);

      // 4. Test vault:prefetchCovers, vault:getCoverPrefetchStatus, vault:cancelCoverPrefetch
      const prefetchHandler = handlers.get('vault:prefetchCovers');
      const statusHandler = handlers.get('vault:getCoverPrefetchStatus');
      const cancelHandler = handlers.get('vault:cancelCoverPrefetch');
      assert.ok(prefetchHandler, 'vault:prefetchCovers handler must be registered');
      assert.ok(statusHandler, 'vault:getCoverPrefetchStatus handler must be registered');
      assert.ok(cancelHandler, 'vault:cancelCoverPrefetch handler must be registered');

      const prefetchRes = await prefetchHandler(null, { chatId: null });
      assert.equal(prefetchRes.ok, true);
      assert.equal(prefetchRes.total, 1);
      assert.equal(prefetchRes.downloaded + prefetchRes.cached, 1);

      const finalStatus = await statusHandler(null, {});
      assert.equal(finalStatus.ok, true);
      assert.equal(finalStatus.running, false);

      const cancelRes = await cancelHandler(null, {});
      assert.equal(cancelRes.ok, true);
    } finally {
      personalDb?.close?.();
      sharedDb?.close?.();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
