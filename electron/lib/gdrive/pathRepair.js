const { isInTrash } = require('@televault/core');

const damaged = (value) => /\uFFFD|[\uD800-\uDFFF]/u.test(value);

// A UTF-8 character split across two decoded buffers leaves a run of replacement
// characters. Check both composed and decomposed spelling (common on macOS).
function restorePath(path, source) {
  if (!damaged(path)) return path;
  if (!source || damaged(source)) return null;
  const parts = path.split('/');
  const original = source.split('/');
  for (let i = 0; i < parts.length; i++) {
    if (!damaged(parts[i])) continue;
    const clean = original[original.length - parts.length + i];
    if (!clean || clean === '.' || clean === '..' || clean.includes('\\')) return null;
    const pattern = parts[i].normalize('NFD').replace(/\uFFFD+/g, '\uFFFD');
    const matches = ['NFC', 'NFD'].some((form) => {
      const chars = Array.from(clean.normalize(form));
      return chars.some((char, index) => {
        if (char.codePointAt(0) < 128) return false;
        const candidate = chars.with(index, '\uFFFD').join('').normalize('NFD');
        return candidate === pattern;
      });
    });
    if (!matches) return null;
    parts[i] = clean.normalize('NFC');
  }
  return parts.join('/');
}

function repairQueuedPaths(db, item) {
  const { fileName, drivePath, vaultPath } = item;
  if (![fileName, drivePath, vaultPath].some(damaged)) return item;
  const node = db.gdriveCacheNodesGet?.(item.driveFileId);
  const source = node?.drivePath;
  const repaired = {
    fileName: restorePath(fileName, node?.name),
    drivePath: restorePath(drivePath, source),
    vaultPath: restorePath(vaultPath, source),
  };
  if (!node || node.trashed || Object.values(repaired).some((p) => !p || damaged(p))) {
    throw new Error('Tên tệp hoặc thư mục bị lỗi Unicode. Hãy quét lại Google Drive rồi thử lại.');
  }
  return repaired;
}

function planRepairs(svc) {
  const entries = svc._vaultEntries();
  if (!Array.isArray(entries)) return { items: [], total: 0 };
  const broken = entries.filter((e) => e.messageId > 0 && damaged(e.path) && !isInTrash(e.path));
  const items = [];
  if (!broken.length) return { items, total: 0 };
  const occupied = new Set(entries.map((e) => e.path.normalize('NFC')));
  const byPath = new Map();
  for (const m of svc.db.gdriveManifestAll()) {
    if (damaged(m.vaultPath)) byPath.set(m.vaultPath, byPath.has(m.vaultPath) ? null : m);
  }
  for (const entry of broken) {
    const m = byPath.get(entry.path);
    if (!m?.sha256 || m.sha256 !== entry.sha256 || m.size !== entry.size || !m.md5) continue;
    const node = svc.db.gdriveCacheNodesGet(m.driveFileId);
    if (!node || node.trashed || node.md5Checksum !== m.md5 || node.size !== m.size) continue;
    const path = restorePath(entry.path, node.drivePath);
    if (!path || occupied.has(path.normalize('NFC'))) continue;
    occupied.add(path.normalize('NFC'));
    items.push({ messageId: entry.messageId, path, manifest: m });
  }
  return { items, total: broken.length };
}

async function applyRepairs(svc, plan) {
  const { vault, db } = svc;
  let completed = 0;
  for (const { messageId, path, manifest } of plan.items) {
    try {
      if (svc.vault !== vault || svc.db !== db || svc._disposed) throw new Error('rename_source_changed');
      const current = db.gdriveManifestGet(manifest.driveFileId);
      if (current?.vaultPath !== manifest.vaultPath || current.sha256 !== manifest.sha256) throw new Error('rename_source_changed');
      const changed = await vault.renameFile(messageId, path, manifest);
      if (!changed) continue;
      completed++;
      if (svc.db !== db || svc._disposed) throw new Error('rename_source_changed');
      db.gdriveManifestUpsert({ ...current, vaultPath: path });
    } catch (err) {
      return { completed, error: String(err.message || err) };
    }
  }
  return { completed };
}

module.exports = { damaged, restorePath, repairQueuedPaths, planRepairs, applyRepairs };
