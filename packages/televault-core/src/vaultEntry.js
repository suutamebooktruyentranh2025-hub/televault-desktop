/**
 * @typedef {{ messageId: number, offset: number, size: number }} VaultPart
 * @typedef {{ v: number, origExt: string }} VaultEncryptionMeta
 * @typedef {Object} VaultEntry
 * @property {number} messageId
 * @property {string} path - File: '/a/b.pdf'. Dir marker: '/a/b/'.
 * @property {number} size
 * @property {string} sha256
 * @property {Date} mtime
 * @property {string[]} tags
 * @property {string|null} [localPath]
 * @property {VaultPart[]|null} [parts] - Multi-part file shards (caption v2)
 * @property {VaultEncryptionMeta|null} [enc] - TVENC1 encryption metadata
 */

/**
 * Normalizes caption encryption metadata (`enc`).
 * @param {unknown} raw
 * @returns {VaultEncryptionMeta|null}
 */
function normalizeEncryptionMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const vRaw = raw.v;
  let v;
  if (vRaw === undefined || vRaw === null) {
    v = 1;
  } else if (typeof vRaw === 'number' && Number.isInteger(vRaw) && vRaw > 0) {
    v = vRaw;
  } else {
    return null;
  }
  if (typeof raw.origExt !== 'string') return null;
  return { v, origExt: raw.origExt };
}

/** @returns {VaultEntry} */
function createVaultEntry({
  messageId,
  path,
  size,
  sha256,
  mtime,
  tags = [],
  localPath = null,
  parts = null,
  enc = null,
}) {
  return {
    messageId,
    path,
    size,
    sha256,
    mtime,
    tags,
    localPath,
    parts,
    enc: normalizeEncryptionMeta(enc),
  };
}

/** @returns {VaultEntry} */
function dirMarker({ messageId, path, tags = [] }) {
  if (!path.endsWith('/')) {
    throw new Error('dir marker path must end with /');
  }
  return createVaultEntry({
    messageId,
    path,
    size: 0,
    sha256: '',
    mtime: new Date(),
    tags,
  });
}

/** @param {VaultEntry} entry */
function isDir(entry) {
  return entry.path.endsWith('/');
}

/** @param {VaultEntry} entry */
function entryName(entry) {
  const p = isDir(entry) ? entry.path.slice(0, -1) : entry.path;
  return p.slice(p.lastIndexOf('/') + 1);
}

/** @param {VaultEntry} entry */
function isEncryptedEntry(entry) {
  if (!entry) return false;
  if (normalizeEncryptionMeta(entry.enc)) return true;
  const rawPath = String(entry.path || '');
  return rawPath.toLowerCase().endsWith('.tvenc');
}

/** @param {VaultEntry} entry */
function entryDisplayName(entry) {
  const raw = entryName(entry);
  const lower = raw.toLowerCase();
  const stripped = lower.endsWith('.tvenc')
    ? raw.slice(0, raw.length - '.tvenc'.length)
    : raw;
  if (!stripped) return raw;
  const dot = stripped.lastIndexOf('.');
  const hasExt = dot > 0 && dot < stripped.length - 1;
  const enc = normalizeEncryptionMeta(entry?.enc);
  const ext = enc?.origExt || '';
  if (!hasExt && ext) {
    const cleanExt = ext.startsWith('.') ? ext.slice(1) : ext;
    if (cleanExt) return `${stripped}.${cleanExt}`;
  }
  return stripped;
}

/** @param {VaultEntry} entry */
function entryParent(entry) {
  const p = isDir(entry) ? entry.path.slice(0, -1) : entry.path;
  const i = p.lastIndexOf('/');
  return i <= 0 ? '/' : `${p.slice(0, i + 1)}`;
}

/** @param {VaultEntry} entry */
function copyEntry(entry, { path, tags, localPath, messageId, parts, enc } = {}) {
  return createVaultEntry({
    messageId: messageId ?? entry.messageId,
    path: path ?? entry.path,
    size: entry.size,
    sha256: entry.sha256,
    mtime: entry.mtime,
    tags: tags ?? entry.tags,
    localPath: localPath ?? entry.localPath,
    parts: parts !== undefined ? parts : entry.parts ?? null,
    enc: enc !== undefined ? enc : entry.enc ?? null,
  });
}

module.exports = {
  normalizeEncryptionMeta,
  createVaultEntry,
  dirMarker,
  isDir,
  isEncryptedEntry,
  entryName,
  entryDisplayName,
  entryParent,
  copyEntry,
};
