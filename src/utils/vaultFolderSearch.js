function normalize(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
}

// vault.allFolders comes from listAllFolders, sorted and unique by full path.
export function searchFolderPage(paths, query, cursor = '') {
  // The vault has not finished loading, or its folder request failed.
  if (paths === undefined) return null;
  if (paths === null) return { ok: false };
  const text = normalize(query.trim());
  const folders = [];
  if (!text || text.includes('/')) return { ok: true, folders, nextCursor: null };
  const words = text.split(/[\s_.,:;+()\[\]{}\\-]+/).filter(Boolean);
  if (!words.length) words.push(text);

  for (const path of paths) {
    if (path === '/' || path <= cursor) continue;
    const name = path.slice(path.lastIndexOf('/', path.length - 2) + 1, -1);
    const key = normalize(name);
    if (!words.every(word => key.includes(word))) continue;
    if (folders.length === 100) return { ok: true, folders, nextCursor: folders.at(-1).path };
    folders.push({ name, path });
  }
  return { ok: true, folders, nextCursor: null };
}
