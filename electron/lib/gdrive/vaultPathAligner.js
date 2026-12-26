const { isInTrash, isDir } = require('@televault/core');
const { resolveTargetVaultPath } = require('./vaultPathResolver');

function normalizeKey(name, size) {
  return `${String(name || '').normalize('NFC').toLowerCase()}::${Number(size) || 0}`;
}

function normalizePrefix(vaultPath) {
  const norm = String(vaultPath || '').normalize('NFC').replace(/\/+/g, '/');
  if (!norm) return '';
  const withLead = norm.startsWith('/') ? norm : `/${norm}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

function extractFileName(filePath) {
  const s = String(filePath || '');
  const idx = s.lastIndexOf('/');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

/**
 * Plan safe moves for Vault files sitting outside enabled Google Drive subscriptions
 * (e.g. /Others/...) into their exact subscribed /GDrive/... locations.
 * Duplicates (occupied path or SHA-256 already inside a subscribed folder) are kept untouched.
 */
function planVaultPathAlignment(svc) {
  const { db } = svc;
  const entries = svc._vaultEntries?.();
  if (!Array.isArray(entries) || !db) return { items: [], skippedDuplicates: 0 };

  const enabledSubs = (db.gdriveSubscriptionsAll?.() || []).filter((s) => s && s.enabled !== false && s.enabled !== 0);
  const subFolderPrefixes = enabledSubs
    .filter((s) => s.isFolder && s.vaultPath)
    .map((s) => normalizePrefix(s.vaultPath))
    .filter((p) => p && p !== '/');

  if (subFolderPrefixes.length === 0) return { items: [], skippedDuplicates: 0 };

  const isInsideSubscribedFolder = (vaultPath) => {
    const norm = String(vaultPath || '').normalize('NFC');
    return subFolderPrefixes.some((prefix) => norm.startsWith(prefix));
  };

  const occupiedPaths = new Set();
  const subscribedShas = new Set();
  const candidates = [];

  for (const entry of entries) {
    if (!entry || isDir(entry) || isInTrash(entry.path)) continue;
    const normPath = String(entry.path).normalize('NFC');
    occupiedPaths.add(normPath);
    if (isInsideSubscribedFolder(normPath)) {
      if (entry.sha256) subscribedShas.add(entry.sha256);
    } else if (entry.messageId > 0) {
      candidates.push(entry);
    }
  }

  if (candidates.length === 0) return { items: [], skippedDuplicates: 0 };

  // Build manifest lookup by normalized vaultPath (skip ambiguous duplicate manifest paths)
  const manifestByPath = new Map();
  for (const m of db.gdriveManifestAll?.() || []) {
    if (!m?.vaultPath || !m?.driveFileId) continue;
    const key = String(m.vaultPath).normalize('NFC');
    manifestByPath.set(key, manifestByPath.has(key) ? null : m);
  }

  // Build unique (NFC lowercase filename + exact byte size) index from non-trashed cache files
  const cacheByNameSize = new Map();
  const cacheFiles = typeof db.gdriveCacheNodesListFiles === 'function'
    ? db.gdriveCacheNodesListFiles()
    : [];
  for (const node of cacheFiles) {
    if (!node || node.isFolder || node.trashed) continue;
    const key = normalizeKey(node.name, node.size);
    const prev = cacheByNameSize.get(key);
    if (prev === undefined) cacheByNameSize.set(key, node);
    else cacheByNameSize.set(key, null); // ambiguous
  }

  const items = [];
  let skippedDuplicates = 0;

  for (const entry of candidates) {
    const normFrom = String(entry.path).normalize('NFC');
    const manifest = manifestByPath.get(normFrom) || null;
    let node = null;

    if (manifest?.driveFileId && typeof db.gdriveCacheNodesGet === 'function') {
      const candidateNode = db.gdriveCacheNodesGet(manifest.driveFileId);
      if (candidateNode && !candidateNode.isFolder && !candidateNode.trashed) {
        node = candidateNode;
      }
    }

    if (!node) {
      // Never substitute another Drive ID for a missing or ambiguous link.
      if (manifestByPath.has(normFrom)) continue;
      const fileName = extractFileName(normFrom);
      const uniqueHit = cacheByNameSize.get(normalizeKey(fileName, entry.size));
      if (uniqueHit) node = uniqueHit;
    }

    if (!node) continue;

    // A unique name and size cannot override evidence of different content.
    const linked = manifest || db.gdriveManifestGet?.(node.id);
    if (linked?.sha256 && entry.sha256 && linked.sha256 !== entry.sha256) continue;

    const { targetVaultPath } = resolveTargetVaultPath(node, enabledSubs, db);
    const normTo = String(targetVaultPath || '').normalize('NFC');

    // Only accept targets strictly inside an enabled subscription (never /GoogleDrive/ fallback)
    if (!normTo || !isInsideSubscribedFolder(normTo) || normTo === normFrom) continue;

    // Duplicate protection: keep duplicates untouched
    if (occupiedPaths.has(normTo) || (entry.sha256 && subscribedShas.has(entry.sha256))) {
      skippedDuplicates += 1;
      continue;
    }

    occupiedPaths.add(normTo);
    if (entry.sha256) subscribedShas.add(entry.sha256);
    items.push({
      messageId: entry.messageId,
      fromPath: entry.path,
      toPath: targetVaultPath,
      sha256: entry.sha256,
      manifestDriveFileId: node.id,
      manifestPath: linked?.vaultPath,
      manifestSha: linked?.sha256,
    });
  }

  return { items, skippedDuplicates };
}

function readUnchangedManifest(db, item) {
  const current = db.gdriveManifestGet?.(item.manifestDriveFileId);
  if (current?.vaultPath !== item.manifestPath || current?.sha256 !== item.manifestSha) {
    throw new Error('align_source_changed');
  }
  return current;
}

async function applyVaultPathAlignment(svc, plan, onProgress) {
  const { vault, db } = svc;
  const total = plan.items.length;
  let completed = 0;
  let failed = 0;
  let lastError = null;

  for (let i = 0; i < plan.items.length; i += 1) {
    const item = plan.items[i];
    if (svc.vault !== vault || svc.db !== db || svc._disposed) {
      lastError = 'align_source_changed';
      break;
    }
    try {
      readUnchangedManifest(db, item);
      const changed = await vault.renameFile(item.messageId, item.toPath, {
        vaultPath: item.fromPath, sha256: item.sha256,
      });
      if (changed) {
        if (svc.db !== db || svc._disposed) {
          lastError = 'align_source_changed';
          break;
        }
        const current = readUnchangedManifest(db, item);
        if (current) db.gdriveManifestUpsert({ ...current, vaultPath: item.toPath });
        completed += 1;
      }
    } catch (err) {
      failed += 1;
      lastError = String(err.message || err);
    }
    onProgress?.({ completed: completed + failed, total });
  }

  return { completed, total, failed, ...(lastError ? { error: lastError } : {}) };
}

module.exports = { planVaultPathAlignment, applyVaultPathAlignment };
