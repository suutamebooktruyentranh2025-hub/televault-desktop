const { computeSyncActions } = require('./syncEngine');
const { pinned, parse } = require('../vault/versionArchive');

// Only infer a rename when exactly one disappearing and one new file share a hash.
function versionActions(vault, localFiles, remoteFiles, manifest, mode, trustedRoot, prefix) {
  const locals = new Map(localFiles.map(f => [f.relPath, f]));
  const remotes = new Map(remoteFiles.map(f => [f.relPath, f]));
  const previous = new Map(manifest.map(f => [f.relPath, f]));
  const additions = new Map();
  const missing = new Map();
  const handled = new Set();
  const actions = [];
  function unique(map, file) {
    map.set(file.sha256, map.has(file.sha256) ? null : file);
  }
  for (const file of localFiles) {
    if (!previous.has(file.relPath) && !remotes.has(file.relPath)) unique(additions, file);
  }
  for (const remote of remoteFiles) {
    const { relPath, sha256 } = remote;
    const local = locals.get(relPath);
    const prev = previous.get(relPath);
    if (pinned(vault, remote)) {
      handled.add(relPath);
      if (local && local.sha256 !== prev?.sha256 && local.sha256 !== sha256) {
        actions.push({ action: 'upload', relPath, sha256: local.sha256 });
      }
    } else if (!local && prev) {
      handled.add(relPath);
      if (trustedRoot && sha256 && sha256 === prev.sha256) unique(missing, remote);
    }
  }
  for (const remote of remoteFiles) {
    const { relPath, sha256 } = remote;
    if (locals.has(relPath) || !trustedRoot || !sha256 || previous.get(relPath)?.sha256 !== sha256 || pinned(vault, remote)) continue;
    const target = missing.get(sha256) && additions.get(sha256);
    if (target) handled.add(target.relPath);
    actions.push({ action: target ? 'rename' : 'archive', relPath, remote, target });
  }
  const diff = computeSyncActions({ localFiles, remoteFiles, manifest, mode });
  // A partial swap can leave only archived messages after a restart or reindex.
  let protectedPaths;
  for (const action of diff) {
    if (handled.has(action.relPath) || action.action === 'delete-remote') continue;
    if (action.action === 'delete-local') {
      const path = prefix + action.relPath;
      protectedPaths ??= new Set(vault.db.getArchivedEntries().map(row => parse(row.path)?.original));
      if (protectedPaths.has(path) || vault.db.getSetting('versionSwap:' + path)) continue;
    }
    actions.push(action);
  }
  return actions;
}

module.exports = { versionActions };
