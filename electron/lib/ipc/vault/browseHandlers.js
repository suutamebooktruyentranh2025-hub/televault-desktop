const fs = require('fs');
const { readListing, buildListing } = require('../../vault/listing');
const {
  listAllFolders,
  buildVisibleTreeRows,
  folderMtime,
  folderSize,
  folderCounts,
  K_TRASH_FOLDER,
  isInTrash,
  isDir,
  pathFromTrash,
  pathInTrash,
  buildDashboardStats,
  visibleFiles,
  extractStoryFolder,
  forEachAncestorPrefix,
  collapseFormatVariantStoryFolders,
  entryName,
  isEligibleCoverEntry,
  scoreCoverCandidate,
  compareCoverScores,
  pickBestFolderCover,
  extractVolumeFormat,
  sortVolumeFormats,
  collectVaultCoverTargets,
} = require('@televault/core');
const {
  serializeEntry,
  broadcastVaultChanged,
  broadcastSharedVaultsChanged,
  safeBroadcast,
  beginVaultSearch,
} = require('./vaultShared');

function registerBrowseHandlers(ipcMain, ctx) {
  let vaultCoverPrefetch = {
    controller: null,
    status: {
      running: false,
      chatId: null,
      total: 0,
      processed: 0,
      downloaded: 0,
      cached: 0,
      failed: 0,
      currentTitle: '',
      cancelled: false,
    },
  };
  function isPersonalChatScope(targetChatId) {
    return (
      targetChatId == null ||
      targetChatId === '' ||
      targetChatId === 'personal' ||
      (typeof targetChatId === 'string' && targetChatId.startsWith('personal:'))
    );
  }

  function resolveEffectiveChatId(targetChatId) {
    if (!isPersonalChatScope(targetChatId)) {
      const parsed = Number(targetChatId);
      if (Number.isFinite(parsed)) return parsed;
    }
    const active = ctx.getActiveVaultChatId?.() ?? ctx.getChatId?.();
    const parsedActive = Number(active);
    return Number.isFinite(parsedActive) ? parsedActive : null;
  }

  function makeCachedCoverResolver(targetChatId) {
    const coverSvc = ctx.getCoverCacheService?.();
    const effectiveChatId = resolveEffectiveChatId(targetChatId);
    if (!coverSvc || effectiveChatId == null) return undefined;
    return (messageId) => coverSvc.getCachedVaultCoverPath(effectiveChatId, messageId);
  }

  // A queued request can reach the main process after the active database changed.
  function isStaleListing({ expectedChatId }) {
    return expectedChatId != null && Number(expectedChatId) !== resolveEffectiveChatId(null);
  }

  ipcMain.handle('vault:getListing', (_evt, options = {}) => {
    if (isStaleListing(options)) return { ok: false, error: 'vault_changed', folders: [], files: [] };
    if (!ctx.isReady()) return { ok: false, error: 'not_ready', folders: [], files: [] };
    const db = ctx.getDb();
    const enrichedOpts = {
      ...options,
      resolveCachedCover: makeCachedCoverResolver(options?.chatId),
    };
    return readListing(db, 'folders', enrichedOpts, () => buildListing(db, enrichedOpts));
  });

  ipcMain.handle('vault:getTree', (_evt, { expanded = [] }) => {
    if (!ctx.isReady()) return { ok: false, rows: [] };
    const db = ctx.getDb();
    const all = db.getAll();
    const folderTags = db.folderTagsIndex();
    const rows = buildVisibleTreeRows(all, new Set(expanded)).map((row) => {
      if (row.kind === 'folder') {
        return {
          kind: 'folder',
          depth: row.depth,
          path: row.path,
          name: row.name,
          hasChildren: row.hasChildren,
          expanded: row.expanded,
        };
      }
      return {
        kind: 'file',
        depth: row.depth,
        entry: serializeEntry(db, row.entry, folderTags),
      };
    });
    return { ok: true, rows };
  });

  ipcMain.handle('vault:getStats', () => {
    if (!ctx.isReady()) return { ok: false, count: 0 };
    const db = ctx.getDb();
    return {
      ok: true,
      count: db.listVisibleFileCount(),
      trashFolder: K_TRASH_FOLDER,
    };
  });

function getDayBoundsUtc(dateStr, timeZone) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  const [y, m, d] = parts;
  const dUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const intlParts = new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || undefined,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
  }).formatToParts(dUtc);
  const pMap = {};
  for (const p of intlParts) pMap[p.type] = p.value;
  const localH = parseInt(pMap.hour, 10) % 24;
  const localM = parseInt(pMap.minute, 10);
  const offsetMinutes = (localH - 12) * 60 + localM;
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0) - offsetMinutes * 60000;
  const endMs = startMs + 24 * 60 * 60 * 1000 - 1;
  return {
    startUtc: new Date(startMs).toISOString(),
    endUtc: new Date(endMs).toISOString(),
  };
}

  ipcMain.handle('vault:getDashboard', (_evt, { rangeDays = 30, topN = 100 } = {}) => {
    if (!ctx.isReady()) {
      return { ok: false, error: 'not_ready' };
    }
    const entries = ctx.getDb()?.getDashboardEntries?.() || ctx.getDb()?.getAll() || [];
    const stats = buildDashboardStats(entries, {
      rangeDays: Number(rangeDays) || 30,
      topN: Math.max(10, Math.min(Number(topN) || 100, 500)),
      includeDayFiles: false,
    });
    return { ok: true, stats };
  });

  ipcMain.handle('vault:getDayFiles', (_evt, { date, limit = 100 } = {}) => {
    if (!ctx.isReady()) {
      return { ok: false, error: 'not_ready' };
    }
    const bounds = getDayBoundsUtc(date);
    if (!bounds) {
      return { ok: false, error: 'invalid_date' };
    }
    const { startUtc, endUtc } = bounds;
    const fetchLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
    const db = ctx.getDb();
    if (!db || typeof db.getDayFiles !== 'function') {
      return { ok: true, files: [], totalCount: 0, totalBytes: 0, date };
    }
    const res = db.getDayFiles({ startUtc, endUtc, limit: fetchLimit });
    return {
      ok: true,
      files: res.files || [],
      totalCount: res.totalCount || 0,
      totalBytes: res.totalBytes || 0,
      date,
    };
  });

  ipcMain.handle('vault:search', async (event, { query, tags = [], cursor }) => {
    if (!ctx.isReady()) return { ok: false, files: [] };
    const db = ctx.getDb();
    const isSuperseded = beginVaultSearch(event?.sender);
    const isCancelled = () => isSuperseded() || ctx.getDb() !== db;
    const folderTags = db.folderTagsIndex();
    const ignoredFormats = ctx.getIgnoredFormats?.();
    const result = await db.searchPage({ query, tags, cursor, ignoredFormats, folderTags, isCancelled });
    if (result.cancelled || isCancelled()) return { ok: false, cancelled: true, files: [] };
    const resolveCachedCover = makeCachedCoverResolver(null);
    return {
      ok: true,
      files: result.files.map((e) => {
        const file = serializeEntry(db, e, folderTags);
        const cachedThumb = resolveCachedCover?.(file.messageId);
        if (cachedThumb) file.thumbnailPath = cachedThumb;
        if (file.localPath && !fs.existsSync(file.localPath)) file.localPath = null;
        return file;
      }),
      nextCursor: result.nextCursor,
    };
  });

  ipcMain.handle('vault:getFolderTags', (_evt, { folderPath }) => {
    if (!ctx.isReady()) return { ok: false, tags: [] };
    const db = ctx.getDb();
    const index = db.folderTagsIndex();
    return { ok: true, tags: index[folderPath] || [] };
  });

  function resolveDb(targetChatId) {
    if (!isPersonalChatScope(targetChatId)) {
      const numericTarget = Number(targetChatId);
      const activeId = Number(ctx.getActiveVaultChatId?.() ?? ctx.getChatId?.());
      if (Number.isFinite(activeId) && numericTarget === activeId && ctx.isReady()) {
        return ctx.getDb?.() || null;
      }
      const sharedMgr = ctx.getSharedVaults?.();
      return sharedMgr?.getInstance?.(numericTarget)?.db || null;
    }
    if (!ctx.isReady()) return null;
    return ctx.getDb?.() || null;
  }

  ipcMain.handle('vault:allTags', (_evt, { chatId, expectedChatId } = {}) => {
    if (isStaleListing({ expectedChatId })) return { ok: false, error: 'vault_changed' };
    const db = resolveDb(chatId);
    if (!db) return { ok: false, tags: {}, foldersByTag: {} };
    db.reconcileFolderTagsFromMarkers();
    const foldersByTag = db.foldersByTag();
    const tagCounts = db.allTags();
    return { ok: true, tags: tagCounts, names: db.allTagNames(), foldersByTag };
  });

  ipcMain.handle('vault:allFolders', () => {
    if (!ctx.isReady()) return { ok: false, folders: [] };
    const db = ctx.getDb();
    return { ok: true, folders: listAllFolders(db.getBrowseEntries?.() ?? db.getAll()) };
  });

  ipcMain.handle('vault:getFoldersDetails', (_evt, { paths = [], chatId, expectedChatId } = {}) => {
    if (isStaleListing({ expectedChatId })) return { ok: false, error: 'vault_changed', folders: [] };
    const db = resolveDb(chatId);
    if (!db) return { ok: false, folders: [] };
    const all = db.getAll();
    const resolveCachedCover = makeCachedCoverResolver(chatId);
    const isShared =
      !isPersonalChatScope(chatId) &&
      Number(chatId) !== Number(ctx.getActiveVaultChatId?.() ?? ctx.getChatId?.());
    const folders = (paths || []).map((folderPath) => {
      const rawNorm = String(folderPath || '').normalize('NFC');
      const normFolder = rawNorm.endsWith('/') ? rawNorm : `${rawNorm}/`;
      const parts = normFolder.split('/').filter(Boolean);
      const name = parts.at(-1) || folderPath;
      const mtime = folderMtime(all, normFolder);
      const counts = folderCounts(all, normFolder);
      const bestCover = pickBestFolderCover(all, normFolder, name);
      const formatSet = new Set();
      for (const e of all) {
        if (isDir(e)) continue;
        const ep = e.path.normalize('NFC');
        if (ep.startsWith(normFolder) && ep !== normFolder) {
          const fmt = extractVolumeFormat(ep.slice(normFolder.length));
          if (fmt) formatSet.add(fmt);
        }
      }
      const cachedCover = bestCover ? resolveCachedCover?.(bestCover.messageId) : null;
      const coverLocalPath =
        cachedCover ||
        (!isShared && bestCover?.localPath && fs.existsSync(bestCover.localPath)
          ? bestCover.localPath
          : null);
      return {
        path: folderPath,
        name,
        mtime: mtime.toISOString(),
        size: folderSize(all, folderPath),
        fileCount: counts.fileCount,
        folderCount: counts.folderCount,
        totalFiles: counts.totalFiles,
        totalFolders: counts.totalFolders,
        coverMessageId: bestCover?.messageId ?? null,
        coverLocalPath,
        formats: sortVolumeFormats(formatSet),
      };
    });
    return { ok: true, folders };
  });

  function flatListing(db, trash) {
    const all = db.getBrowseEntries?.() ?? db.getAll();
    if (!trash) return { files: visibleFiles(all) };
    const entries = all.filter((e) => isInTrash(e.path));
    return {
      files: entries.filter((e) => !isDir(e)),
      counts: { hasTrashItems: entries.length > 0 },
    };
  }

  ipcMain.handle('vault:getFlatStories', (_evt, options = {}) => {
    if (isStaleListing(options)) return { ok: false, error: 'vault_changed', folders: [], files: [] };
    const db = resolveDb(options.chatId);
    if (!db) return { ok: false, folders: [], files: [] };
    const enrichedOpts = {
      ...options,
      resolveCachedCover: makeCachedCoverResolver(options?.chatId),
    };
    return readListing(db, 'stories', enrichedOpts, () => buildStories(db, enrichedOpts));
  });

  function dedupeFilesByPath(files) {
    if (!Array.isArray(files) || files.length <= 1) return files;
    const byPath = new Map();
    for (const file of files) {
      const key = typeof file.path === 'string' ? file.path.normalize('NFC') : file.path;
      const existing = byPath.get(key);
      if (!existing) {
        byPath.set(key, file);
        continue;
      }
      const nextId = file.messageId;
      const prevId = existing.messageId;
      if (nextId != null && (prevId == null || nextId > prevId)) {
        byPath.set(key, file);
      }
    }
    return [...byPath.values()];
  }

  function buildStories(db, { trash = false, sortField = 'size', sortDirection = 'desc' }) {
    const { files: rawFiles, counts } = flatListing(db, trash);
    const files = dedupeFilesByPath(rawFiles);
    const folderMap = new Map();

    // Pass 1: discover story folders keyed by logical NFC path (with trailing '/')
    const normalizedFiles = files.map((file) => {
      const logicalPath = trash ? pathFromTrash(file.path) : file.path;
      const normLogical = typeof logicalPath === 'string' ? logicalPath.normalize('NFC') : logicalPath;
      return { file, normLogical };
    });

    const discoveredPaths = new Set();
    for (const { normLogical } of normalizedFiles) {
      const story = extractStoryFolder(normLogical);
      if (!story) continue;
      discoveredPaths.add(story.path);
    }

    const canonicalPaths = collapseFormatVariantStoryFolders(discoveredPaths);
    for (const storyPath of canonicalPaths) {
      const parts = storyPath.split('/').filter(Boolean);
      const name = parts[parts.length - 1] || '';
      const subtext = parts.slice(0, -1).join(' / ');
      folderMap.set(storyPath, {
        // Group by original location, but keep actions inside Trash.
        path: trash ? pathInTrash(storyPath) : storyPath,
        name,
        subtext,
        size: 0,
        fileCount: 0,
        directSubfolders: new Set(),
        totalFiles: 0,
        allSubfolders: new Set(),
        mtime: new Date(0),
        bestCover: null,
        bestCoverScore: null,
        formats: new Set(),
      });
    }

    // Pass 2: recursively roll up descendant files into every matching ancestor story folder
    let uniqueMatchedFiles = 0;
    for (const { file, normLogical } of normalizedFiles) {
      const fileMtime = file.mtime instanceof Date ? file.mtime : new Date(file.mtime || 0);
      const fileSize = file.size || 0;
      const eligibleCover = isEligibleCoverEntry(file);
      let matched = false;

      forEachAncestorPrefix(normLogical, (prefix) => {
        const row = folderMap.get(prefix);
        if (!row) return;
        matched = true;
        row.size += fileSize;
        row.totalFiles += 1;
        if (fileMtime > row.mtime) {
          row.mtime = fileMtime;
        }

        const rel = normLogical.slice(prefix.length);
        const firstSlash = rel.indexOf('/');
        if (firstSlash === -1) {
          row.fileCount += 1;
        } else {
          row.directSubfolders.add(rel.slice(0, firstSlash));
          let pos = firstSlash;
          while (pos !== -1) {
            const subRel = rel.slice(0, pos);
            if (subRel) row.allSubfolders.add(subRel);
            pos = rel.indexOf('/', pos + 1);
          }
        }

        const fmt = extractVolumeFormat(rel);
        if (fmt) row.formats.add(fmt);
        if (eligibleCover) {
          const score = scoreCoverCandidate(rel, row.name);
          if (score && (!row.bestCoverScore || compareCoverScores(score, row.bestCoverScore) < 0)) {
            row.bestCoverScore = score;
            row.bestCover = file;
          }
        }
      });

      if (matched) uniqueMatchedFiles += 1;
    }

    const folders = [...folderMap.values()];
    const collator = sortField === 'name'
      ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
      : null;
    folders.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'size') {
        cmp = (a.size || 0) - (b.size || 0);
      } else if (sortField === 'mtime') {
        cmp = a.mtime.getTime() - b.mtime.getTime();
      } else {
        cmp = collator.compare(a.name, b.name);
      }
      return sortDirection === 'desc' ? -cmp : cmp;
    });

    return {
      counts: { ...counts, folderCount: folders.length, fileCount: 0, totalFiles: uniqueMatchedFiles },
      folders: folders.map((f) => ({
        path: f.path,
        name: f.name,
        subtext: f.subtext,
        size: f.size,
        fileCount: f.fileCount,
        folderCount: f.directSubfolders.size,
        totalFiles: f.totalFiles,
        totalFolders: f.allSubfolders.size,
        mtime: f.mtime.toISOString(),
        coverMessageId: f.bestCover?.messageId ?? null,
        coverLocalPath: f.bestCover?.localPath ?? null,
        formats: sortVolumeFormats(f.formats),
      })),
      files: [],
    };
  }

  ipcMain.handle('vault:getFlatFiles', (_evt, options = {}) => {
    if (isStaleListing(options)) return { ok: false, error: 'vault_changed', folders: [], files: [] };
    const db = resolveDb(options.chatId);
    if (!db) return { ok: false, folders: [], files: [] };
    const enrichedOpts = {
      ...options,
      resolveCachedCover: makeCachedCoverResolver(options?.chatId),
    };
    return readListing(db, 'files', enrichedOpts, () => buildFiles(db, enrichedOpts));
  });

  ipcMain.handle('vault:getCoverThumbnail', async (_evt, { chatId = null, messageId } = {}) => {
    const coverSvc = ctx.getCoverCacheService?.();
    if (!coverSvc) return { ok: false, error: 'cover_service_unavailable' };
    const effectiveChatId = resolveEffectiveChatId(chatId);
    if (effectiveChatId == null) return { ok: false, error: 'not_ready' };
    const db = resolveDb(chatId);
    return coverSvc.getVaultCover({
      chatId: effectiveChatId,
      messageId,
      db,
      client: ctx.getClient?.() || null,
    });
  });

  ipcMain.handle('vault:getCoverPrefetchStatus', () => ({
    ok: true,
    ...vaultCoverPrefetch.status,
  }));

  ipcMain.handle('vault:cancelCoverPrefetch', () => {
    if (vaultCoverPrefetch.controller) {
      vaultCoverPrefetch.controller.abort();
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  });

  ipcMain.handle('vault:prefetchCovers', async (_evt, { chatId = null } = {}) => {
    const coverSvc = ctx.getCoverCacheService?.();
    if (!coverSvc) return { ok: false, error: 'cover_service_unavailable' };
    const effectiveChatId = resolveEffectiveChatId(chatId);
    if (effectiveChatId == null) return { ok: false, error: 'not_ready' };
    if (vaultCoverPrefetch.controller) {
      return { ok: false, error: 'already_running', ...vaultCoverPrefetch.status };
    }
    const db = resolveDb(chatId);
    if (!db) return { ok: false, error: 'not_ready' };

    const isShared = !isPersonalChatScope(chatId) && Number(chatId) !== Number(ctx.getActiveVaultChatId?.() ?? ctx.getChatId?.());
    const targets = collectVaultCoverTargets(db.getBrowseEntries?.('/') ?? db.getAll());
    const controller = new AbortController();
    vaultCoverPrefetch.controller = controller;
    vaultCoverPrefetch.status = {
      running: true,
      chatId: isShared ? effectiveChatId : null,
      total: targets.length,
      processed: 0,
      downloaded: 0,
      cached: 0,
      failed: 0,
      currentTitle: '',
      cancelled: false,
    };

    try {
      const summary = await coverSvc.prefetchCovers({
        items: targets,
        concurrency: 4,
        signal: controller.signal,
        isCached: (item) => Boolean(coverSvc.getCachedVaultCoverPath(effectiveChatId, item.messageId)),
        fetchItem: (item) =>
          coverSvc.getVaultCover({
            chatId: effectiveChatId,
            messageId: item.messageId,
            db,
            client: ctx.getClient?.() || null,
          }),
        onProgress: (snap) => {
          vaultCoverPrefetch.status = { ...snap, chatId: isShared ? effectiveChatId : null };
          safeBroadcast('vault:coverPrefetchProgress', vaultCoverPrefetch.status);
        },
      });
      if (summary.downloaded > 0) {
        if (isShared) broadcastSharedVaultsChanged();
        else broadcastVaultChanged();
      }
      return { ok: true, ...summary, chatId: isShared ? effectiveChatId : null };
    } finally {
      if (vaultCoverPrefetch.controller === controller) {
        vaultCoverPrefetch.controller = null;
      }
    }
  });

  function buildFiles(db, { trash = false, sortField = 'size', sortDirection = 'desc' }) {
    const { files, counts } = flatListing(db, trash);

    const direction = sortDirection === 'desc' ? -1 : 1;
    if (sortField === 'size') {
      files.sort((a, b) => ((a.size || 0) - (b.size || 0)) * direction);
    } else {
      const keyed = files.map((file) => ({
        file,
        key: sortField === 'mtime'
          ? (file.mtime instanceof Date ? file.mtime.getTime() : new Date(file.mtime || 0).getTime())
          : entryName(file),
      }));
      if (sortField === 'mtime') {
        keyed.sort((a, b) => (a.key - b.key) * direction);
      } else {
        const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
        keyed.sort((a, b) => collator.compare(a.key, b.key) * direction);
      }
      for (let i = 0; i < keyed.length; i += 1) {
        files[i] = keyed[i].file;
      }
    }

    return { folders: [], files, counts: { ...counts, folderCount: 0, fileCount: files.length } };
  }

  let activeScanAbortController = null;

  ipcMain.handle('vault:rescanHistory', async (_evt, { chatId } = {}) => {
    if (activeScanAbortController) {
      activeScanAbortController.abort();
      activeScanAbortController = null;
    }
    const abortController = new AbortController();
    activeScanAbortController = abortController;
    const signal = abortController.signal;

    // 1. Shared vault rescan if target chatId provided
    if (chatId != null && chatId !== '') {
      const targetChatId = Number(chatId);
      const sharedMgr = ctx.getSharedVaults?.();
      if (!sharedMgr) return { ok: false, error: 'not_ready' };
      try {
        const scanned = await sharedMgr.forceRescanVault(targetChatId, (n) => {
          safeBroadcast('vault:scanProgress', { chatId: targetChatId, scanned: n });
        }, { signal });
        broadcastSharedVaultsChanged();
        const fileCount = sharedMgr.getFiles(targetChatId, '/')?.length || 0;
        return { ok: true, scanned, fileCount, chatId: targetChatId };
      } catch (e) {
        if (e.name === 'AbortError' || signal.aborted) {
          broadcastSharedVaultsChanged();
          return { ok: false, aborted: true };
        }
        console.error('[vault:rescanHistory shared-vault error]', e);
        return { ok: false, error: String(e.message || e) };
      } finally {
        if (activeScanAbortController === abortController) {
          activeScanAbortController = null;
        }
      }
    }

    // 2. Personal vault rescan
    if (!ctx.isReady()) return { ok: false, error: 'not_ready' };
    const channel = ctx.getChannel?.();
    const myChatId = ctx.getChatId?.();
    const db = ctx.getDb?.();
    if (!channel || myChatId == null || !db) {
      return { ok: false, error: 'vault_unavailable' };
    }

    try {
      const scanned = await channel.scanHistory(
        Number(myChatId),
        (n) => {
          safeBroadcast('vault:scanProgress', { chatId: Number(myChatId), scanned: n });
        },
        { forceFull: true, signal }
      );
      broadcastVaultChanged();
      const fileCount = typeof db.countEntries === 'function'
        ? db.countEntries()
        : (typeof db.getAll === 'function'
          ? db.getAll().filter((e) => !e.path.endsWith('/') && !e.path.startsWith('/Rác/')).length
          : 0);
      return { ok: true, scanned, fileCount, chatId: Number(myChatId) };
    } catch (e) {
      if (e.name === 'AbortError' || signal.aborted) {
        broadcastVaultChanged();
        return { ok: false, aborted: true };
      }
      console.error('[vault:rescanHistory personal-vault error]', e);
      return { ok: false, error: String(e.message || e) };
    } finally {
      if (activeScanAbortController === abortController) {
        activeScanAbortController = null;
      }
    }
  });

  ipcMain.handle('vault:cancelRescan', () => {
    if (activeScanAbortController) {
      activeScanAbortController.abort();
      activeScanAbortController = null;
      return { ok: true };
    }
    return { ok: false };
  });
}

module.exports = { registerBrowseHandlers };
