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

async function applyCachedChanges(svc, subs, signal) {
  if (!svc.db.gdriveCacheNodesGet || !svc.vault?.db?.getEntriesByPath) return;
  const changes = [];
  for (const row of svc.db.gdriveManifestAll?.() || []) {
    const node = svc.db.gdriveCacheNodesGet(row.driveFileId);
    if (!node || node.isFolder) continue;
    if (!node.trashed && (!row.md5 || row.md5 !== node.md5Checksum ||
        resolveTargetVaultPath(node, subs, svc.db).targetVaultPath === row.vaultPath)) continue;
    changes.push({ fileId: node.id, file: { ...node, parents: node.parentId ? [node.parentId] : [] } });
  }
  await applyDriveChanges(svc, changes, subs, signal, { cached: true });
}

async function applyDriveChanges(svc, changes, subs, signal, { cached = false } = {}) {
  const { vault, db } = svc;
  if (!vault?.db?.getEntriesByPath || !db?.gdriveManifestAll || !changes.length) return;
  const owners = new Map();
  for (const row of db.gdriveManifestAll()) {
    owners.set(row.vaultPath, owners.has(row.vaultPath) ? null : row);
  }
  // A later restore in the same page supersedes an earlier trash event.
  const latest = new Map(changes.map(change => [change.fileId, change]));
  const stale = () => signal?.aborted || svc._disposed || svc.vault !== vault || svc.db !== db;
  for (const [id, { file, removed }] of latest) {
    if (stale()) return;
    if (removed || !file || file.id !== id || file.mimeType?.startsWith('application/vnd.google-apps.')) continue;
    const m = db.gdriveManifestGet(id);
    if (!m?.sha256 || owners.get(m.vaultPath)?.driveFileId !== id) continue;
    const inScope = path => subs.some(s => s.isFolder ? path.startsWith(s.vaultPath) : s.driveId === id);
    if (!inScope(m.vaultPath)) continue;
    const entry = vault.db.getEntriesByPath(m.vaultPath)[0];
    if (!ownsDriveEntry(vault, id, entry) || entry.sha256 !== m.sha256 || entry.size !== m.size || pinned(vault, entry)) continue;
    if (file.trashed) {
      // Disabled subscriptions may have missed a later restore event.
      if (cached) {
        let current;
        try {
          current = await svc.api?.getFile?.(id);
        } catch {
          // Lost access or a failed lookup is not proof of deletion.
          continue;
        }
        if (stale()) return;
        if (current?.id !== id || current.trashed !== true) continue;
      }
      await archiveEntry(vault, entry, 'gdrive', 'deleted');
      if (stale()) return;
      db.gdriveManifestDelete(id);
      db.gdriveSyncQueueRemove(id);
      continue;
    }
    if (!file.name || !file.parents?.length || !m.md5 || m.md5 !== file.md5Checksum) continue;
    const node = { ...file, parentId: file.parents[0], name: file.name.replace(/[/\\]/g, '_') };
    const { targetVaultPath, relativePath } = resolveTargetVaultPath(node, subs, db);
    if (!inScope(targetVaultPath) || targetVaultPath === m.vaultPath || owners.has(targetVaultPath)
        || vault.db.getEntriesByPath(targetVaultPath).length) continue;
    await relocate(vault, entry, targetVaultPath);
    if (stale()) return;
    db.gdriveManifestUpsert({ ...m, drivePath: relativePath, vaultPath: targetVaultPath });
  }
}

module.exports = { applyDriveChanges, applyCachedChanges, bindDriveEntry, ownsDriveEntry };
