const crypto = require('crypto');
const fs = require('fs');

const HASH_CHUNK_SIZE = 16 * 1024 * 1024;

function createHashAbortError() {
  const err = new Error('Hash aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Stream MD5 and/or SHA-256 of a file in a single disk read pass.
 * @param {string} filePath
 * @param {{ needMd5?: boolean, needSha256?: boolean, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ md5: string|null, sha256: string|null }>}
 */
function hashFileStream(filePath, { needMd5 = true, needSha256 = false, signal = null } = {}) {
  if (!needMd5 && !needSha256) {
    return Promise.resolve({ md5: null, sha256: null });
  }
  if (signal?.aborted) {
    return Promise.reject(createHashAbortError());
  }
  return new Promise((resolve, reject) => {
    const md5Hash = needMd5 ? crypto.createHash('md5') : null;
    const sha256Hash = needSha256 ? crypto.createHash('sha256') : null;
    const read_stream = fs.createReadStream(filePath, { highWaterMark: HASH_CHUNK_SIZE });

    const onAbort = () => {
      read_stream.destroy();
      reject(createHashAbortError());
    };

    read_stream.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    read_stream.on('data', (chunk) => {
      if (md5Hash) md5Hash.update(chunk);
      if (sha256Hash) sha256Hash.update(chunk);
    });
    read_stream.on('end', () => {
      signal?.removeEventListener('abort', onAbort);
      resolve({
        md5: md5Hash ? md5Hash.digest('hex').toLowerCase() : null,
        sha256: sha256Hash ? sha256Hash.digest('hex') : null,
      });
    });
  });
}

/**
 * Stream MD5 of a file without loading it fully into RAM.
 * @param {string} filePath
 * @returns {Promise<string>} lowercase hex digest
 */
async function md5FileStream(filePath) {
  const { md5 } = await hashFileStream(filePath, { needMd5: true, needSha256: false });
  return md5;
}

/**
 * Verify a Drive download before it is uploaded to Telegram.
 * Incomplete downloads are kept for Range resume; corrupt full-size files are deleted.
 * When `resultHolder` is provided, computes SHA-256 in the same disk read pass.
 * @param {{
 *   filePath: string,
 *   expectedSize?: number,
 *   expectedMd5?: string|null,
 *   inFlightMd5?: string|null,
 *   resultHolder?: { md5?: string|null, sha256?: string|null }|null,
 *   signal?: AbortSignal|null,
 * }} opts
 * @returns {Promise<number>} actual local file size
 */
async function verifyDownloadedFile({
  filePath,
  expectedSize = 0,
  expectedMd5 = null,
  inFlightMd5 = null,
  resultHolder = null,
  signal = null,
}) {
  if (!fs.existsSync(filePath)) {
    throw new Error('Download integrity check failed: temp file missing');
  }

  const actual_size = fs.statSync(filePath).size;
  const expected_size = Number(expectedSize) || 0;

  if (expected_size > 0 && actual_size !== expected_size) {
    if (actual_size > expected_size) {
      try { fs.unlinkSync(filePath); } catch { /* ignore cleanup errors */ }
    }
    throw new Error(
      `Download size mismatch: expected ${expected_size} bytes, got ${actual_size}`,
    );
  }

  const needSha256 = Boolean(resultHolder && typeof resultHolder === 'object' && !resultHolder.sha256);

  if (expectedMd5) {
    let actual_md5 = inFlightMd5;
    if (!actual_md5) {
      const digests = await hashFileStream(filePath, {
        needMd5: true,
        needSha256,
        signal,
      });
      actual_md5 = digests.md5;
      if (needSha256 && digests.sha256) {
        resultHolder.sha256 = digests.sha256;
      }
    }
    const expected_md5 = String(expectedMd5).toLowerCase();
    if (actual_md5 !== expected_md5) {
      try { fs.unlinkSync(filePath); } catch { /* ignore cleanup errors */ }
      throw new Error(
        `Download md5 mismatch: expected ${expected_md5}, got ${actual_md5}`,
      );
    }
    if (resultHolder && typeof resultHolder === 'object') {
      resultHolder.md5 = actual_md5;
    }
  } else if (needSha256) {
    const digests = await hashFileStream(filePath, {
      needMd5: false,
      needSha256: true,
      signal,
    });
    if (digests.sha256) {
      resultHolder.sha256 = digests.sha256;
    }
  }

  return actual_size;
}

module.exports = { verifyDownloadedFile, md5FileStream, hashFileStream };
