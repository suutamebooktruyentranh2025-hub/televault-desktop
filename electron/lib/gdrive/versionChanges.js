const { withReadDeadline } = require('../readDeadline');
const { archiveEntry, pinned, relocate } = require('../vault/versionArchive');
const { resolveTargetVaultPath } = require('./vaultPathResolver');

// A manifest inferred from name and size alone is never proof of ownership.
function bindDriveEntry(vault, id, path, sha256) {
  const entry = vault.db?.getEntriesByPath?.(path)?.[0];
  if (entry && sha256 && entry.sha256 === sha256) {
    vault.db.setSetting?.('driveVersion:' + entry.messageId, JSON.stringify([vault.chatId, id, sha256]));
  }
}

function ownsDriveEntry(vault, id, entry) {
  return Boolean(entry?.sha256 && vault.db?.getSetting?.('driveVersion:' + entry.messageId)
    === JSON.stringify([vault.chatId, id, entry.sha256]));
}

async function applyCachedChanges(svc, subs, signal, onProgress) {
  if (!svc.db.gdriveCacheNodesGet || !svc.vault?.db?.getEntriesByPath) return;
  const { db, vault } = svc;
  const changes = [];
  const rows = svc.db.gdriveManifestAll?.() || [];
  for (const [index, row] of rows.entries()) {
    if (index % 100 === 0) {
      onProgress?.(index, rows.length);
      await new Promise(resolve => setImmediate(resolve));
      if (signal?.aborted || svc._disposed || svc.db !== db || svc.vault !== vault) return;
    }
    const node = svc.db.gdriveCacheNodesGet(row.driveFileId);
    if (!node || node.isFolder) continue;
    if (!node.trashed && (!row.md5 || row.md5 !== node.md5Checksum ||
        resolveTargetVaultPath(node, subs, svc.db).targetVaultPath === row.vaultPath)) continue;
    changes.push({ fileId: node.id, file: { ...node, parents: node.parentId ? [node.parentId] : [] } });
  }
  if (changes.length) {
    return applyDriveChanges(svc, changes, subs, signal, { cached: true, rows, onProgress });
  }
}

async function applyDriveChanges(svc, changes, subs, signal, { cached = false, rows, onProgress } = {}) {
  const { vault, db } = svc;
  if (!vault?.db?.getEntriesByPath || !db?.gdriveManifestAll || !changes.length) return;
  const generation = svc._lifecycleGeneration;
  const switched = () => svc._disposed || svc.vault !== vault || svc.db !== db || svc._lifecycleGeneration !== generation;
  const stale = () => signal?.aborted || switched();
  const owners = new Map();
  const manifests = rows || db.gdriveManifestAll();
  for (const [index, row] of manifests.entries()) {
    if (index && index % 500 === 0) {
      await new Promise(resolve => setImmediate(resolve));
      if (stale()) return;
    }
    owners.set(row.vaultPath, owners.has(row.vaultPath) ? null : row);
  }
  // A later restore in the same page supersedes an earlier trash event.
  const latest = new Map();
  for (const [index, change] of changes.entries()) {
    if (index && index % 500 === 0) {
      await new Promise(resolve => setImmediate(resolve));
      if (stale()) return;
    }
    latest.set(change.fileId, change);
  }
  const inScope = (id, path) => subs.some(s => s.isFolder ? path.startsWith(s.vaultPath) : s.driveId === id);
  function ownedSource(id) {
    const m = db.gdriveManifestGet(id);
    if (!m?.sha256 || owners.get(m.vaultPath)?.driveFileId !== id || !inScope(id, m.vaultPath)) return;
    const entry = vault.db.getEntriesByPath(m.vaultPath)[0];
    if (!ownsDriveEntry(vault, id, entry) || entry.sha256 !== m.sha256 || entry.size !== m.size || pinned(vault, entry)) return;
    return { entry, m };
  }

  let unverified = 0;
  let checked = 0;
  const report = (operation, fileName, startedAt = Date.now()) => {
    onProgress?.(checked, latest.size, 'applying', operation ? { operation, fileName, startedAt } : {});
  };
  const pending = [];
  async function flushTrash() {
    const batch = pending.splice(0);
    const waiting = new Set(batch);
    const startedAt = Date.now();
    const reportWaiting = () => report('drive', waiting.values().next().value.entry.path.split('/').pop(), startedAt);
    reportWaiting();
    const confirmed = await Promise.all(batch.map(async candidate => {
      try {
        const current = await withReadDeadline(
          requestSignal => svc.api?.getFile?.(candidate.id, { signal: requestSignal }), signal,
        );
        if (current?.id !== candidate.id) unverified++;
        return current?.id === candidate.id && current.trashed === true;
      } catch {
        // Missing access, a timeout or a failed lookup never authorizes deletion.
        unverified++;
        return false;
      } finally {
        const wasFirst = waiting.values().next().value === candidate;
        waiting.delete(candidate);
        if (wasFirst && waiting.size && !stale()) reportWaiting();
      }
    }));
    for (const [index, { id, entry }] of batch.entries()) {
      if (stale()) return;
      // Re-check the local binding after waiting for other Drive requests.
      const current = confirmed[index] && ownedSource(id)?.entry;
      if (current && current.messageId === entry.messageId && current.sha256 === entry.sha256 && current.path === entry.path) {
        report('archive', entry.path.split('/').pop());
        await archiveEntry(vault, current, 'gdrive', 'deleted', signal);
        if (switched()) return;
        db.gdriveManifestDelete(id);
        db.gdriveSyncQueueRemove(id);
      }
      checked++;
    }
  }

  let visited = 0;
  for (const [id, { file, removed }] of latest) {
    if (stale()) return;
    if (pending.length && (pending.length === 3 || !file?.trashed || visited % 100 === 0)) {
      await flushTrash();
      if (stale()) return;
    }
    if (visited % 100 === 0) {
      report();
      if (visited) await new Promise(resolve => setImmediate(resolve));
      if (stale()) return;
    }
    visited++;
    checked++;
    if (removed || !file || file.id !== id || file.mimeType?.startsWith('application/vnd.google-apps.')) continue;
    const source = ownedSource(id);
    if (!source) continue;
    const { m, entry } = source;
    if (file.trashed) {
      if (cached) {
        checked--;
        pending.push({ id, entry });
        continue;
      }
      checked--;
      report('archive', entry.path.split('/').pop());
      await archiveEntry(vault, entry, 'gdrive', 'deleted', signal);
      if (switched()) return;
      db.gdriveManifestDelete(id);
      db.gdriveSyncQueueRemove(id);
      checked++;
      continue;
    }
    if (!file.name || !file.parents?.length || !m.md5 || m.md5 !== file.md5Checksum) continue;
    const node = { ...file, parentId: file.parents[0], name: file.name.replace(/[/\\]/g, '_') };
    const { targetVaultPath, relativePath } = resolveTargetVaultPath(node, subs, db);
    if (!inScope(id, targetVaultPath) || targetVaultPath === m.vaultPath || owners.has(targetVaultPath)
        || vault.db.getEntriesByPath(targetVaultPath).length) continue;
    checked--;
    report('move', file.name);
    await relocate(vault, entry, targetVaultPath, signal);
    if (switched()) return;
    checked++;
    db.gdriveManifestUpsert({ ...m, drivePath: relativePath, vaultPath: targetVaultPath });
  }
  if (pending.length && !stale()) await flushTrash();
  return unverified;
}

module.exports = { applyDriveChanges, applyCachedChanges, bindDriveEntry, ownsDriveEntry };
