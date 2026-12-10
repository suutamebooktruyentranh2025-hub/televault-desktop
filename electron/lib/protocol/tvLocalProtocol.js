const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

function safeRealpath(targetPath) {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function isPathInsideRoot(targetPath, rootPath) {
  const rel = path.relative(rootPath, targetPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolve and validate a `tv-local://` URL against a whitelist of allowed root directories.
 * Supports both `tv-local://file?path=<encoded>` and legacy `tv-local:///absolute/path`.
 *
 * @param {string} requestUrl
 * @param {string[]} allowedRoots
 * @returns {{ ok: true, filePath: string, fileUrl: string } | { ok: false, status: 400 | 403 }}
 */
function resolveTvLocalFilePath(requestUrl, allowedRoots = []) {
  if (typeof requestUrl !== 'string' || !requestUrl.startsWith('tv-local://')) {
    return { ok: false, status: 400 };
  }

  let rawPath = '';
  try {
    const parsed = new URL(requestUrl);
    if (parsed.searchParams.has('path')) {
      rawPath = parsed.searchParams.get('path') || '';
    } else {
      const remainder = requestUrl.slice('tv-local://'.length);
      rawPath = decodeURIComponent(remainder);
    }
  } catch {
    try {
      const remainder = requestUrl.slice('tv-local://'.length);
      rawPath = decodeURIComponent(remainder);
    } catch {
      return { ok: false, status: 400 };
    }
  }

  rawPath = String(rawPath || '').trim();
  if (!rawPath) {
    return { ok: false, status: 400 };
  }

  const resolvedTarget = safeRealpath(rawPath);
  const normalizedRoots = (Array.isArray(allowedRoots) ? allowedRoots : [])
    .filter((root) => typeof root === 'string' && root.trim().length > 0)
    .map((root) => safeRealpath(root));

  const allowed = normalizedRoots.some((root) => isPathInsideRoot(resolvedTarget, root));
  if (!allowed) {
    return { ok: false, status: 403 };
  }

  return {
    ok: true,
    filePath: resolvedTarget,
    fileUrl: pathToFileURL(resolvedTarget).href,
  };
}

module.exports = { resolveTvLocalFilePath };
