const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  TVENC_MAGIC,
  TVENC_VERSION,
  TVENC_FLAG_HAS_METADATA,
  HEADER_WITH_META_LEN_SIZE,
  GCM_TAG_LEN,
  TvencFormatError,
  TvencAuthenticationError,
  deriveTvencFileKey,
  deriveNonce,
  readHeader,
  encryptFile,
  decryptToFile,
} = require('../tvencFormat');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tvenc-format-test-'));
}

describe('tvencFormat', () => {
  it('roundtrips empty file (0 bytes)', async () => {
    const dir = makeTempDir();
    try {
      const src = path.join(dir, 'empty.mp4');
      const enc = path.join(dir, 'empty.mp4.tvenc');
      const dec = path.join(dir, 'empty.dec.mp4');
      fs.writeFileSync(src, Buffer.alloc(0));

      const master = crypto.randomBytes(32);
      await encryptFile({
        sourcePath: src,
        destPath: enc,
        originChatId: -1001987654321,
        masterSecret: master,
        meta: { originalName: 'empty.mp4', mimeType: 'video/mp4' },
      });

      const header = await readHeader(enc);
      assert.equal(header.originChatId, -1001987654321);
      assert.equal(header.originalPlaintextSize, 0);
      assert.equal(header.totalChunks, 0);

      const { aesKeyBytes, verificationTag } = await deriveTvencFileKey(master, header.fileSalt);
      assert.ok(verificationTag.equals(header.keyVerificationTag));

      const { meta } = await decryptToFile({
        encryptedSourcePath: enc,
        plainDestPath: dec,
        fileAesKey: aesKeyBytes,
      });
      assert.deepEqual(meta, { originalName: 'empty.mp4', mimeType: 'video/mp4' });
      assert.equal(fs.readFileSync(dec).length, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('roundtrips multi-chunk file and matches exact binary header layout', async () => {
    const dir = makeTempDir();
    try {
      const src = path.join(dir, 'sample.bin');
      const enc = path.join(dir, 'sample.bin.tvenc');
      const dec = path.join(dir, 'sample.dec.bin');
      const payload = crypto.randomBytes(3500);
      fs.writeFileSync(src, payload);

      const master = crypto.randomBytes(32);
      const chatId = -1002345678901;
      await encryptFile({
        sourcePath: src,
        destPath: enc,
        originChatId: chatId,
        masterSecret: master,
        meta: { originalName: 'sample.bin', mimeType: 'application/octet-stream' },
        chunkPlaintextSize: 1024,
      });

      const rawHeader = fs.readFileSync(enc).subarray(0, HEADER_WITH_META_LEN_SIZE);
      assert.ok(rawHeader.subarray(0, 6).equals(TVENC_MAGIC));
      assert.equal(rawHeader[6], TVENC_VERSION);
      assert.equal(rawHeader[7], TVENC_FLAG_HAS_METADATA);
      assert.equal(Number(rawHeader.readBigInt64LE(8)), chatId);
      assert.equal(Number(rawHeader.readBigUInt64LE(16)), 3500);
      assert.equal(rawHeader.readUInt32LE(24), 1024);

      const header = await readHeader(enc);
      assert.equal(header.totalChunks, 4);
      const { aesKeyBytes } = await deriveTvencFileKey(master, header.fileSalt);
      const expectedLen = header.dataStartOffset + 3500 + 4 * GCM_TAG_LEN;
      assert.equal(fs.statSync(enc).size, expectedLen);

      const { meta } = await decryptToFile({
        encryptedSourcePath: enc,
        plainDestPath: dec,
        fileAesKey: aesKeyBytes,
      });
      assert.equal(meta.originalName, 'sample.bin');
      assert.ok(fs.readFileSync(dec).equals(payload));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects tampering in header, metadata, ciphertext, and truncation', async () => {
    const dir = makeTempDir();
    try {
      const src = path.join(dir, 'secret.txt');
      const enc = path.join(dir, 'secret.txt.tvenc');
      const dec = path.join(dir, 'secret.dec.txt');
      fs.writeFileSync(src, 'top secret content for testing tamper detection');

      const master = crypto.randomBytes(32);
      await encryptFile({
        sourcePath: src,
        destPath: enc,
        originChatId: -10012345,
        masterSecret: master,
        meta: { originalName: 'secret.txt', mimeType: 'text/plain' },
        chunkPlaintextSize: 16,
      });

      const header = await readHeader(enc);
      const { aesKeyBytes } = await deriveTvencFileKey(master, header.fileSalt);
      const orig = fs.readFileSync(enc);

      // 1. Flip byte in header (originChatId)
      const badHeader = Buffer.from(orig);
      badHeader[10] ^= 0xff;
      const badHeaderPath = path.join(dir, 'bad_header.tvenc');
      fs.writeFileSync(badHeaderPath, badHeader);
      await assert.rejects(
        () => decryptToFile({ encryptedSourcePath: badHeaderPath, plainDestPath: dec, fileAesKey: aesKeyBytes }),
        TvencAuthenticationError,
      );

      // 2. Flip byte in metadata ciphertext
      const badMeta = Buffer.from(orig);
      badMeta[HEADER_WITH_META_LEN_SIZE + 2] ^= 0x01;
      const badMetaPath = path.join(dir, 'bad_meta.tvenc');
      fs.writeFileSync(badMetaPath, badMeta);
      await assert.rejects(
        () => decryptToFile({ encryptedSourcePath: badMetaPath, plainDestPath: dec, fileAesKey: aesKeyBytes }),
        TvencAuthenticationError,
      );

      // 3. Flip byte in data chunk ciphertext
      const badData = Buffer.from(orig);
      badData[header.dataStartOffset + 1] ^= 0x01;
      const badDataPath = path.join(dir, 'bad_data.tvenc');
      fs.writeFileSync(badDataPath, badData);
      await assert.rejects(
        () => decryptToFile({ encryptedSourcePath: badDataPath, plainDestPath: dec, fileAesKey: aesKeyBytes }),
        TvencAuthenticationError,
      );

      // 4. Truncate by 1 byte
      const truncatedPath = path.join(dir, 'truncated.tvenc');
      fs.writeFileSync(truncatedPath, orig.subarray(0, orig.length - 1));
      await assert.rejects(
        () => decryptToFile({ encryptedSourcePath: truncatedPath, plainDestPath: dec, fileAesKey: aesKeyBytes }),
        TvencAuthenticationError,
      );

      // 5. Invalid magic bytes
      const badMagicPath = path.join(dir, 'bad_magic.tvenc');
      fs.writeFileSync(badMagicPath, Buffer.alloc(100, 0x41));
      await assert.rejects(() => readHeader(badMagicPath), TvencFormatError);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('deriveNonce matches XOR uint64LE semantics including -1 metadata counter', () => {
    const base = Buffer.from([1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
    const metaNonce = deriveNonce(base, -1);
    assert.deepEqual([...metaNonce], [1, 2, 3, 4, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    const c1 = deriveNonce(base, 1);
    assert.deepEqual([...c1], [1, 2, 3, 4, 1, 0, 0, 0, 0, 0, 0, 0]);
  });
});
