const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  createVaultEntry,
  dirMarker,
  buildDashboardStats,
  extractStoryFolder,
  hasExplicitFormatTag,
  collapseFormatVariantStoryFolders,
} = require('../src');

function f(id, path, size, mtime) {
  return createVaultEntry({
    messageId: id,
    path,
    size,
    sha256: 'h',
    mtime: new Date(mtime),
  });
}

describe('buildDashboardStats', () => {
  it('totals exclude trash and dir markers', () => {
    const entries = [
      f(1, '/a.txt', 100, '2026-07-01T10:00:00Z'),
      f(2, '/docs/b.pdf', 900, '2026-07-02T10:00:00Z'),
      f(3, '/Rác/deleted.txt', 5000, '2026-07-03T10:00:00Z'),
      dirMarker({ messageId: 4, path: '/docs/' }),
    ];
    const stats = buildDashboardStats(entries, { rangeDays: 30, today: new Date('2026-07-04T12:00:00Z') });
    assert.equal(stats.totalFiles, 2);
    assert.equal(stats.totalBytes, 1000);
  });

  it('top folders aggregate nested bytes', () => {
    const entries = [
      f(1, '/big/x.txt', 100, '2026-07-01T10:00:00Z'),
      f(2, '/big/sub/y.txt', 400, '2026-07-01T11:00:00Z'),
      f(3, '/small.txt', 50, '2026-07-01T12:00:00Z'),
    ];
    const stats = buildDashboardStats(entries, { rangeDays: 7, today: new Date('2026-07-04T12:00:00Z') });
    assert.equal(stats.topFolders[0].path, '/big/');
    assert.equal(stats.topFolders[0].bytes, 500);
    assert.equal(stats.topFolders[0].fileCount, 2);
  });

  it('top files sorted by size desc', () => {
    const entries = [
      f(1, '/a.txt', 10, '2026-07-01T10:00:00Z'),
      f(2, '/b.txt', 100, '2026-07-01T10:00:00Z'),
    ];
    const stats = buildDashboardStats(entries, { rangeDays: 7, today: new Date('2026-07-04T12:00:00Z') });
    assert.deepEqual(stats.topFiles.map((x) => x.messageId), [2, 1]);
  });

  it('uploadsPerDay buckets by date and zero-fills range', () => {
    const entries = [
      f(1, '/a.txt', 100, '2026-07-03T12:00:00Z'),
      f(2, '/b.txt', 200, '2026-07-04T12:00:00Z'),
    ];
    const statsWithFiles = buildDashboardStats(entries, {
      rangeDays: 3,
      today: new Date('2026-07-04T12:00:00Z'),
      timeZone: 'UTC',
      includeDayFiles: true,
    });
    assert.equal(statsWithFiles.uploadsPerDay.length, 3);
    const lastWithFiles = statsWithFiles.uploadsPerDay.at(-1);
    assert.equal(lastWithFiles.date, '2026-07-04');
    assert.equal(lastWithFiles.fileCount, 1);
    assert.equal(lastWithFiles.bytes, 200);
    assert.equal(statsWithFiles.uploadsPerDay[0].fileCount, 0);
    assert.equal(lastWithFiles.files.length, 1);
    assert.equal(lastWithFiles.files[0].messageId, 2);
    assert.equal(lastWithFiles.files[0].name, 'b.txt');

    const statsLight = buildDashboardStats(entries, {
      rangeDays: 3,
      today: new Date('2026-07-04T12:00:00Z'),
      timeZone: 'UTC',
    });
    assert.equal(statsLight.uploadsPerDay.at(-1).files, undefined);
  });

  it('aggregates story folders rolling up from format subfolders', () => {
    const entries = [
      f(1, '/Manga/Naruto/Naruto (CBZ)/Chap 01.cbz', 100, '2026-07-01T10:00:00Z'),
      f(2, '/Manga/Naruto/Naruto (MOBI)/Vol 01.mobi', 200, '2026-07-01T11:00:00Z'),
      f(3, '/Manga/One Piece/One Piece (CBZ)/Chap 01.cbz', 150, '2026-07-01T12:00:00Z'),
      f(4, '/Comics/Batman/Batman Issue 01.cbr', 80, '2026-07-01T13:00:00Z'),
    ];
    const stats = buildDashboardStats(entries, { rangeDays: 7, today: new Date('2026-07-04T12:00:00Z') });
    // Naruto total = 300, One Piece total = 150, Batman total = 80
    assert.equal(stats.topFolders[0].name, 'Naruto');
    assert.equal(stats.topFolders[0].path, '/Manga/Naruto/');
    assert.equal(stats.topFolders[0].subtext, 'Manga');
    assert.equal(stats.topFolders[0].bytes, 300);
    assert.equal(stats.topFolders[0].fileCount, 2);

    assert.equal(stats.topFolders[1].name, 'One Piece');
    assert.equal(stats.topFolders[1].path, '/Manga/One Piece/');
    assert.equal(stats.topFolders[1].bytes, 150);

    assert.equal(stats.topFolders[2].name, 'Batman');
    assert.equal(stats.topFolders[2].path, '/Comics/Batman/');
    assert.equal(stats.topFolders[2].bytes, 80);
  });

  it('extractStoryFolder rolls up compound format, device, edition, numeric, and Vietnamese subfolders', () => {
    const cases = [
      [
        '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/CBZ - Upscale/Vol 01.cbz',
        '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/',
      ],
      [
        '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/EPUB (Kindle)/Vol 01.epub',
        '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/',
      ],
      [
        '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/Seeds of Anxiety (Kindle)/Vol 01.mobi',
        '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/',
      ],
      [
        '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/[CBZ] Seeds of Anxiety/01.cbz',
        '/GDrive/Danh sách 2024/Seeds of Anxiety (English Upscale)/',
      ],
      [
        '/GDrive/Danh sách 2024/Boys on the Run (Upscale)/01-10/chap01.cbz',
        '/GDrive/Danh sách 2024/Boys on the Run (Upscale)/',
      ],
      [
        '/GDrive/Danh sách 2024/Boys on the Run (Upscale)/Bản đẹp/Vol 01.cbz',
        '/GDrive/Danh sách 2024/Boys on the Run (Upscale)/',
      ],
    ];
    for (const [input, expectedPath] of cases) {
      assert.equal(extractStoryFolder(input)?.path, expectedPath, input);
    }
  });

  it('extractStoryFolder does NOT roll up real story titles ending in (English Upscale) or (Scan) into category folders', () => {
    const cases = [
      [
        '/GDrive/Danh sách 2024/Danh sách truyện 2024/Seeds of Anxiety (English Upscale)/cover.jpg',
        '/GDrive/Danh sách 2024/Danh sách truyện 2024/Seeds of Anxiety (English Upscale)/',
      ],
      [
        '/GDrive/Danh sách truyện tranh (Năm 2)/Hanzawa - Chàng hung thủ số nhọ (Scan)/cover.jpg',
        '/GDrive/Danh sách truyện tranh (Năm 2)/Hanzawa - Chàng hung thủ số nhọ (Scan)/',
      ],
    ];
    for (const [input, expectedPath] of cases) {
      assert.equal(extractStoryFolder(input)?.path, expectedPath, input);
    }
  });

  it('recursively aggregates descendant files into parent story folders while keeping sibling stories under a category', () => {
    const entries = [
      f(1, '/GDrive/2024/My Story/cover.jpg', 100_000, '2026-07-01T10:00:00Z'),
      f(2, '/GDrive/2024/My Story/CustomArc/Vol 01.cbz', 50_000_000, '2026-07-01T11:00:00Z'),
      f(3, '/GDrive/2024/My Story/CustomArc/DeepNested/Vol 02.cbz', 60_000_000, '2026-07-01T12:00:00Z'),
      f(4, '/GDrive/2024/readme.txt', 1_000, '2026-07-01T09:00:00Z'),
      f(5, '/GDrive/2024/Story A/01.cbz', 10_000_000, '2026-07-01T10:00:00Z'),
      f(6, '/GDrive/2024/Story B/01.cbz', 20_000_000, '2026-07-01T10:00:00Z'),
    ];
    const stats = buildDashboardStats(entries, { rangeDays: 7, today: new Date('2026-07-04T12:00:00Z') });
    const myStory = stats.topFolders.find((row) => row.path === '/GDrive/2024/My Story/');
    assert.ok(myStory, 'My Story should exist');
    assert.equal(myStory.bytes, 110_100_000);
    assert.equal(myStory.fileCount, 3);

    const storyA = stats.topFolders.find((row) => row.path === '/GDrive/2024/Story A/');
    const storyB = stats.topFolders.find((row) => row.path === '/GDrive/2024/Story B/');
    assert.ok(storyA, 'Story A should remain present');
    assert.ok(storyB, 'Story B should remain present');
  });

  it('extractStoryFolder guards against poisoning category folders with bracketed formats, prefix collisions, years, or ambiguous titles', () => {
    const cases = [
      ['/GDrive/Danh sách 2024/Doraemon (CBZ)/Vol 01.cbz', '/GDrive/Danh sách 2024/Doraemon (CBZ)/'],
      ['/GDrive/Danh sách 2024/[CBZ] One Piece/01.cbz', '/GDrive/Danh sách 2024/[CBZ] One Piece/'],
      ['/GDrive/Truyện/Truyện Kiều/01.epub', '/GDrive/Truyện/Truyện Kiều/'],
      ['/GDrive/Manga/Manga Bomber/01.cbz', '/GDrive/Manga/Manga Bomber/'],
      ['/GDrive/2024/2024 Best/01.cbz', '/GDrive/2024/2024 Best/'],
      ['/GDrive/Danh sách/2024/note.txt', '/GDrive/Danh sách/2024/'],
      ['/GDrive/Light Novel/86/Vol 01.epub', '/GDrive/Light Novel/86/'],
      ['/GDrive/Manga/Act-Age/Vol 01.cbz', '/GDrive/Manga/Act-Age/'],
    ];
    for (const [input, expectedPath] of cases) {
      assert.equal(extractStoryFolder(input)?.path, expectedPath, input);
    }
    assert.equal(extractStoryFolder(null), null);
    assert.equal(extractStoryFolder(''), null);
  });

  it('buildDashboardStats handles missing size and invalid mtime safely without NaN or RangeError', () => {
    const entries = [
      { messageId: 1, path: '/GDrive/Story/a.cbz', size: undefined, mtime: undefined },
      { messageId: 2, path: '/GDrive/Story/b.cbz', size: 1024, mtime: 'invalid-date' },
    ];
    const stats = buildDashboardStats(entries, { rangeDays: 7, today: new Date('2026-07-04T12:00:00Z') });
    assert.equal(stats.totalBytes, 1024);
    assert.equal(stats.topFolders[0].bytes, 1024);
  });

  it('hasExplicitFormatTag distinguishes concrete format tags from plain edition words', () => {
    assert.equal(hasExplicitFormatTag('Arika Của Tôi (CBZ)'), true);
    assert.equal(hasExplicitFormatTag('Koi wa Ameagari no You ni (Upscale MOBI)'), true);
    assert.equal(hasExplicitFormatTag('[CBZ] One Piece'), true);
    assert.equal(hasExplicitFormatTag('Seeds of Anxiety (English Upscale)'), false);
    assert.equal(hasExplicitFormatTag('Hanzawa (Scan)'), false);
  });

  it('extractStoryFolder rolls up shortened/bilingual format subfolders into main story', () => {
    const cases = [
      [
        '/GDrive/Danh sách 2024/Arika Của Tôi - Watashi No Arika/Arika Của Tôi (CBZ)/T01.cbz',
        '/GDrive/Danh sách 2024/Arika Của Tôi - Watashi No Arika/',
      ],
      [
        '/GDrive/Danh sách 2024/After the Rain - Koi wa Ameagari no You ni (English Upscale)/Koi wa Ameagari no You ni (Upscale MOBI)/T01.mobi',
        '/GDrive/Danh sách 2024/After the Rain - Koi wa Ameagari no You ni (English Upscale)/',
      ],
      [
        '/GDrive/Danh sách 2024/Nisekoi/Nisekoi - Tình Yêu Ngang Trái (CBZ)/T01.cbz',
        '/GDrive/Danh sách 2024/Nisekoi/',
      ],
      [
        '/GDrive/Danh sách 2024/Hoàng Tử Tennis Phần 1/Hoàng Tử Tennis (MOBI)/T01.mobi',
        '/GDrive/Danh sách 2024/Hoàng Tử Tennis Phần 1/',
      ],
      [
        '/GDrive/Danh sách 2024/Mankichi Đại Tướng Nhóc Con/Đại Tướng Nhóc Con (CBZ)/T01.cbz',
        '/GDrive/Danh sách 2024/Mankichi Đại Tướng Nhóc Con/',
      ],
    ];
    for (const [input, expected] of cases) {
      assert.equal(extractStoryFolder(input)?.path, expected, input);
    }
  });

  it('collapseFormatVariantStoryFolders collapses paired alias variants and single format child under parent story without collapsing category folders', () => {
    const input = new Set([
      '/GDrive/2024/Arya-san bàn bên (Upscale)/Alya Sometimes Hides (Upscale CBZ)/',
      '/GDrive/2024/Arya-san bàn bên (Upscale)/Alya Sometimes Hides (Upscale MOBI)/',
      '/GDrive/2024/Cô Dâu Thảo Nguyên/',
      '/GDrive/2024/Cô Dâu Thảo Nguyên/Cô Dâu Thảo Nguyen (CBZ)/',
      '/GDrive/Danh sách truyện 2024/Story A (CBZ)/',
      '/GDrive/Danh sách truyện 2024/Story B (MOBI)/',
      '/GDrive/SoloCat/Only One (CBZ)/',
    ]);
    const collapsed = collapseFormatVariantStoryFolders(input);
    assert.deepEqual(
      [...collapsed].sort(),
      [
        '/GDrive/2024/Arya-san bàn bên (Upscale)/',
        '/GDrive/2024/Cô Dâu Thảo Nguyên/',
        '/GDrive/Danh sách truyện 2024/Story A (CBZ)/',
        '/GDrive/Danh sách truyện 2024/Story B (MOBI)/',
        '/GDrive/SoloCat/Only One (CBZ)/',
      ].sort(),
    );
  });
});
