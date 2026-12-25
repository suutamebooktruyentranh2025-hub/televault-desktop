const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  isCoverImageFile,
  isCoverWrapperSubfolder,
  scoreCoverCandidate,
  pickBestFolderCover,
  extractVolumeFormat,
  sortVolumeFormats,
  collectVaultCoverTargets,
  buildFolderListingMetadata,
} = require('../src');

function makeEntry(messageId, path, size = 250_000, extra = {}) {
  return {
    messageId,
    path,
    size,
    sha256: `sha-${messageId}`,
    mtime: extra.mtime || new Date('2026-12-20T00:00:00Z'),
    tags: extra.tags || [],
    localPath: extra.localPath ?? null,
    parts: extra.parts ?? null,
  };
}

describe('coverPicker', () => {
  it('recognizes standard cover image extensions and rejects hidden/macOS metadata files', () => {
    assert.equal(isCoverImageFile('cover.jpg'), true);
    assert.equal(isCoverImageFile('Poster.PNG'), true);
    assert.equal(isCoverImageFile('001.webp'), true);
    assert.equal(isCoverImageFile('front.avif'), true);
    assert.equal(isCoverImageFile('._cover.jpg'), false);
    assert.equal(isCoverImageFile('.DS_Store'), false);
    assert.equal(isCoverImageFile('.hidden.png'), false);
    assert.equal(isCoverImageFile('vol01.cbz'), false);
  });

  it('prefers direct cover stem > direct hinted/title image > direct first natural image > wrapper subfolder cover', () => {
    const folder = '/Manga/Midnight/';
    const entries = [
      makeEntry(1, '/Manga/Midnight/002.jpg'),
      makeEntry(2, '/Manga/Midnight/001.jpg'),
      makeEntry(3, '/Manga/Midnight/poster.png'),
      makeEntry(4, '/Manga/Midnight/cover.jpg', 180_000, { localPath: '/tmp/cover.jpg' }),
      makeEntry(5, '/Manga/Midnight/Midnight - Vol 01.cbz', 95_000_000),
      makeEntry(6, '/Manga/Midnight/Midnight - Vol 01.mobi', 45_000_000),
    ];

    const picked = pickBestFolderCover(entries, folder, 'Midnight');
    assert.ok(picked);
    assert.equal(picked.messageId, 4);
    assert.equal(picked.localPath, '/tmp/cover.jpg');

    // Without cover.jpg, poster.png wins over 001.jpg
    const withoutCover = entries.filter((e) => e.messageId !== 4);
    assert.equal(pickBestFolderCover(withoutCover, folder, 'Midnight')?.messageId, 3);

    // Without poster.png, 001.jpg wins over 002.jpg by natural sort
    const onlyPages = withoutCover.filter((e) => e.messageId !== 3);
    assert.equal(pickBestFolderCover(onlyPages, folder, 'Midnight')?.messageId, 2);
  });

  it('picks cover from format or chapter wrapper subfolders when root folder has no direct image', () => {
    const folder = '/Manga/Rosen Garten Saga/';
    const entries = [
      makeEntry(10, '/Manga/Rosen Garten Saga/CBZ/Vol 01.cbz', 80_000_000),
      makeEntry(11, '/Manga/Rosen Garten Saga/CBZ/cover.webp', 210_000),
      makeEntry(12, '/Manga/Rosen Garten Saga/MOBI/Vol 01.mobi', 50_000_000),
    ];

    assert.equal(isCoverWrapperSubfolder('CBZ', 'Rosen Garten Saga'), true);
    assert.equal(isCoverWrapperSubfolder('Chap 1', 'Rosen Garten Saga'), true);
    assert.equal(isCoverWrapperSubfolder('Season 2', 'Rosen Garten Saga'), true);
    assert.equal(isCoverWrapperSubfolder('Rosen Garten Saga (CBZ)', 'Rosen Garten Saga'), true);
    assert.equal(isCoverWrapperSubfolder('One Piece', 'Manga'), false);

    const picked = pickBestFolderCover(entries, folder, 'Rosen Garten Saga');
    assert.ok(picked);
    assert.equal(picked.messageId, 11);
  });

  it('does NOT hijack an unrelated child series cover for a multi-series category folder', () => {
    const entries = [
      makeEntry(20, '/Manga/Midnight/cover.jpg', 180_000),
      makeEntry(21, '/Manga/Midnight/Vol 01.cbz', 90_000_000),
      makeEntry(22, '/Manga/One Piece/cover.jpg', 190_000),
      makeEntry(23, '/Manga/One Piece/Vol 01.cbz', 95_000_000),
    ];

    const categoryPick = pickBestFolderCover(entries, '/Manga/', 'Manga');
    assert.equal(categoryPick, null);

    const seriesPick = pickBestFolderCover(entries, '/Manga/One Piece/', 'One Piece');
    assert.equal(seriesPick?.messageId, 22);
  });

  it('skips zero-byte, multi-part, and oversized (> 20 MB) image files when picking covers', () => {
    const folder = '/Artbook/';
    const entries = [
      makeEntry(30, '/Artbook/cover.jpg', 0),
      makeEntry(31, '/Artbook/poster.png', 25 * 1024 * 1024),
      makeEntry(32, '/Artbook/folder.jpg', 500_000, { parts: [{ messageId: 100 }, { messageId: 101 }] }),
      makeEntry(33, '/Artbook/thumb.webp', 320_000),
    ];

    const picked = pickBestFolderCover(entries, folder, 'Artbook');
    assert.equal(picked?.messageId, 33);
  });

  it('extracts and orders volume formats matching Crawler PC format priority', () => {
    assert.equal(extractVolumeFormat('Midnight Vol 1.CBZ'), 'cbz');
    assert.equal(extractVolumeFormat('Midnight Vol 1.mobi'), 'mobi');
    assert.equal(extractVolumeFormat('cover.jpg'), null);
    assert.deepEqual(sortVolumeFormats(['zip', 'mobi', 'cbz', 'pdf', 'mobi']), ['cbz', 'mobi', 'pdf', 'zip']);
  });

  it('enriches buildFolderListingMetadata with coverMessageId, coverLocalPath, and formats in one pass', () => {
    const entries = [
      makeEntry(101, '/Truyện/Midnight/cover.jpg', 150_000, { localPath: '/cache/midnight.jpg' }),
      makeEntry(102, '/Truyện/Midnight/Tập 1.cbz', 50_000_000),
      makeEntry(103, '/Truyện/Midnight/MOBI/Tập 1.mobi', 35_000_000),
      makeEntry(104, '/Truyện/One Piece/CBZ/poster.png', 220_000),
      makeEntry(105, '/Truyện/One Piece/CBZ/Vol 1.cbz', 60_000_000),
      makeEntry(106, '/Truyện/Trống/', 0),
    ];

    const { folderMetadataMap } = buildFolderListingMetadata(entries, '/Truyện/', [
      'Midnight',
      'One Piece',
      'Trống',
    ]);

    const midnight = folderMetadataMap.get('Midnight');
    assert.equal(midnight.coverMessageId, 101);
    assert.equal(midnight.coverLocalPath, '/cache/midnight.jpg');
    assert.deepEqual(midnight.formats, ['cbz', 'mobi']);

    const onePiece = folderMetadataMap.get('One Piece');
    assert.equal(onePiece.coverMessageId, 104);
    assert.equal(onePiece.coverLocalPath, null);
    assert.deepEqual(onePiece.formats, ['cbz']);

    const emptyFolder = folderMetadataMap.get('Trống');
    assert.equal(emptyFolder.coverMessageId, null);
    assert.equal(emptyFolder.coverLocalPath, null);
    assert.deepEqual(emptyFolder.formats, []);

    // Category root / listing should not hijack Midnight or One Piece cover for /Truyện/
    const rootMeta = buildFolderListingMetadata(entries, '/', ['Truyện']);
    const truyen = rootMeta.folderMetadataMap.get('Truyện');
    assert.equal(truyen.coverMessageId, null);
    assert.deepEqual(truyen.formats, ['cbz', 'mobi']);
  });

  it('collectVaultCoverTargets returns unique cover targets per non-trash folder and ignores category-only folders', () => {
    const entries = [
      makeEntry(1, '/Manga/Midnight/cover.jpg', 150_000, { localPath: '/tmp/m.jpg' }),
      makeEntry(2, '/Manga/Midnight/Vol 1.cbz', 50_000_000),
      makeEntry(3, '/Manga/One Piece/CBZ/poster.png', 200_000),
      makeEntry(4, '/Manga/One Piece/CBZ/Vol 1.cbz', 55_000_000),
      makeEntry(5, '/Manga/One Piece/001.jpg', 180_000),
      makeEntry(6, '/Rác/Deleted/cover.jpg', 150_000),
      makeEntry(7, '/root-cover.jpg', 150_000),
      makeEntry(8, '/Manga/Empty/', 0),
    ];

    const targets = collectVaultCoverTargets(entries);
    assert.equal(targets.length, 2);

    const byPath = new Map(targets.map((t) => [t.folderPath, t]));
    assert.deepEqual(byPath.get('/Manga/Midnight/'), {
      folderPath: '/Manga/Midnight/',
      name: 'Midnight',
      messageId: 1,
      localPath: '/tmp/m.jpg',
    });
    // Direct 001.jpg outranks wrapper CBZ/poster.png for /Manga/One Piece/,
    // while /Manga/One Piece/CBZ/ keeps its own direct poster.png only if non-wrapper?
    // Wait: /Manga/One Piece/CBZ/ is a separate folder path with its own direct poster.png.
    assert.equal(byPath.get('/Manga/One Piece/').messageId, 5);
    assert.equal(byPath.has('/Rác/Deleted/'), false);
    assert.equal(byPath.has('/Manga/'), false);
  });
});
