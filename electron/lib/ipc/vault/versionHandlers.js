const { versions, restore, remove, parse } = require('../../vault/versionArchive');
const vaultShared = require('./vaultShared');

function registerVersionHandlers(ipcMain, ctx, requireVault) {
  let busy = false;
  ipcMain.handle('vault:versions', (_event, path) => {
    try {
      const vault = requireVault();
      const aliases = path
        ? JSON.parse(vault.db.getSetting('versionPaths:' + path, '[]')).filter(alias => alias !== path)
        : [];
      const paths = new Set([path, ...aliases]);
      const current = path && vault.db.getEntriesByPath(path)[0];
      const rows = versions(vault, path ? paths : null);
      return {
        ok: true, chatId: vault.chatId, rows, aliases,
        current: current && { size: current.size, mtime: current.mtime, sha256: current.sha256 },
      };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('vault:applyVersions', async (_event, { chatId, rows, action }) => {
    if (busy || ctx.versionBusy?.()) return { ok: false, busy: true };
    if (!['restore', 'remove'].includes(action) || !Array.isArray(rows) || !rows.length) return { ok: false };
    busy = true;
    let completed = 0;
    let vault;
    let release;
    try {
      vault = requireVault();
      if (!chatId || vault.chatId !== chatId) return { ok: false };
      const targets = rows.map(row => parse(row.path)?.original);
      if (targets.includes(undefined) || (action === 'restore' && new Set(targets).size !== rows.length)) {
        return { ok: false };
      }
      vault.versionOperation = new Promise(resolve => { release = resolve; });
      for (const row of rows) {
        if (requireVault() !== vault || ctx.versionBusy?.()) break;
        if (action === 'restore') await restore(vault, row);
        else await remove(vault, row);
        completed++;
      }
      return { ok: completed === rows.length, completed };
    } catch {
      return { ok: false, completed };
    } finally {
      if (release) {
        vault.versionOperation = null;
        release();
      }
      busy = false;
      if (completed > 0) vaultShared.broadcastVaultChanged();
    }
  });
}

module.exports = { registerVersionHandlers };
