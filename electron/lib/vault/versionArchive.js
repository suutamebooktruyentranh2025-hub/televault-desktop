const { randomUUID } = require('node:crypto');
const { encodeCaption, isInTrash } = require('@televault/core');

// Stored in the Telegram caption, so rebuilding the local index recovers history.
// The archive prefix, original path and multipart manifest share Telegram's
// 1024-character standard caption budget. Truncation would break reindexing.
const PREFIX = '/.televault-versions/v1/';
const format = /^(local|gdrive)\/(pending|changed|deleted|rollback)\/(\d{13})-[a-f0-9-]{36}(\/.*)$/u;
const locks = new WeakMap();

function valid(path) {
  return path?.startsWith('/') && !path.startsWith(PREFIX) && !isInTrash(path)
    && !path.slice(1).split('/').some(part => !part || part === '..' || part === '.');
}

function location(path, source, reason) {
  if (!valid(path)) throw new Error('archive_invalid_path');
  return PREFIX + source + '/' + reason + '/' + Date.now() + '-' + randomUUID() + path;
}

function parse(path) {
  if (!path?.startsWith(PREFIX)) return null;
  const match = format.exec(path.slice(PREFIX.length));
  if (!match || !valid(match[4])) return null;
  return { source: match[1], reason: match[2], archivedAt: Number(match[3]), original: match[4] };
}

function versions(vault, paths = null) {
  const items = [];
  const live = new Map();
  for (const entry of vault.db.getArchivedEntries()) {
    const info = parse(entry.path);
    if (!info || (paths && !paths.has(info.original))) continue;
    if (!live.has(info.original)) live.set(info.original, vault.db.getEntriesByPath(info.original)[0]);
    const current = live.get(info.original);
    items.push({ ...info, messageId: entry.messageId, path: entry.path, size: entry.size,
      sha256: entry.sha256, mtime: entry.mtime, currentId: current?.messageId ?? null,
      currentSha: current?.sha256 ?? null, currentSize: current?.size });
  }
  return items.sort((a, b) => b.archivedAt - a.archivedAt);
}

function pinned(vault, entry) {
  return Boolean(entry && vault.db?.getSetting?.('restored:' + entry.messageId) === entry.path);
}

async function exclusive(vault, paths, fn) {
  const keys = Array.isArray(paths) ? [...new Set(paths)].sort() : [paths];
  if (!locks.has(vault.db)) locks.set(vault.db, new Set());
  const busy = locks.get(vault.db);
  if (keys.some(key => busy.has(key))) throw new Error('archive_busy');
  for (const key of keys) busy.add(key);
  try {
    return await fn();
  } finally {
    for (const key of keys) busy.delete(key);
  }
}

async function move(vault, entry, path, signal) {
  signal?.throwIfAborted();
  const changed = await vault.renameFile(entry.messageId, path, { vaultPath: entry.path, sha256: entry.sha256, signal });
  if (!changed) throw new Error('archive_stale');
  return { ...entry, path };
}

async function relocate(vault, entry, path, signal) {
  if (!valid(path)) throw new Error('archive_invalid_path');
  await exclusive(vault, [entry.path, path], async () => {
    const aliases = key => JSON.parse(vault.db.getSetting('versionPaths:' + key, '[]'));
    const history = new Set([...aliases(path), ...aliases(entry.path), entry.path]);
    history.delete(path);
    await move(vault, entry, path, signal);
    vault.db.setSetting('versionPaths:' + path, JSON.stringify([...history]));
  });
}

function archiveEntry(vault, entry, source, reason, signal) {
  return exclusive(vault, entry.path, () => move(vault, entry, location(entry.path, source, reason), signal));
}

function stage(path, source) {
  return location(path, source, 'pending');
}

function verifyParts(entry) {
  if (!entry.parts) return;
  const ids = new Set();
  let offset = 0;
  for (const part of entry.parts) {
    if (!Number.isSafeInteger(part.messageId) || part.messageId <= 0 || ids.has(part.messageId)
        || part.offset !== offset || !Number.isSafeInteger(part.size) || part.size <= 0) {
      throw new Error('archive_upload_incomplete');
    }
    ids.add(part.messageId);
    offset += part.size;
  }
  if (entry.parts[0]?.messageId !== entry.messageId || offset !== entry.size) {
    throw new Error('archive_upload_incomplete');
  }
}

async function swap(vault, current, incoming, info, reason) {
  verifyParts(incoming);
  await vault.verifyVersion(incoming);
  const marker = 'versionSwap:' + info.original;
  vault.db.setSetting(marker, String(incoming.messageId));
  const displaced = current && await move(vault, current, location(info.original, info.source, reason));
  try {
    await move(vault, incoming, info.original);
    vault.db.setSetting(marker, '');
  } catch (error) {
    if (displaced && !vault.db.getEntriesByPath(info.original).length) {
      await move(vault, displaced, info.original);
      vault.db.setSetting(marker, '');
    }
    throw error;
  }
}

function publish(vault, old, staged, sha256) {
  return exclusive(vault, old.path, async () => {
    const info = parse(staged);
    const incoming = vault.db.getEntriesByPath(staged)[0];
    if (!incoming || incoming.sha256 !== sha256 || info?.original !== old.path || info.reason !== 'pending') {
      throw new Error('archive_upload_incomplete');
    }
    await swap(vault, old, incoming, info, 'changed');
  });
}

function checked(vault, row) {
  const entry = vault.db.getByMessageId(row.messageId);
  const info = parse(entry?.path);
  if (!info || entry.path !== row.path || entry.sha256 !== row.sha256) throw new Error('archive_stale');
  return { info, entry };
}

async function restore(vault, row) {
  const { info } = checked(vault, row);
  return exclusive(vault, info.original, async () => {
    const { entry } = checked(vault, row);
    const current = vault.db.getEntriesByPath(info.original)[0];
    if ((current?.messageId ?? null) !== row.currentId || (current?.sha256 ?? null) !== row.currentSha) {
      throw new Error('archive_stale');
    }
    vault.db.setSetting('restored:' + entry.messageId, info.original);
    await swap(vault, current, entry, info, 'rollback');
  });
}

async function remove(vault, row) {
  const info = parse(row.path);
  if (!info) throw new Error('archive_stale');
  return exclusive(vault, info.original, async () => {
    const { entry } = checked(vault, row);
    verifyParts(entry);
    await vault.verifyVersion(entry);
    // deleteEntries reads the current shard IDs. A reindex during verification
    // can change those IDs even when the path and file hash still match.
    const current = checked(vault, row).entry;
    verifyParts(current);
    if (encodeCaption(current) !== encodeCaption(entry)) throw new Error('archive_stale');
    const result = await vault.deleteEntries([entry.messageId]);
    if (!result.ok) throw new Error('archive_delete_failed');
  });
}

module.exports = { PREFIX, parse, stage, relocate, archiveEntry, versions, restore, remove, publish, pinned };
