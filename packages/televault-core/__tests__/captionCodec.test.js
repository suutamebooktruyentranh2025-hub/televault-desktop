const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  createVaultEntry,
  dirMarker,
  entryName,
  entryDisplayName,
  entryParent,
  isEncryptedEntry,
  normalizeEncryptionMeta,
  copyEntry,
  encodeCaption,
  decodeCaption,
} = require('../src');

describe('captionCodec', () => {
  const file = createVaultEntry({
    messageId: 100,
    path: '/Truyện/One Piece/tập-01.pdf',
    size: 245891072,
    sha256: 'a3f8b1',
    mtime: new Date(Date.UTC(2026, 6, 3, 10, 15)),
    tags: ['manga', 'đã đọc'],
  });

  it('encode/decode file roundtrip', () => {
    const caption = encodeCaption(file);
    const back = decodeCaption(100, caption);
    assert.ok(back);
    assert.equal(back.path, file.path);
    assert.equal(back.size, file.size);
    assert.equal(back.sha256, file.sha256);
    assert.equal(back.mtime.toISOString(), file.mtime.toISOString());
    assert.deepEqual(back.tags, []);
    assert.equal(back.path.endsWith('/'), false);
    assert.equal(back.messageId, 100);
  });

  it('encode/decode dir marker with tags roundtrip', () => {
    const dir = dirMarker({ messageId: 5, path: '/Trống/', tags: ['work'] });
    const back = decodeCaption(5, encodeCaption(dir));
    assert.ok(back);
    assert.equal(back.path.endsWith('/'), true);
    assert.equal(back.path, '/Trống/');
    assert.deepEqual(back.tags, ['work']);
  });

  it('entry name and parent', () => {
    assert.equal(entryName(file), 'tập-01.pdf');
    assert.equal(entryParent(file), '/Truyện/One Piece/');
    assert.equal(entryName(dirMarker({ messageId: 1, path: '/a/b/' })), 'b');
    assert.equal(entryParent(dirMarker({ messageId: 1, path: '/a/b/' })), '/a/');
  });

  it('decode garbage returns null', () => {
    assert.equal(decodeCaption(1, 'hello world'), null);
    assert.equal(decodeCaption(1, '{"v":99,"path":"/x"}'), null);
    assert.equal(decodeCaption(1, '{"v":1}'), null);
    assert.equal(decodeCaption(1, '{"v":1,"path":"no-slash"}'), null);
    assert.equal(decodeCaption(1, ''), null);
    assert.equal(decodeCaption(1, '{"v":1'), null);
    assert.equal(decodeCaption(1, '{"v":1,"path":"/a.txt","mtime":123}'), null);
  });

  it('decode wrong-typed optional fields falls back to defaults', () => {
    const e = decodeCaption(
      1,
      '{"v":1,"path":"/a.txt","size":"10","sha256":true,"mtime":"2026-01-01T00:00:00Z"}',
    );
    assert.ok(e);
    assert.equal(e.size, 0);
    assert.equal(e.sha256, '');
  });

  it('encode/decode TVENC1 metadata roundtrip for v1 and v2 captions', () => {
    const v1 = createVaultEntry({
      messageId: 201,
      path: '/Private/movie.mp4.tvenc',
      size: 1024,
      sha256: 'deadbeef',
      mtime: new Date(Date.UTC(2026, 11, 30, 5, 0)),
      enc: { v: 1, origExt: 'mp4' },
    });
    const backV1 = decodeCaption(201, encodeCaption(v1));
    assert.ok(backV1);
    assert.deepEqual(backV1.enc, { v: 1, origExt: 'mp4' });
    assert.equal(isEncryptedEntry(backV1), true);
    assert.equal(entryDisplayName(backV1), 'movie.mp4');

    const v2 = createVaultEntry({
      messageId: 202,
      path: '/Private/big.tvenc',
      size: 5000,
      sha256: 'cafebabe',
      mtime: new Date(Date.UTC(2026, 11, 30, 5, 0)),
      parts: [{ messageId: 202, offset: 0, size: 5000 }],
      enc: { v: 1, origExt: 'mkv' },
    });
    const backV2 = decodeCaption(202, encodeCaption(v2));
    assert.ok(backV2);
    assert.deepEqual(backV2.enc, { v: 1, origExt: 'mkv' });
    assert.equal(entryDisplayName(backV2), 'big.mkv');

    const copied = copyEntry(backV2, { path: '/Moved/big.tvenc' });
    assert.deepEqual(copied.enc, { v: 1, origExt: 'mkv' });
  });

  it('normalizes invalid enc gracefully', () => {
    assert.equal(normalizeEncryptionMeta(null), null);
    assert.equal(normalizeEncryptionMeta({ v: 0, origExt: 'mp4' }), null);
    assert.equal(normalizeEncryptionMeta({ v: 1, origExt: 123 }), null);
    assert.deepEqual(normalizeEncryptionMeta({ origExt: 'pdf' }), { v: 1, origExt: 'pdf' });
    assert.equal(isEncryptedEntry({ path: '/plain.mp4', enc: null }), false);
    assert.equal(isEncryptedEntry({ path: '/secret.tvenc', enc: null }), true);
    assert.equal(entryDisplayName({ path: '/a/clip.mp4.tvenc', enc: { v: 1, origExt: 'mp4' } }), 'clip.mp4');
    assert.equal(entryDisplayName({ path: '/a/random123.tvenc', enc: { v: 1, origExt: '.mov' } }), 'random123.mov');
  });
});
