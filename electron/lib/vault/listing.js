const fs = require('fs');
const {
  listFolder,
  sortFolderListing,
  buildFolderListingMetadata,
  entryName,
  entryDisplayName,
  isEncryptedEntry,
  isDir,
  effectiveTagsForPath,
  isInTrash,
  pathFromTrash,
} = require('@televault/core');

function serializeEntry(db, e, preloadedFolderTags = null) {
  const folderTags = preloadedFolderTags || db.folderTagsIndex();
  const tags = e.path.endsWith('/')
    ? e.tags || []
    : effectiveTagsForPath(e.path, folderTags);
  const inTrash = isInTrash(e.path);
  return {
    messageId: e.messageId,
    path: e.path,
    name: entryName(e),
    displayName: entryDisplayName(e),
    isEncrypted: isEncryptedEntry(e),
    enc: e.enc ?? null,
    size: e.size,
    sha256: e.sha256,
    mtime: e.mtime instanceof Date ? e.mtime.toISOString() : new Date(e.mtime).toISOString(),
    tags,
    localPath: e.localPath ?? null,
    isDir: isDir(e),
    originalPath: inTrash ? pathFromTrash(e.path) : null,
  };
}

// Keep sorted results in the main process. Only the requested rows cross IPC.
const listings = new WeakMap();
function readListing(db, scope, options, build) {
  const { page, targetPath, version, folder, trash, sortField, sortDirection } = options;
  const paged = Number.isSafeInteger(page) && page > 0;
  const revision = db.getBrowseVersion?.();
  const key = JSON.stringify([scope, folder, trash, sortField, sortDirection]);
  const token = paged && revision ? JSON.stringify([revision, key, page]) : revision;
  if (token && token === version && !targetPath) return { ok: true, unchanged: true };

  let cache = listings.get(db);
  if (paged && revision && cache?.revision !== revision) {
    cache = { revision, results: new Map() };
    listings.set(db, cache);
  }
  let result = paged && revision && cache.results.get(key);
  if (!result) {
    result = build();
    if (paged && revision) {
      if (cache.results.size >= 6) cache.results.delete(cache.results.keys().next().value);
      cache.results.set(key, result);
    }
  }

  const { folders, files, counts } = result;
  const total = folders.length + files.length;
  const size = 100;
  const pages = Math.max(1, Math.ceil(total / size));
  let current = paged ? Math.min(page, pages) : 1;
  if (paged && targetPath) {
    const normalized = targetPath.normalize('NFC').toLowerCase();
    const index = files.findIndex((file) => file.path.normalize('NFC').toLowerCase() === normalized);
    if (index >= 0) current = Math.floor((folders.length + index) / size) + 1;
  }
  const start = (current - 1) * size;
  const end = paged ? start + size : total;
  const pageFolders = folders.slice(start, end).map((folder) => {
    const cachedCover =
      folder.coverMessageId != null && typeof options.resolveCachedCover === 'function'
        ? options.resolveCachedCover(folder.coverMessageId)
        : null;
    let coverLocalPath = cachedCover || null;
    if (!coverLocalPath && options.chatId == null && folder.coverLocalPath) {
      coverLocalPath = fs.existsSync(folder.coverLocalPath) ? folder.coverLocalPath : null;
    }
    return {
      ...folder,
      coverMessageId: folder.coverMessageId ?? null,
      coverLocalPath,
      formats: Array.isArray(folder.formats) ? folder.formats : [],
    };
  });
  const pageFiles = files.slice(Math.max(0, start - folders.length), Math.max(0, end - folders.length));
  const folderTags = pageFiles.length ? db.folderTagsIndex() : null;
  return {
    ok: true,
    version: paged && revision ? JSON.stringify([revision, key, current]) : revision,
    folders: pageFolders,
    files: pageFiles.map((entry) => {
      const file = serializeEntry(db, entry, folderTags);
      const cachedThumb =
        typeof options.resolveCachedCover === 'function'
          ? options.resolveCachedCover(file.messageId)
          : null;
      if (options.chatId != null) {
        file.localPath = null;
        if (cachedThumb) file.thumbnailPath = cachedThumb;
      } else {
        if (cachedThumb) file.thumbnailPath = cachedThumb;
        if (file.localPath && !fs.existsSync(file.localPath)) {
          file.localPath = null;
        }
      }
      return file;
    }),
    counts,
    pagination: paged ? { page: current, pages, size, total } : null,
  };
}

function buildListing(db, { folder, sortField = 'name', sortDirection = 'asc' }) {
  const base = folder || '/';
  const all = db.getBrowseEntries?.(base) ?? db.getAll();
  const listing = listFolder(all, base);
  const { folderMetadataMap, currentCounts } = buildFolderListingMetadata(all, base, listing.folders);
  const sorted = sortFolderListing(listing, all, base, {
    field: sortField,
    direction: sortDirection,
    folderMetadataMap,
  });
  const folderItems = sorted.folders.map((name) => {
    const meta = folderMetadataMap.get(name) || {
      name,
      path: `${base}${name}/`,
      mtime: new Date(0),
      size: 0,
      fileCount: 0,
      folderCount: 0,
      totalFiles: 0,
      totalFolders: 0,
    };
    return {
      name: meta.name,
      path: meta.path,
      mtime: meta.mtime instanceof Date ? meta.mtime.toISOString() : new Date(meta.mtime).toISOString(),
      size: meta.size,
      fileCount: meta.fileCount,
      folderCount: meta.folderCount,
      totalFiles: meta.totalFiles,
      totalFolders: meta.totalFolders,
      coverMessageId: meta.coverMessageId ?? null,
      coverLocalPath: meta.coverLocalPath ?? null,
      formats: meta.formats || [],
    };
  });
  return { folders: folderItems, files: sorted.files, counts: currentCounts };
}

module.exports = { readListing, buildListing, serializeEntry };
