/**
 * Resolves a path inside public/ (copied next to index.html in dist/).
 * Safe for Vite dev, Vite production (base: './'), Electron file://, and Node tests.
 * @param {string} assetPath - e.g. "help/gdrive-connect-step1-api.svg"
 * @param {string} [baseUrl] - optional override for import.meta.env.BASE_URL
 */
export function publicAsset(assetPath, baseUrl) {
  const p = String(assetPath || '').replace(/^\/+/, '');
  let base =
    typeof baseUrl === 'string' && baseUrl.length > 0
      ? baseUrl
      : (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || './';
  if (!base.endsWith('/')) {
    base += '/';
  }
  return `${base}${p}`;
}
