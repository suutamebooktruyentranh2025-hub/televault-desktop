function normalize(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
}

// vault.allFolders comes from listAllFolders, sorted and unique by full path.
export function searchFolderPage(paths, query, cursor = '', allowedFolders = null) {
  // The vault has not finished loading, or its folder request failed.
  if (paths === undefined) return null;
  if (paths === null) return { ok: false };
  const text = normalize(query.trim());
  const folders = [];
  if (!text || text.includes('/')) return { ok: true, folders, nextCursor: null };
  const words = text.split(/[\s_.,:;+()\[\]{}\\-]+/).filter(Boolean);
  if (!words.length) words.push(text);
  const allowedPrefixes = Array.isArray(allowedFolders) && allowedFolders.length > 0
    ? allowedFolders.map((fp) => {
        const norm = String(fp || '').normalize('NFC');
        return norm.endsWith('/') ? norm : `${norm}/`;
      }).filter((fp) => fp !== '/')
    : null;

  for (const path of paths) {
    if (path === '/' || path <= cursor) continue;
    if (allowedPrefixes) {
      const normPath = path.normalize('NFC');
      if (!allowedPrefixes.some((prefix) => normPath === prefix || normPath.startsWith(prefix))) {
        continue;
      }
    }
    const name = path.slice(path.lastIndexOf('/', path.length - 2) + 1, -1);
    const key = normalize(name);
    if (!words.every(word => key.includes(word))) continue;
    if (folders.length === 100) return { ok: true, folders, nextCursor: folders.at(-1).path };
    folders.push({ name, path });
  }
  return { ok: true, folders, nextCursor: null };
}
