/**
 * Disambiguates duplicate sibling names within the same parent folder.
 * Appends (1), (2) while keeping extension intact.
 * @param {Array<{ id: string, name: string, isFolder: boolean|number }>} siblings
 * @returns {Map<string, string>} Map of id -> uniqueName
 */
function disambiguateSiblingNames(siblings) {
  const nameCounts = new Map();
  const result = new Map();

  for (const item of siblings) {
    const rawName = (item.name || 'unnamed').normalize('NFC').replace(/[\/\\]/g, '_');
    const isFolder = Boolean(item.isFolder);

    const occurrences = (nameCounts.get(rawName) || 0) + 1;
    nameCounts.set(rawName, occurrences);

    if (occurrences === 1) {
      result.set(item.id, rawName);
    } else {
      const disambiguated = isFolder
        ? `${rawName} (${occurrences - 1})`
        : (() => {
            const dotIdx = rawName.lastIndexOf('.');
            if (dotIdx > 0) {
              const stem = rawName.slice(0, dotIdx);
              const ext = rawName.slice(dotIdx);
              return `${stem} (${occurrences - 1})${ext}`;
            }
            return `${rawName} (${occurrences - 1})`;
          })();
      result.set(item.id, disambiguated);
    }
  }
  return result;
}

/**
 * Builds normalized hierarchical paths for all nodes.
 * @param {Array<object>} nodes
 * @returns {Map<string, object>} Map of id -> node with drivePath
 */
function materializePaths(nodes) {
  const nodeMap = new Map();
  const childrenByParent = new Map();

  for (const node of nodes) {
    const normalized = { ...node, name: (node.name || '').normalize('NFC').replace(/[\/\\]/g, '_') };
    nodeMap.set(node.id, normalized);
    const pId = node.parentId || 'root';
    if (!childrenByParent.has(pId)) {
      childrenByParent.set(pId, []);
    }
    childrenByParent.get(pId).push(normalized);
  }

  const result = new Map();
  const visited = new Set();

  function walk(parentId, currentPath) {
    if (visited.has(parentId)) return;
    visited.add(parentId);

    const children = childrenByParent.get(parentId) || [];
    if (children.length === 0) return;

    const disambiguatedNames = disambiguateSiblingNames(children);

    for (const child of children) {
      const uniqueName = disambiguatedNames.get(child.id);
      const isFolder = Boolean(child.isFolder);
      const childPath = isFolder ? `${currentPath}${uniqueName}/` : `${currentPath}${uniqueName}`;

      const materialized = {
        ...nodeMap.get(child.id),
        name: uniqueName,
        drivePath: childPath,
      };
      result.set(child.id, materialized);

      if (isFolder) {
        walk(child.id, childPath);
      }
    }
  }

  // Traverse from root
  walk('root', '/');

  // Handle any disconnected or orphaned nodes (whose parent is not 'root' and not found)
  for (const [id, node] of nodeMap) {
    if (!result.has(id)) {
      const isFolder = Boolean(node.isFolder);
      const fallbackPath = isFolder ? `/${node.name}/` : `/${node.name}`;
      result.set(id, { ...node, drivePath: fallbackPath });
    }
  }

  return result;
}

function extractSubscriptionName(sub) {
  const rawPath = String(sub?.drivePath || '').replace(/\/+$/, '').replace(/^\/+/, '');
  if (!rawPath) return String(sub?.driveId || 'unnamed').normalize('NFC');
  const lastSegment = rawPath.split('/').filter(Boolean).at(-1);
  return (lastSegment || String(sub?.driveId || 'unnamed')).normalize('NFC').replace(/[\/\\]/g, '_');
}

function isFatalScanError(err) {
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  const status = err.status || err.statusCode || err.response?.status;
  if (status === 401) return true;
  const msg = String(err.message || err).toLowerCase();
  return msg.includes('invalid_grant') || msg.includes('unauthorized') || msg.includes('401');
}

async function persistIndexNodes(api, db, formattedNodes, onProgress, checkAborted, scope = 'full') {
  checkAborted();
  if (typeof onProgress === 'function') {
    onProgress({ phase: 'materializing', loadedCount: formattedNodes.length, totalCount: formattedNodes.length });
  }

  await new Promise((resolve) => setImmediate(resolve));
  checkAborted();
  const materializedMap = materializePaths(formattedNodes);
  await new Promise((resolve) => setImmediate(resolve));
  checkAborted();
  const nodesToSave = Array.from(materializedMap.values());

  if (typeof onProgress === 'function') {
    onProgress({ phase: 'saving', loadedCount: nodesToSave.length, totalCount: nodesToSave.length });
  }

  db.gdriveCacheNodesClear();

  // Insert in chunks of 2,000 nodes yielding to the event loop so the app never freezes
  const CHUNK_SIZE = 2000;
  for (let i = 0; i < nodesToSave.length; i += CHUNK_SIZE) {
    checkAborted();
    const chunk = nodesToSave.slice(i, i + CHUNK_SIZE);
    db.gdriveCacheNodesUpsertBatch(chunk);
    await new Promise((resolve) => setImmediate(resolve));
  }

  // Preserve unconsumed trash and rename events across full inventory refreshes.
  checkAborted();
  try {
    if (!db.gdriveStateGet?.('changes_page_token')) {
      const { newStartPageToken } = await api.getChanges(null);
      checkAborted();
      if (newStartPageToken) db.gdriveStateSet('changes_page_token', newStartPageToken);
    }
  } catch (tokenErr) {
    checkAborted();
    console.warn('[GDriveCacheIndexer] Failed to obtain initial changes token:', tokenErr?.message || tokenErr);
  }

  db.gdriveStateSet('cache_status', 'ready');
  db.gdriveStateSet('cache_scope', scope);
  db.gdriveStateSet('cache_total_nodes', String(nodesToSave.length));
  db.gdriveStateSet('cache_last_full_scan', new Date().toISOString());

  if (typeof onProgress === 'function') {
    onProgress({ phase: 'ready', loadedCount: nodesToSave.length, totalCount: nodesToSave.length });
  }

  return nodesToSave;
}

/**
 * Fetches all Drive nodes, materializes paths, persists to SQLite, and initializes changes token.
 * @param {object} api GDriveApi instance
 * @param {object} db indexDb instance
 * @param {(progress: { phase: string, loadedCount: number, totalCount?: number, currentFolder?: string, recentItems?: Array<object> }) => void} [onProgress]
 * @param {{ signal?: AbortSignal }} [opts]
 */
async function fetchFullIndex(api, db, onProgress, opts = {}) {
  function checkAborted() {
    if (!opts.signal?.aborted) return;
    const error = new Error('Indexing aborted');
    error.name = 'AbortError';
    throw error;
  }

  db.gdriveStateSet('cache_status', 'indexing');
  if (typeof onProgress === 'function') {
    onProgress({ phase: 'fetching', loadedCount: 0 });
  }

  let rawNodes = [];
  let loadedCount = 0;
  try {
    if (typeof api.listAllFilesFlat === 'function') {
      rawNodes = await api.listAllFilesFlat({
        signal: opts.signal,
        onPage: (pageItems) => {
          loadedCount += pageItems.length;
          if (typeof onProgress === 'function') {
            const sampleItems = pageItems.slice(-50).map((f) => ({
              id: f.id,
              name: (f.name || '').normalize('NFC'),
              mimeType: f.mimeType || '',
              isFolder: f.mimeType === 'application/vnd.google-apps.folder',
              size: Number(f.size) || 0,
              modifiedTime: f.modifiedTime || null,
            }));
            onProgress({ phase: 'fetching', loadedCount, recentItems: sampleItems });
          }
        },
      });
    } else {
      rawNodes = await api.listFolder('root', { signal: opts.signal });
      loadedCount = rawNodes.length;
      if (typeof onProgress === 'function') {
        const sampleItems = rawNodes.slice(-50).map((f) => ({
          id: f.id,
          name: (f.name || '').normalize('NFC'),
          mimeType: f.mimeType || '',
          isFolder: f.mimeType === 'application/vnd.google-apps.folder',
          size: Number(f.size) || 0,
          modifiedTime: f.modifiedTime || null,
        }));
        onProgress({ phase: 'fetching', loadedCount, recentItems: sampleItems });
      }
    }
  } catch (err) {
    if (!opts.signal?.aborted) db.gdriveStateSet('cache_status', 'error');
    throw err;
  }

  checkAborted();

  // Convert raw Google Drive API files to internal cache nodes
  const formattedNodes = rawNodes.map((f) => ({
    id: f.id,
    parentId: f.parents && f.parents.length > 0 ? f.parents[0] : 'root',
    name: (f.name || '').normalize('NFC'),
    mimeType: f.mimeType || '',
    isFolder: f.mimeType === 'application/vnd.google-apps.folder' ? 1 : 0,
    size: Number(f.size) || 0,
    modifiedTime: f.modifiedTime || null,
    md5Checksum: f.md5Checksum || null,
    trashed: f.trashed ? 1 : 0,
    shortcutTargetId: f.shortcutDetails?.targetId || f.shortcutTargetId || null,
  }));

  return persistIndexNodes(api, db, formattedNodes, onProgress, checkAborted, 'full');
}

function isFolderShortcutItem(item) {
  if (!item) return false;
  if (item.mimeType !== 'application/vnd.google-apps.shortcut') return false;
  const targetMime = item.shortcutDetails?.targetMimeType || item.shortcutTargetMimeType || '';
  return targetMime === 'application/vnd.google-apps.folder';
}

function getShortcutTargetId(item) {
  return item?.shortcutDetails?.targetId || item?.shortcutTargetId || null;
}

/**
 * Filter a flat list of Drive cache nodes down to only the subtrees owned by
 * enabled subscriptions (including shortcut target folders).
 * Top-level subscribed nodes whose parent is outside the kept set are anchored
 * at `parentId: 'root'`.
 *
 * @param {Array<object>} formattedNodes
 * @param {Array<{ driveId: string, drivePath?: string, isFolder?: boolean|number, enabled?: boolean }>} subs
 * @returns {Array<object>}
 */
function filterNodesToSubscriptions(formattedNodes, subs) {
  const list = Array.isArray(formattedNodes) ? formattedNodes : [];
  const enabledSubs = Array.isArray(subs) ? subs.filter((s) => s && s.driveId && s.enabled !== false) : [];
  if (list.length === 0 || enabledSubs.length === 0) return [];

  const byId = new Map();
  for (const node of list) {
    if (node?.id) byId.set(node.id, node);
  }

  const rootIds = new Set();
  for (const sub of enabledSubs) {
    rootIds.add(sub.driveId);
    const subNode = byId.get(sub.driveId);
    const targetId = getShortcutTargetId(subNode);
    if (targetId) rootIds.add(targetId);
  }

  const memo = new Map();
  function isIncluded(nodeId) {
    if (!nodeId || nodeId === 'root') return false;
    if (rootIds.has(nodeId)) return true;
    if (memo.has(nodeId)) return memo.get(nodeId);

    const visiting = new Set();
    const chain = [];
    let current = nodeId;
    let found = false;
    while (current && current !== 'root') {
      if (rootIds.has(current)) {
        found = true;
        break;
      }
      if (memo.has(current)) {
        found = memo.get(current);
        break;
      }
      if (visiting.has(current)) break;
      visiting.add(current);
      chain.push(current);
      const node = byId.get(current);
      current = node?.parentId || null;
    }
    for (const id of chain) {
      memo.set(id, found);
    }
    return found;
  }

  const keptIds = new Set();
  for (const node of list) {
    if (node?.id && isIncluded(node.id)) {
      keptIds.add(node.id);
    }
  }

  const result = [];
  for (const node of list) {
    if (!node?.id || !keptIds.has(node.id)) continue;
    const parentKept = node.parentId && node.parentId !== 'root' && keptIds.has(node.parentId);
    result.push(parentKept ? node : { ...node, parentId: 'root' });
  }
  return result;
}

async function listFolderWithRetry(api, folderId, { signal, maxRetries = 2, retryDelayMs = 500 } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (signal?.aborted) {
      const abortErr = new Error('Indexing aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    try {
      return await api.listFolder(folderId, { signal });
    } catch (err) {
      if (isFatalScanError(err) || signal?.aborted || attempt >= maxRetries) {
        throw err;
      }
      const delayMs = retryDelayMs * Math.pow(2, attempt);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve();
        }, delayMs);
        const onAbort = () => {
          clearTimeout(timer);
          const abortErr = new Error('Indexing aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        };
        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
        }
      });
    }
  }
  return [];
}

/**
 * Fetches only enabled subscribed folders/files (recursively via concurrent BFS),
 * builds the full hierarchical tree under `root`, and persists to SQLite.
 *
 * @param {object} api GDriveApi instance
 * @param {object} db indexDb instance
 * @param {Array<{ driveId: string, drivePath: string, vaultPath: string, isFolder: boolean|number, enabled?: boolean }>} subs
 * @param {(progress: { phase: string, loadedCount: number, totalCount?: number, currentFolder?: string, recentItems?: Array<object> }) => void} [onProgress]
 * @param {{ signal?: AbortSignal, concurrency?: number, retryDelayMs?: number, maxRetries?: number }} [opts]
 */
async function fetchScopedIndex(api, db, subs, onProgress, opts = {}) {
  function checkAborted() {
    if (!opts.signal?.aborted) return;
    const error = new Error('Indexing aborted');
    error.name = 'AbortError';
    throw error;
  }

  const enabledSubs = Array.isArray(subs) ? subs.filter((s) => s && s.driveId && s.enabled !== false) : [];
  if (enabledSubs.length === 0) {
    return fetchFullIndex(api, db, onProgress, opts);
  }

  // Fast path: fetch entire Drive flat in ~55 requests instead of thousands of per-folder
  // BFS requests, then filter in memory strictly to enabled subscribed subtrees.
  if (!opts.forceBfs && typeof api.listAllFilesFlat === 'function') {
    db.gdriveStateSet('cache_status', 'indexing');
    if (typeof onProgress === 'function') {
      onProgress({ phase: 'fetching', loadedCount: 0, currentFolder: '/', recentItems: [] });
    }

    let rawNodes = [];
    let loadedCount = 0;
    try {
      rawNodes = await api.listAllFilesFlat({
        signal: opts.signal,
        onPage: (pageItems) => {
          loadedCount += pageItems.length;
          if (typeof onProgress === 'function') {
            const sampleItems = pageItems.slice(-50).map((f) => ({
              id: f.id,
              name: (f.name || '').normalize('NFC'),
              mimeType: f.mimeType || '',
              isFolder: f.mimeType === 'application/vnd.google-apps.folder',
              size: Number(f.size) || 0,
              modifiedTime: f.modifiedTime || null,
            }));
            onProgress({ phase: 'fetching', loadedCount, currentFolder: '/', recentItems: sampleItems });
          }
        },
      });
    } catch (err) {
      if (!opts.signal?.aborted) db.gdriveStateSet('cache_status', 'error');
      throw err;
    }

    checkAborted();

    const formattedNodes = rawNodes.map((f) => ({
      id: f.id,
      parentId: f.parents && f.parents.length > 0 ? f.parents[0] : 'root',
      name: (f.name || '').normalize('NFC'),
      mimeType: f.mimeType || '',
      isFolder: f.mimeType === 'application/vnd.google-apps.folder' ? 1 : 0,
      size: Number(f.size) || 0,
      modifiedTime: f.modifiedTime || null,
      md5Checksum: f.md5Checksum || null,
      trashed: f.trashed ? 1 : 0,
      shortcutTargetId: getShortcutTargetId(f),
    }));

    const filteredNodes = filterNodesToSubscriptions(formattedNodes, enabledSubs);
    const presentIds = new Set(filteredNodes.map((n) => n.id));
    const missingFolderSubs = enabledSubs.filter((s) => s.isFolder && !presentIds.has(s.driveId));

    // Only fall back to BFS for any explicitly subscribed folder absent from the flat listing
    if (missingFolderSubs.length > 0 && typeof api.listFolder === 'function') {
      const mergedById = new Map(filteredNodes.map((n) => [n.id, n]));
      for (const sub of missingFolderSubs) {
        const folderName = extractSubscriptionName(sub);
        if (!mergedById.has(sub.driveId)) {
          mergedById.set(sub.driveId, {
            id: sub.driveId,
            parentId: 'root',
            name: folderName,
            mimeType: 'application/vnd.google-apps.folder',
            isFolder: 1,
            size: 0,
            modifiedTime: null,
            md5Checksum: null,
            trashed: 0,
            shortcutTargetId: null,
          });
        }
        try {
          const children = await listFolderWithRetry(api, sub.driveId, {
            signal: opts.signal,
            maxRetries: opts.maxRetries ?? 2,
            retryDelayMs: opts.retryDelayMs ?? 500,
          });
          for (const child of children || []) {
            if (!child?.id || child.trashed || mergedById.has(child.id)) continue;
            const isFolder = Boolean(child.isFolder || child.mimeType === 'application/vnd.google-apps.folder' || isFolderShortcutItem(child));
            mergedById.set(child.id, {
              id: child.id,
              parentId: sub.driveId,
              name: (child.name || 'unnamed').normalize('NFC'),
              mimeType: child.mimeType || (isFolder ? 'application/vnd.google-apps.folder' : ''),
              isFolder: isFolder ? 1 : 0,
              size: isFolder ? 0 : (Number(child.size) || 0),
              modifiedTime: child.modifiedTime || null,
              md5Checksum: child.md5Checksum || null,
              trashed: 0,
              shortcutTargetId: getShortcutTargetId(child),
            });
          }
        } catch (err) {
          if (isFatalScanError(err) || opts.signal?.aborted) throw err;
          console.warn(`[GDriveCacheIndexer] Fallback lookup failed for ${sub.driveId}:`, err?.message || err);
        }
      }
      return persistIndexNodes(api, db, Array.from(mergedById.values()), onProgress, checkAborted, 'subscribed');
    }

    return persistIndexNodes(api, db, filteredNodes, onProgress, checkAborted, 'subscribed');
  }

  db.gdriveStateSet('cache_status', 'indexing');
  if (typeof onProgress === 'function') {
    onProgress({ phase: 'fetching', loadedCount: 0, currentFolder: '/', recentItems: [] });
  }

  const nodesById = new Map();
  const visited = new Set();
  const queue = [];

  for (const sub of enabledSubs) {
    if (sub.isFolder) {
      const folderName = extractSubscriptionName(sub);
      const displayPath = `/${folderName}/`;
      if (!nodesById.has(sub.driveId)) {
        nodesById.set(sub.driveId, {
          id: sub.driveId,
          parentId: 'root',
          name: folderName,
          mimeType: 'application/vnd.google-apps.folder',
          isFolder: 1,
          size: 0,
          modifiedTime: null,
          md5Checksum: null,
          trashed: 0,
          shortcutTargetId: null,
        });
      }
      queue.push({ id: sub.driveId, listId: null, path: displayPath, isRootSub: true });
    } else {
      try {
        checkAborted();
        if (typeof api.getFile === 'function') {
          const file = await api.getFile(sub.driveId);
          checkAborted();
          if (file && !file.trashed) {
            const isDir = file.mimeType === 'application/vnd.google-apps.folder' || isFolderShortcutItem(file);
            const targetId = getShortcutTargetId(file);
            const name = (file.name || extractSubscriptionName(sub)).normalize('NFC');
            const node = {
              id: file.id || sub.driveId,
              parentId: 'root',
              name,
              mimeType: file.mimeType || (isDir ? 'application/vnd.google-apps.folder' : ''),
              isFolder: isDir ? 1 : 0,
              size: isDir ? 0 : (Number(file.size) || 0),
              modifiedTime: file.modifiedTime || null,
              md5Checksum: file.md5Checksum || null,
              trashed: 0,
              shortcutTargetId: targetId,
            };
            nodesById.set(node.id, node);
            if (isDir) {
              queue.push({
                id: node.id,
                listId: targetId || null,
                path: `/${name}/`,
                isRootSub: true,
              });
            }
            if (typeof onProgress === 'function') {
              onProgress({
                phase: 'fetching',
                loadedCount: nodesById.size,
                currentFolder: '/',
                recentItems: [{
                  id: node.id,
                  name: node.name,
                  mimeType: node.mimeType,
                  isFolder: isDir,
                  size: node.size,
                  modifiedTime: node.modifiedTime,
                }],
              });
            }
          }
        }
      } catch (err) {
        if (isFatalScanError(err)) {
          if (!opts.signal?.aborted) db.gdriveStateSet('cache_status', 'error');
          throw err;
        }
        console.warn(`[GDriveCacheIndexer] Failed to fetch subscribed file ${sub.driveId}:`, err?.message || err);
      }
    }
  }

  let fatalError = null;
  let inFlight = 0;
  const waiters = [];
  const concurrency = Math.max(1, Math.min(8, Number(opts.concurrency) || 5));
  const retryDelayMs = opts.retryDelayMs !== undefined ? opts.retryDelayMs : 500;
  const maxRetries = opts.maxRetries !== undefined ? opts.maxRetries : 2;

  function wakeWaiters() {
    while (waiters.length > 0) {
      const resolve = waiters.shift();
      resolve();
    }
  }

  async function nextTask() {
    while (!fatalError) {
      if (opts.signal?.aborted) {
        const abortErr = new Error('Indexing aborted');
        abortErr.name = 'AbortError';
        fatalError = abortErr;
        wakeWaiters();
        return null;
      }
      if (queue.length > 0) {
        return queue.shift();
      }
      if (inFlight === 0) {
        return null;
      }
      await new Promise((resolve) => waiters.push(resolve));
    }
    return null;
  }

  async function worker() {
    while (!fatalError) {
      const current = await nextTask();
      if (!current) return;

      const effectiveId = current.listId || current.id;
      if (visited.has(effectiveId)) continue;
      visited.add(effectiveId);

      inFlight += 1;
      try {
        let children = [];
        try {
          children = await listFolderWithRetry(api, effectiveId, {
            signal: opts.signal,
            maxRetries,
            retryDelayMs,
          });
        } catch (err) {
          if (isFatalScanError(err) || opts.signal?.aborted) {
            if (opts.signal?.aborted && err?.name !== 'AbortError') {
              const abortErr = new Error('Indexing aborted');
              abortErr.name = 'AbortError';
              fatalError = abortErr;
            } else {
              fatalError = err;
            }
            wakeWaiters();
            return;
          }
          console.warn(`[GDriveCacheIndexer] Skipping inaccessible folder ${current.path} (${effectiveId}):`, err?.message || err);
          continue;
        }

        if (opts.signal?.aborted) {
          const abortErr = new Error('Indexing aborted');
          abortErr.name = 'AbortError';
          fatalError = abortErr;
          wakeWaiters();
          return;
        }

        // If a root subscription returned no children, check whether it is a Google Drive folder shortcut
        if (
          current.isRootSub
          && !current.listId
          && (!children || children.length === 0)
          && typeof api.getFile === 'function'
        ) {
          try {
            const meta = await api.getFile(current.id);
            const targetId = getShortcutTargetId(meta);
            if (targetId && !visited.has(targetId)) {
              visited.add(targetId);
              const existing = nodesById.get(current.id);
              if (existing) existing.shortcutTargetId = targetId;
              children = await listFolderWithRetry(api, targetId, {
                signal: opts.signal,
                maxRetries,
                retryDelayMs,
              });
            }
          } catch (metaErr) {
            if (isFatalScanError(metaErr) || opts.signal?.aborted) {
              fatalError = metaErr;
              wakeWaiters();
              return;
            }
            console.warn(`[GDriveCacheIndexer] Shortcut probe failed for ${current.path} (${current.id}):`, metaErr?.message || metaErr);
          }
        }

        const recentItems = [];
        for (const child of children || []) {
          if (!child || !child.id || child.trashed) continue;
          const isShortcutDir = isFolderShortcutItem(child);
          const isFolder = Boolean(
            child.isFolder
            || child.mimeType === 'application/vnd.google-apps.folder'
            || isShortcutDir,
          );
          const targetId = getShortcutTargetId(child);
          const name = (child.name || 'unnamed').normalize('NFC');
          const node = {
            id: child.id,
            parentId: current.id,
            name,
            mimeType: child.mimeType || (isFolder ? 'application/vnd.google-apps.folder' : ''),
            isFolder: isFolder ? 1 : 0,
            size: isFolder ? 0 : (Number(child.size) || 0),
            modifiedTime: child.modifiedTime || null,
            md5Checksum: child.md5Checksum || null,
            trashed: 0,
            shortcutTargetId: targetId,
          };

          // If this node was previously anchored at 'root' (nested subscription), re-parent it
          const existing = nodesById.get(child.id);
          if (!existing || existing.parentId === 'root') {
            nodesById.set(child.id, node);
          }

          if (isFolder) {
            const nextListId = isShortcutDir && targetId ? targetId : null;
            const visitKey = nextListId || child.id;
            if (!visited.has(visitKey)) {
              queue.push({ id: child.id, listId: nextListId, path: `${current.path}${name}/`, isRootSub: false });
            }
          }

          recentItems.push({
            id: node.id,
            name: node.name,
            mimeType: node.mimeType,
            isFolder,
            size: node.size,
            modifiedTime: node.modifiedTime,
          });
        }

        if (typeof onProgress === 'function') {
          onProgress({
            phase: 'fetching',
            loadedCount: nodesById.size,
            currentFolder: current.path,
            recentItems: recentItems.slice(-50),
          });
        }
      } finally {
        inFlight -= 1;
        wakeWaiters();
      }
    }
  }

  const workerCount = Math.min(concurrency, Math.max(1, queue.length > 0 ? concurrency : 1));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (fatalError) {
    if (!opts.signal?.aborted) db.gdriveStateSet('cache_status', 'error');
    throw fatalError;
  }

  checkAborted();

  return persistIndexNodes(api, db, Array.from(nodesById.values()), onProgress, checkAborted, 'subscribed');
}

module.exports = {
  disambiguateSiblingNames,
  materializePaths,
  filterNodesToSubscriptions,
  fetchFullIndex,
  fetchScopedIndex,
};
