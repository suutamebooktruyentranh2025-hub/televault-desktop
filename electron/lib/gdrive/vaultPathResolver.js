function normalizePath(p) {
  return String(p || '').normalize('NFC').replace(/\/+/g, '/');
}

function normalizeDirPrefix(p) {
  const norm = normalizePath(p);
  if (!norm) return '';
  const withLead = norm.startsWith('/') ? norm : `/${norm}`;
  return withLead.endsWith('/') ? withLead : `${withLead}/`;
}

function joinVaultPath(base, rel) {
  return normalizePath(`${base}/${rel}`);
}

/**
 * Resolve the target TeleVault path for a cached Google Drive file node.
 * Priority:
 * 1. Exact file subscription match by driveId
 * 2. Nearest (deepest) ancestor folder subscription via parentId chain (cycle-safe)
 * 3. Longest NFC-normalized drivePath prefix match
 * 4. Default fallback to /GoogleDrive/<drivePath> for truly unsubscribed manual syncs
 *    so _assertSubscriptionExists preserves subscription-removal aborting on /GDrive/.
 */
function resolveTargetVaultPath(node, subs, db) {
  const list = Array.isArray(subs) ? subs : [];
  const rawDrivePath = node?.drivePath || node?.name || '';
  const normalizedNodePath = normalizePath(rawDrivePath.startsWith('/') ? rawDrivePath : `/${rawDrivePath}`);
  const nodeName = String(node?.name || '').normalize('NFC');

  // 1. Exact file subscription match
  for (const sub of list) {
    if (!sub?.isFolder && sub?.driveId && sub.driveId === node?.id) {
      return {
        targetVaultPath: normalizePath(sub.vaultPath),
        relativePath: nodeName,
      };
    }
  }

  // 2. Nearest ancestor folder subscription match via parentId chain
  const folderSubsById = new Map();
  for (const sub of list) {
    if (sub?.isFolder && sub?.driveId) {
      folderSubsById.set(sub.driveId, sub);
    }
  }

  if (folderSubsById.size > 0 && node?.parentId && typeof db?.gdriveCacheNodesGet === 'function') {
    const visited = new Set([node.id]);
    const parts = nodeName ? [nodeName] : [];
    let currentParentId = node.parentId;
    while (currentParentId && !visited.has(currentParentId)) {
      visited.add(currentParentId);
      const matchedSub = folderSubsById.get(currentParentId);
      if (matchedSub) {
        const relativePath = parts.join('/') || nodeName;
        return {
          targetVaultPath: joinVaultPath(matchedSub.vaultPath, relativePath),
          relativePath,
        };
      }
      const parentNode = db.gdriveCacheNodesGet(currentParentId);
      if (!parentNode) break;
      if (parentNode.name) {
        parts.unshift(String(parentNode.name).normalize('NFC'));
      }
      currentParentId = parentNode.parentId;
    }
  }

  // 3. Fallback: longest NFC-normalized drivePath prefix match
  let bestMatch = null;
  for (const sub of list) {
    if (!sub?.isFolder) continue;
    let subDrivePath = sub.drivePath;
    if (typeof db?.gdriveCacheNodesGet === 'function' && sub.driveId) {
      const folderNode = db.gdriveCacheNodesGet(sub.driveId);
      if (folderNode?.drivePath) subDrivePath = folderNode.drivePath;
    }
    const prefix = normalizeDirPrefix(subDrivePath);
    if (!prefix || !normalizedNodePath.startsWith(prefix)) continue;
    if (!bestMatch || prefix.length > bestMatch.prefix.length) {
      bestMatch = { sub, prefix };
    }
  }

  if (bestMatch) {
    const relativePath = normalizedNodePath.slice(bestMatch.prefix.length) || nodeName;
    return {
      targetVaultPath: joinVaultPath(bestMatch.sub.vaultPath, relativePath),
      relativePath,
    };
  }

  // 4. Default fallback to /GoogleDrive/ only for truly unsubscribed manual syncs
  return {
    targetVaultPath: joinVaultPath('/GoogleDrive', normalizedNodePath),
    relativePath: nodeName,
  };
}

module.exports = { resolveTargetVaultPath };
