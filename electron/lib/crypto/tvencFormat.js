const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { promisify } = require('node:util');

const hkdfAsync = promisify(crypto.hkdf);

const TVENC_MAGIC = Buffer.from('TVENC1', 'ascii'); // 6 bytes
const TVENC_VERSION = 0x01;
const TVENC_FLAG_HAS_METADATA = 0x01;
const HEADER_SIZE = 64;
const HEADER_WITH_META_LEN_SIZE = 68;
const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_META_CIPHER_LEN = 65536;
const KEY_LEN = 32;
const SALT_LEN = 16;
const NONCE_LEN = 12;
const TAG_HINT_LEN = 8;
const GCM_TAG_LEN = 16;
const METADATA_NONCE_COUNTER = 0xffffffffffffffffn;
const FILE_KEY_INFO = Buffer.from('TVENC1-FILE-KEY', 'utf8');

class TvencFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TvencFormatError';
  }
}

class TvencAuthenticationError extends Error {
  constructor(message = 'TVENC1 authentication failed') {
    super(message);
    this.name = 'TvencAuthenticationError';
  }
}

function validateAesKey(fileAesKey) {
  if (!Buffer.isBuffer(fileAesKey) && !(fileAesKey instanceof Uint8Array)) {
    throw new TypeError('fileAesKey must be a Buffer or Uint8Array');
  }
  if (fileAesKey.length !== KEY_LEN) {
    throw new RangeError(`Expected ${KEY_LEN}-byte AES key, got ${fileAesKey.length}`);
  }
}

function zeroize(buf) {
  if (buf && typeof buf.fill === 'function') {
    buf.fill(0);
  }
}

/**
 * Shared HKDF-SHA256 derivation for `TVENC1` file key and 8-byte verification tag.
 * @param {Buffer|Uint8Array} masterSecret
 * @param {Buffer|Uint8Array} fileSalt
 * @returns {Promise<{ aesKeyBytes: Buffer, verificationTag: Buffer }>}
 */
async function deriveTvencFileKey(masterSecret, fileSalt) {
  if (!masterSecret || masterSecret.length !== KEY_LEN) {
    throw new RangeError(`Expected ${KEY_LEN}-byte masterSecret`);
  }
  if (!fileSalt || fileSalt.length !== SALT_LEN) {
    throw new RangeError(`Expected ${SALT_LEN}-byte fileSalt`);
  }
  const okm = Buffer.from(await hkdfAsync('sha256', masterSecret, fileSalt, FILE_KEY_INFO, 64));
  try {
    const aesKeyBytes = Buffer.from(okm.subarray(0, 32));
    const verificationTag = Buffer.from(okm.subarray(32, 40));
    return { aesKeyBytes, verificationTag };
  } finally {
    zeroize(okm);
  }
}

/**
 * Derives a 12-byte GCM nonce by XORing bytes `4..11` with `uint64LE(counter)`.
 * Accepts `-1` as alias for `0xFFFFFFFFFFFFFFFFn` (metadata block counter).
 * @param {Buffer|Uint8Array} baseNonce
 * @param {number|bigint} counter
 * @returns {Buffer}
 */
function deriveNonce(baseNonce, counter) {
  if (!baseNonce || baseNonce.length !== NONCE_LEN) {
    throw new RangeError(`Expected ${NONCE_LEN}-byte baseNonce`);
  }
  const out = Buffer.from(baseNonce);
  const c = counter === -1 || counter === -1n ? METADATA_NONCE_COUNTER : BigInt(counter);
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64LE(BigInt.asUintN(64, c), 0);
  for (let i = 0; i < 8; i += 1) {
    out[4 + i] ^= counterBytes[i];
  }
  return out;
}

/**
 * Builds the 9-byte chunk AAD: `[uint64LE(chunkIndex), isFinal ? 1 : 0]`.
 * @param {number|bigint} chunkIndex
 * @param {boolean} isFinal
 * @returns {Buffer}
 */
function buildChunkAad(chunkIndex, isFinal) {
  const aad = Buffer.alloc(9);
  aad.writeBigUInt64LE(BigInt(chunkIndex), 0);
  aad[8] = isFinal ? 1 : 0;
  return aad;
}

async function readExact(fh, length, position = null) {
  const buf = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const readPos = position === null ? null : position + offset;
    const { bytesRead } = await fh.read(buf, offset, length - offset, readPos);
    if (bytesRead === 0) {
      return buf.subarray(0, offset);
    }
    offset += bytesRead;
  }
  return buf;
}

function encodeHeaderWithMetaLen({
  originChatId,
  originalPlaintextSize,
  chunkPlaintextSize,
  fileSalt,
  baseNonce,
  keyVerificationTag,
  metaCipherLen,
}) {
  const header = Buffer.alloc(HEADER_WITH_META_LEN_SIZE);
  TVENC_MAGIC.copy(header, 0);
  header[6] = TVENC_VERSION;
  header[7] = TVENC_FLAG_HAS_METADATA;
  header.writeBigInt64LE(BigInt(originChatId), 8);
  header.writeBigUInt64LE(BigInt(originalPlaintextSize), 16);
  header.writeUInt32LE(chunkPlaintextSize, 24);
  Buffer.from(fileSalt).copy(header, 28, 0, SALT_LEN);
  Buffer.from(baseNonce).copy(header, 44, 0, NONCE_LEN);
  Buffer.from(keyVerificationTag).copy(header, 56, 0, TAG_HINT_LEN);
  header.writeUInt32LE(metaCipherLen, 64);
  return header;
}

/**
 * Reads and validates the 64-byte `TVENC1` header plus 4-byte `metaCipherLen`.
 * Accepts either a `fs.promises.FileHandle` or a file path string.
 */
async function readHeader(fileHandleOrPath) {
  const ownsHandle = typeof fileHandleOrPath === 'string';
  const fh = ownsHandle ? await fsp.open(fileHandleOrPath, 'r') : fileHandleOrPath;
  try {
    const raw = await readExact(fh, HEADER_WITH_META_LEN_SIZE, 0);
    if (raw.length < HEADER_WITH_META_LEN_SIZE) {
      throw new TvencFormatError('Truncated TVENC1 header');
    }
    if (!raw.subarray(0, 6).equals(TVENC_MAGIC)) {
      throw new TvencFormatError('Invalid TVENC1 magic bytes');
    }
    const version = raw[6];
    if (version !== TVENC_VERSION) {
      throw new TvencFormatError(`Unsupported TVENC1 version: ${version}`);
    }
    const flags = raw[7];
    if ((flags & TVENC_FLAG_HAS_METADATA) === 0) {
      throw new TvencFormatError('Missing required TVENC1 metadata block flag');
    }

    const originChatIdBigInt = raw.readBigInt64LE(8);
    const originChatId = Number(originChatIdBigInt);
    const originalPlaintextSizeBigInt = raw.readBigUInt64LE(16);
    const originalPlaintextSize = Number(originalPlaintextSizeBigInt);
    if (!Number.isSafeInteger(originalPlaintextSize) || originalPlaintextSize < 0) {
      throw new TvencFormatError('Invalid TVENC1 original plaintext size');
    }
    const chunkPlaintextSize = raw.readUInt32LE(24);
    if (chunkPlaintextSize <= 0) {
      throw new TvencFormatError('Invalid TVENC1 chunk plaintext size');
    }
    const fileSalt = Buffer.from(raw.subarray(28, 44));
    const baseNonce = Buffer.from(raw.subarray(44, 56));
    const keyVerificationTag = Buffer.from(raw.subarray(56, 64));
    const metaCipherLen = raw.readUInt32LE(64);
    if (metaCipherLen === 0 || metaCipherLen > MAX_META_CIPHER_LEN) {
      throw new TvencFormatError(`Invalid TVENC1 metadata length: ${metaCipherLen}`);
    }

    const dataStartOffset = HEADER_WITH_META_LEN_SIZE + metaCipherLen + GCM_TAG_LEN;
    const totalChunks = originalPlaintextSize === 0
      ? 0
      : Math.floor((originalPlaintextSize - 1) / chunkPlaintextSize) + 1;

    return {
      originChatId,
      originChatIdBigInt,
      originalPlaintextSize,
      chunkPlaintextSize,
      fileSalt,
      baseNonce,
      keyVerificationTag,
      metaCipherLen,
      dataStartOffset,
      totalChunks,
    };
  } finally {
    if (ownsHandle) {
      await fh.close();
    }
  }
}

/**
 * Authenticates header bytes `0..67` and decrypts the metadata JSON block.
 */
async function decryptMetadata(fh, header, fileAesKey) {
  validateAesKey(fileAesKey);
  if (header.metaCipherLen === 0 || header.metaCipherLen > MAX_META_CIPHER_LEN) {
    throw new TvencFormatError(`Invalid TVENC1 metadata length: ${header.metaCipherLen}`);
  }
  const aad = await readExact(fh, HEADER_WITH_META_LEN_SIZE, 0);
  if (aad.length < HEADER_WITH_META_LEN_SIZE) {
    throw new TvencFormatError('Truncated TVENC1 header');
  }
  const cipherAndTagLen = header.metaCipherLen + GCM_TAG_LEN;
  const rawMeta = await readExact(fh, cipherAndTagLen, HEADER_WITH_META_LEN_SIZE);
  if (rawMeta.length < cipherAndTagLen) {
    throw new TvencAuthenticationError('Truncated TVENC1 metadata block');
  }

  const cipherText = rawMeta.subarray(0, header.metaCipherLen);
  const authTag = rawMeta.subarray(header.metaCipherLen, cipherAndTagLen);
  const nonce = deriveNonce(header.baseNonce, METADATA_NONCE_COUNTER);

  let plainBuf;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', fileAesKey, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    plainBuf = Buffer.concat([decipher.update(cipherText), decipher.final()]);
  } catch {
    throw new TvencAuthenticationError('TVENC1 header/metadata authentication failed');
  }

  let decoded;
  try {
    decoded = JSON.parse(plainBuf.toString('utf8'));
  } catch (e) {
    throw new TvencFormatError(`Invalid TVENC1 metadata JSON: ${e.message}`);
  } finally {
    zeroize(plainBuf);
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new TvencFormatError('TVENC1 metadata must be a JSON object');
  }
  if (typeof decoded.name !== 'string' || typeof decoded.mime !== 'string') {
    throw new TvencFormatError('TVENC1 metadata must contain string "name" and "mime" fields');
  }
  return { originalName: decoded.name, mimeType: decoded.mime };
}

/**
 * Encrypts `sourcePath` into a self-describing `TVENC1` file at `destPath`.
 */
async function encryptFile({
  sourcePath,
  destPath,
  originChatId,
  masterSecret,
  meta,
  chunkPlaintextSize = DEFAULT_CHUNK_SIZE,
  onProgress,
  signal,
}) {
  if (!Number.isInteger(chunkPlaintextSize) || chunkPlaintextSize <= 0 || chunkPlaintextSize > 0xffffffff) {
    throw new RangeError('chunkPlaintextSize must be between 1 and 0xFFFFFFFF');
  }
  if (signal?.aborted) {
    throw new Error('TVENC1 encryption cancelled');
  }

  const metaPlainBytes = Buffer.from(
    JSON.stringify({
      name: String(meta?.originalName ?? ''),
      mime: String(meta?.mimeType ?? 'application/octet-stream'),
    }),
    'utf8',
  );
  if (metaPlainBytes.length > MAX_META_CIPHER_LEN) {
    throw new TvencFormatError(`TVENC1 metadata exceeds ${MAX_META_CIPHER_LEN} bytes`);
  }

  const stat = await fsp.stat(sourcePath);
  const totalBytes = stat.size;
  const fileSalt = crypto.randomBytes(SALT_LEN);
  const baseNonce = crypto.randomBytes(NONCE_LEN);
  const derived = await deriveTvencFileKey(masterSecret, fileSalt);

  let srcFh = null;
  let dstFh = null;
  let succeeded = false;
  try {
    const headerBytes = encodeHeaderWithMetaLen({
      originChatId,
      originalPlaintextSize: totalBytes,
      chunkPlaintextSize,
      fileSalt,
      baseNonce,
      keyVerificationTag: derived.verificationTag,
      metaCipherLen: metaPlainBytes.length,
    });

    const metaCipher = crypto.createCipheriv(
      'aes-256-gcm',
      derived.aesKeyBytes,
      deriveNonce(baseNonce, METADATA_NONCE_COUNTER),
    );
    metaCipher.setAAD(headerBytes);
    const metaCipherText = Buffer.concat([metaCipher.update(metaPlainBytes), metaCipher.final()]);
    const metaTag = metaCipher.getAuthTag();

    await fsp.mkdir(path.dirname(destPath), { recursive: true });
    srcFh = await fsp.open(sourcePath, 'r');
    dstFh = await fsp.open(destPath, 'w');

    await dstFh.write(headerBytes);
    await dstFh.write(metaCipherText);
    await dstFh.write(metaTag);

    let bytesProcessed = 0;
    let chunkIndex = 0;
    while (bytesProcessed < totalBytes) {
      if (signal?.aborted) {
        throw new Error('TVENC1 encryption cancelled');
      }
      const remaining = totalBytes - bytesProcessed;
      const toRead = Math.min(remaining, chunkPlaintextSize);
      const plainChunk = await readExact(srcFh, toRead, bytesProcessed);
      if (plainChunk.length === 0) {
        throw new TvencFormatError('Source file shrank during TVENC1 encryption');
      }
      const isFinal = bytesProcessed + plainChunk.length === totalBytes;
      const cipher = crypto.createCipheriv(
        'aes-256-gcm',
        derived.aesKeyBytes,
        deriveNonce(baseNonce, chunkIndex),
      );
      cipher.setAAD(buildChunkAad(chunkIndex, isFinal));
      const cipherText = Buffer.concat([cipher.update(plainChunk), cipher.final()]);
      const tag = cipher.getAuthTag();
      await dstFh.write(cipherText);
      await dstFh.write(tag);

      bytesProcessed += plainChunk.length;
      chunkIndex += 1;
      onProgress?.(bytesProcessed, totalBytes);
    }

    if (totalBytes === 0) {
      onProgress?.(0, 0);
    }

    await dstFh.sync();
    succeeded = true;
    return {
      originalSize: totalBytes,
      encryptedSize: HEADER_WITH_META_LEN_SIZE + metaPlainBytes.length + GCM_TAG_LEN + totalBytes + chunkIndex * GCM_TAG_LEN,
      verificationTag: Buffer.from(derived.verificationTag),
      chunks: chunkIndex,
    };
  } finally {
    zeroize(derived.aesKeyBytes);
    if (srcFh) await srcFh.close().catch(() => {});
    if (dstFh) await dstFh.close().catch(() => {});
    if (!succeeded) {
      await fsp.unlink(destPath).catch(() => {});
    }
  }
}

/**
 * Reads, authenticates, and decrypts a single chunk by index.
 */
async function decryptChunk(fh, header, fileAesKey, chunkIndex, fileLength = null) {
  validateAesKey(fileAesKey);
  const totalChunks = header.totalChunks;
  if (header.originalPlaintextSize === 0 || totalChunks === 0) {
    throw new RangeError('No chunks available');
  }
  if (chunkIndex < 0 || chunkIndex >= totalChunks) {
    throw new RangeError(`chunkIndex ${chunkIndex} out of range [0, ${totalChunks - 1}]`);
  }

  const isFinal = chunkIndex === totalChunks - 1;
  const expectedPlainLen = isFinal
    ? header.originalPlaintextSize - chunkIndex * header.chunkPlaintextSize
    : header.chunkPlaintextSize;
  const physicalOffset = header.dataStartOffset + chunkIndex * (header.chunkPlaintextSize + GCM_TAG_LEN);
  const cipherAndTagLen = expectedPlainLen + GCM_TAG_LEN;
  const actualLength = fileLength !== null ? fileLength : (await fh.stat()).size;

  if (physicalOffset < 0 || cipherAndTagLen < 0 || physicalOffset > actualLength - cipherAndTagLen) {
    throw new TvencAuthenticationError(`Truncated TVENC1 chunk ${chunkIndex}`);
  }

  const raw = await readExact(fh, cipherAndTagLen, physicalOffset);
  if (raw.length < cipherAndTagLen) {
    throw new TvencAuthenticationError(`Truncated TVENC1 chunk ${chunkIndex}`);
  }

  const cipherText = raw.subarray(0, expectedPlainLen);
  const authTag = raw.subarray(expectedPlainLen, cipherAndTagLen);
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      fileAesKey,
      deriveNonce(header.baseNonce, chunkIndex),
    );
    decipher.setAAD(buildChunkAad(chunkIndex, isFinal));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(cipherText), decipher.final()]);
  } catch {
    throw new TvencAuthenticationError(`TVENC1 chunk ${chunkIndex} authentication failed`);
  }
}

/**
 * Authenticates and streams the decrypted plaintext of `encryptedSourcePath` to `plainDestPath`.
 */
async function decryptToFile({
  encryptedSourcePath,
  plainDestPath,
  fileAesKey,
  onProgress,
  signal,
}) {
  validateAesKey(fileAesKey);
  if (signal?.aborted) {
    throw new Error('TVENC1 decryption cancelled');
  }

  const srcFh = await fsp.open(encryptedSourcePath, 'r');
  let dstFh = null;
  let wroteDest = false;
  let succeeded = false;
  try {
    const header = await readHeader(srcFh);
    const meta = await decryptMetadata(srcFh, header, fileAesKey);

    const expectedEncryptedLength = header.dataStartOffset
      + header.originalPlaintextSize
      + header.totalChunks * GCM_TAG_LEN;
    const { size: actualEncryptedLength } = await srcFh.stat();
    if (actualEncryptedLength !== expectedEncryptedLength) {
      throw new TvencAuthenticationError('TVENC1 file length does not match header');
    }

    await fsp.mkdir(path.dirname(plainDestPath), { recursive: true });
    dstFh = await fsp.open(plainDestPath, 'w');
    wroteDest = true;

    let bytesWritten = 0;
    for (let i = 0; i < header.totalChunks; i += 1) {
      if (signal?.aborted) {
        throw new Error('TVENC1 decryption cancelled');
      }
      const chunk = await decryptChunk(srcFh, header, fileAesKey, i, actualEncryptedLength);
      try {
        await dstFh.write(chunk);
        bytesWritten += chunk.length;
      } finally {
        zeroize(chunk);
      }
      onProgress?.(bytesWritten, header.originalPlaintextSize);
    }

    if (header.originalPlaintextSize === 0) {
      onProgress?.(0, 0);
    }

    await dstFh.sync();
    succeeded = true;
    return { header, meta };
  } finally {
    await srcFh.close().catch(() => {});
    if (dstFh) await dstFh.close().catch(() => {});
    if (wroteDest && !succeeded) {
      await fsp.unlink(plainDestPath).catch(() => {});
    }
  }
}

module.exports = {
  TVENC_MAGIC,
  TVENC_VERSION,
  TVENC_FLAG_HAS_METADATA,
  HEADER_SIZE,
  HEADER_WITH_META_LEN_SIZE,
  DEFAULT_CHUNK_SIZE,
  MAX_META_CIPHER_LEN,
  KEY_LEN,
  SALT_LEN,
  NONCE_LEN,
  TAG_HINT_LEN,
  GCM_TAG_LEN,
  METADATA_NONCE_COUNTER,
  FILE_KEY_INFO,
  TvencFormatError,
  TvencAuthenticationError,
  deriveTvencFileKey,
  deriveNonce,
  buildChunkAad,
  readHeader,
  decryptMetadata,
  encryptFile,
  decryptChunk,
  decryptToFile,
  zeroize,
};
