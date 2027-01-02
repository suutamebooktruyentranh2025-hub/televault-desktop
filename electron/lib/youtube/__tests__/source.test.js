const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

let mod;
async function loadSource() {
  if (!mod) {
    mod = await import('../source.mjs');
  }
  return mod;
}

describe('youtube/source.mjs', () => {
  test('mixed scope', async () => {
    const { parseSource, canonical, fileName } = await loadSource();
    const url = 'https://www.youtube.com/watch?v=AbCd1234567&list=PL123&si=tracking';
    assert.equal(canonical(parseSource(url)), 'https://www.youtube.com/watch?v=AbCd1234567');
    assert.deepEqual(parseSource(url, 'playlist'), { kind: 'playlist', id: 'PL123' });
    assert.throws(() => parseSource('https://youtube.com.example/watch?v=AbCd1234567'));
    assert.equal(fileName('A/B', 'AbCd1234567'), 'A B [AbCd1234567].mp4');
  });

  test('supports youtu.be, shorts, embed, live, and playlist URLs', async () => {
    const { parseSource, canonical, inspectSourceUrl } = await loadSource();
    const cases = [
      ['https://youtu.be/dQw4w9WgXcQ?si=abc', { kind: 'video', id: 'dQw4w9WgXcQ' }, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
      ['https://www.youtube.com/shorts/AbCdEfGh_12?feature=share', { kind: 'video', id: 'AbCdEfGh_12' }, 'https://www.youtube.com/watch?v=AbCdEfGh_12'],
      ['https://m.youtube.com/embed/ZyXwVu-9876', { kind: 'video', id: 'ZyXwVu-9876' }, 'https://www.youtube.com/watch?v=ZyXwVu-9876'],
      ['https://youtube.com/live/LiveEnded_1?t=120', { kind: 'video', id: 'LiveEnded_1' }, 'https://www.youtube.com/watch?v=LiveEnded_1'],
      ['https://www.youtube.com/playlist?list=PLabc_123-XYZ&si=track', { kind: 'playlist', id: 'PLabc_123-XYZ' }, 'https://www.youtube.com/playlist?list=PLabc_123-XYZ'],
    ];

    for (const [input, expected, expectedCanonical] of cases) {
      const parsed = parseSource(input);
      assert.deepEqual(parsed, expected, `input: ${input}`);
      assert.equal(canonical(parsed), expectedCanonical, `canonical: ${input}`);
    }

    assert.deepEqual(
      inspectSourceUrl('https://www.youtube.com/watch?v=AbCd1234567&list=PL_abc-123&index=3'),
      { kind: 'mixed', videoId: 'AbCd1234567', playlistId: 'PL_abc-123' },
    );
  });

  test('rejects invalid hosts, credentials, missing IDs, and illegal ID characters', async () => {
    const { parseSource } = await loadSource();
    const badInputs = [
      '',
      '   ',
      'not a url',
      'ftp://www.youtube.com/watch?v=AbCd1234567',
      'https://user:pass@www.youtube.com/watch?v=AbCd1234567',
      'https://evil-youtube.com/watch?v=AbCd1234567',
      'https://youtube.com.example/watch?v=AbCd1234567',
      'https://www.youtube.com/watch',
      'https://www.youtube.com/watch?v=',
      'https://www.youtube.com/watch?v=bad$id',
      'https://www.youtube.com/watch?v=../evil',
      'https://www.youtube.com/playlist?list=bad;id',
      'https://youtu.be/',
      'https://www.youtube.com/shorts/',
    ];

    for (const bad of badInputs) {
      assert.throws(() => parseSource(bad), `expected throw for: ${bad}`);
    }
  });

  test('destination and folder normalization match mobile rules and block traversal', async () => {
    const { destination, normalizeFolder, sanitizeYoutubeName, fileName } = await loadSource();

    assert.equal(destination({ kind: 'video', id: 'AbCd1234567' }, 'My Video'), '/YouTube/Single Videos/');
    assert.equal(destination({ kind: 'playlist', id: 'PL1' }, 'My: Playlist / 2027?'), '/YouTube/My Playlist 2027/');
    assert.equal(destination({ kind: 'playlist', id: 'PL1' }, 'A'.repeat(100)), `/YouTube/${'A'.repeat(60)}/`);
    assert.equal(destination({ kind: 'video', id: 'AbCd1234567' }, 'X', 'Custom\\Folder//Sub'), '/Custom/Folder/Sub/');

    assert.equal(normalizeFolder(''), '/YouTube/');
    assert.equal(normalizeFolder('YouTube/Test'), '/YouTube/Test/');
    assert.throws(() => normalizeFolder('/YouTube/../Secret/'));
    assert.throws(() => normalizeFolder('..'));

    assert.equal(sanitizeYoutubeName('...'), '...');
    assert.equal(sanitizeYoutubeName('..'), 'YouTube Video');
    assert.equal(sanitizeYoutubeName('   '), 'YouTube Video');
    assert.equal(sanitizeYoutubeName('/\\:*?"<>|'), 'YouTube Video');

    const longTitle = 'T'.repeat(120);
    assert.equal(fileName(longTitle, 'AbCd1234567'), `${'T'.repeat(90)} [AbCd1234567].mp4`);
    assert.equal(fileName('..', 'AbCd1234567'), 'YouTube Video [AbCd1234567].mp4');
  });

  test('extractVideoIdFromName matches desktop and mobile TVENC filenames', async () => {
    const { extractVideoIdFromName } = await loadSource();
    assert.equal(extractVideoIdFromName('Tên cũ [AbCd1234567].mp4'), 'AbCd1234567');
    assert.equal(extractVideoIdFromName('Tên cũ [AbCd1234567].mp4.tvenc'), 'AbCd1234567');
    assert.equal(extractVideoIdFromName('Title [ZyXw_12-345].MP4.TVENC'), 'ZyXw_12-345');
    assert.equal(extractVideoIdFromName('No id here.mp4'), null);
  });

  test('extractSourcesFromText parses multiple URLs, prose, bare links, mixed scope, and deduplicates', async () => {
    const { extractSourcesFromText } = await loadSource();

    const text = [
      'Check out https://www.youtube.com/playlist?list=PL_ONE-123,',
      'also (https://youtu.be/AbCd1234567) and www.youtube.com/playlist?list=PL_TWO_456.',
      'Duplicate: https://www.youtube.com/playlist?list=PL_ONE-123&si=track',
      'Mixed: https://www.youtube.com/watch?v=MixedVid123&list=PL_MIXED_789&index=2',
      'Ignore: https://example.com/playlist?list=NOTYT and https://youtube.com.evil/playlist?list=BAD',
      'Shorts: https://youtube.com/shorts/ShortVid_12?feature=share',
      'Plain words without links',
    ].join('\n');

    const resPlaylistDefault = extractSourcesFromText(text);
    assert.deepEqual(resPlaylistDefault.sources, [
      { kind: 'playlist', id: 'PL_ONE-123' },
      { kind: 'video', id: 'AbCd1234567' },
      { kind: 'playlist', id: 'PL_TWO_456' },
      { kind: 'playlist', id: 'PL_MIXED_789' },
      { kind: 'video', id: 'ShortVid_12' },
    ]);
    assert.equal(resPlaylistDefault.ignoredCount, 2);

    const resVideoDefault = extractSourcesFromText(
      'https://www.youtube.com/watch?v=MixedVid123&list=PL_MIXED_789',
      { defaultMixedScope: 'video' },
    );
    assert.deepEqual(resVideoDefault.sources, [{ kind: 'video', id: 'MixedVid123' }]);
    assert.equal(resVideoDefault.ignoredCount, 0);

    assert.deepEqual(extractSourcesFromText(''), { sources: [], ignoredCount: 0 });
    assert.deepEqual(extractSourcesFromText(null), { sources: [], ignoredCount: 0 });
    assert.deepEqual(extractSourcesFromText('just some random text'), { sources: [], ignoredCount: 0 });

    const commaSeparated = extractSourcesFromText(
      'https://www.youtube.com/playlist?list=PL1,https://www.youtube.com/playlist?list=PL2',
    );
    assert.deepEqual(commaSeparated.sources, [
      { kind: 'playlist', id: 'PL1' },
      { kind: 'playlist', id: 'PL2' },
    ]);
  });

  test('supports channel /playlists URLs, canonicalization, extraction, and rejects invalid channel paths', async () => {
    const { inspectSourceUrl, parseSource, canonical, extractSourcesFromText } = await loadSource();

    const validCases = [
      ['https://www.youtube.com/@Truyenhinhhomnay/playlists', { kind: 'channel_playlists', id: '@Truyenhinhhomnay' }, 'https://www.youtube.com/@Truyenhinhhomnay/playlists'],
      ['https://m.youtube.com/@handle.name-1/playlists?view=1', { kind: 'channel_playlists', id: '@handle.name-1' }, 'https://www.youtube.com/@handle.name-1/playlists'],
      ['https://www.youtube.com/channel/UC123_abc-XYZ/playlists', { kind: 'channel_playlists', id: 'channel/UC123_abc-XYZ' }, 'https://www.youtube.com/channel/UC123_abc-XYZ/playlists'],
      ['https://www.youtube.com/c/MyChannel/playlists', { kind: 'channel_playlists', id: 'c/MyChannel' }, 'https://www.youtube.com/c/MyChannel/playlists'],
      ['https://www.youtube.com/user/LegacyUser/playlists', { kind: 'channel_playlists', id: 'user/LegacyUser' }, 'https://www.youtube.com/user/LegacyUser/playlists'],
    ];

    for (const [url, expected, expectedCanonical] of validCases) {
      assert.deepEqual(inspectSourceUrl(url), { kind: 'channel_playlists', channelId: expected.id }, `inspect: ${url}`);
      assert.deepEqual(parseSource(url), expected, `parse: ${url}`);
      assert.equal(canonical(expected), expectedCanonical, `canonical: ${url}`);
    }

    const badCases = [
      'https://www.youtube.com/@handle/videos',
      'https://www.youtube.com/@../playlists',
      'https://www.youtube.com/@bad$char/playlists',
      'https://www.youtube.com/channel/../playlists',
      'https://youtu.be/@Truyenhinhhomnay/playlists',
      'https://user:pass@www.youtube.com/@Truyenhinhhomnay/playlists',
      'https://youtube.com.evil/@Truyenhinhhomnay/playlists',
    ];
    for (const bad of badCases) {
      assert.throws(() => parseSource(bad), `expected throw for: ${bad}`);
    }

    const extracted = extractSourcesFromText(
      'https://www.youtube.com/@Truyenhinhhomnay/playlists\nhttps://www.youtube.com/@Truyenhinhhomnay/playlists?sort=dd\nhttps://www.youtube.com/playlist?list=PL_ONE',
    );
    assert.deepEqual(extracted.sources, [
      { kind: 'channel_playlists', id: '@Truyenhinhhomnay' },
      { kind: 'playlist', id: 'PL_ONE' },
    ]);
  });
});
