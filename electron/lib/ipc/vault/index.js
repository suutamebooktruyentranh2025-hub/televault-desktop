const {
  safeSend,
  safeBroadcast,
  broadcastVaultChanged,
  broadcastTransfersChanged,
  broadcastSharedVaultsChanged,
  broadcastMoveProgress,
  broadcastTrashProgress,
  broadcastDeleteProgress,
} = require('./vaultShared');
const { registerBrowseHandlers } = require('./browseHandlers');
const { registerFileOpHandlers } = require('./fileOpHandlers');
const { registerDuplicateHandlers } = require('./duplicateHandlers');
const { registerTransferHandlers } = require('./transferHandlers');
const { registerSharedVaultHandlers } = require('./sharedVaultHandlers');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ getDb: () => unknown, getVault: () => unknown, getQueue: () => unknown, getChannel?: () => unknown, isReady: () => boolean, guardUpload?: (destPath: string) => Promise<boolean> }} ctx
 */
function registerVaultHandlers(ipcMain, ctx) {
  const guardUpload = ctx.guardUpload || (async () => true);

  function requireVault() {
    if (!ctx.isReady()) throw new Error('not_ready');
    const vault = ctx.getVault();
    if (!vault) throw new Error('vault_unavailable');
    return vault;
  }

  ipcMain.handle('vault:listOwned', () => {
    return {
      ok: true,
      vaults: ctx.listOwnedVaults?.() || [],
      activeChatId: ctx.getActiveVaultChatId?.() ?? null,
      syncTargetChatId: ctx.getSyncTargetChatId?.() ?? null,
    };
  });

  ipcMain.handle('vault:switchOwned', async (_evt, { chatId } = {}) => {
    try {
      if (!ctx.switchOwnedVault) return { ok: false, error: 'not_ready' };
      const vault = await ctx.switchOwnedVault(chatId);
      return { ok: true, vault, activeChatId: ctx.getActiveVaultChatId?.() ?? null };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('vault:createOwned', async (_evt, { title } = {}) => {
    try {
      if (!ctx.createOwnedVault) return { ok: false, error: 'not_ready' };
      const result = await ctx.createOwnedVault(title);
      return { ok: true, ...result };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  require('./versionHandlers').registerVersionHandlers(ipcMain, ctx, requireVault);
  registerBrowseHandlers(ipcMain, ctx);
  registerFileOpHandlers(ipcMain, ctx, requireVault);
  registerDuplicateHandlers(ipcMain, ctx);
  registerTransferHandlers(ipcMain, ctx, requireVault, guardUpload);
}

module.exports = {
  registerVaultHandlers,
  registerSharedVaultHandlers,
  safeSend,
  safeBroadcast,
  broadcastVaultChanged,
  broadcastTransfersChanged,
  broadcastSharedVaultsChanged,
  broadcastMoveProgress,
  broadcastTrashProgress,
  broadcastDeleteProgress,
};

