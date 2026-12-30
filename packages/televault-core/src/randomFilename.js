const crypto = require('node:crypto');
const path = require('node:path');

const RANDOM_NAME_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Generates a lowercase alphanumeric stem of `length` characters using
 * `crypto.randomBytes` by default.
 * @param {number} [length=12]
 * @param {(n: number) => Buffer} [randomBytesFn]
 * @returns {string}
 */
function generateRandomStem(length = 12, randomBytesFn = crypto.randomBytes) {
  const len = Math.max(1, Math.floor(length));
  const bytes = randomBytesFn(len);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += RANDOM_NAME_ALPHABET[bytes[i] % RANDOM_NAME_ALPHABET.length];
  }
  return out;
}

/**
 * Replaces `originalName` with a random alphanumeric stem while preserving
 * its POSIX extension (dotfiles like `.gitignore` get only the random stem).
 * @param {string} originalName
 * @param {{ stemLength?: number, randomBytesFn?: (n: number) => Buffer }} [options]
 * @returns {string}
 */
function generateRandomFileName(originalName, { stemLength = 12, randomBytesFn } = {}) {
  const ext = path.posix.extname(String(originalName || ''));
  const stem = generateRandomStem(stemLength, randomBytesFn);
  if (!ext) return stem;
  return `${stem}${ext}`;
}

/**
 * Replaces the basename of `destPath` with a random filename while preserving
 * the parent folder and file extension, avoiding collisions in `usedPaths`.
 * @param {string} destPath
 * @param {{ stemLength?: number, randomBytesFn?: (n: number) => Buffer, usedPaths?: Set<string> }} [options]
 * @returns {string}
 */
function generateRandomVaultPath(destPath, { stemLength = 12, randomBytesFn, usedPaths } = {}) {
  const normalized = String(destPath || '').replace(/\\/g, '/');
  const rawDir = path.posix.dirname(normalized);
  const normalizedDir =
    rawDir === '.' || rawDir === '/'
      ? '/'
      : `${rawDir.startsWith('/') ? rawDir : `/${rawDir}`}${rawDir.endsWith('/') ? '' : '/'}`;
  const baseName = path.posix.basename(normalized);

  let candidate;
  let attempts = 0;
  do {
    const randomName = generateRandomFileName(baseName, { stemLength, randomBytesFn });
    candidate = `${normalizedDir}${randomName}`;
    attempts += 1;
    if (attempts > 1000) {
      throw new Error('Could not generate unique random vault path');
    }
  } while (usedPaths && usedPaths.has(candidate));

  if (usedPaths) usedPaths.add(candidate);
  return candidate;
}

module.exports = {
  RANDOM_NAME_ALPHABET,
  generateRandomStem,
  generateRandomFileName,
  generateRandomVaultPath,
};
