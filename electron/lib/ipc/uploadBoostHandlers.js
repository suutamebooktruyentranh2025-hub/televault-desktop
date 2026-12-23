function registerUploadBoostHandlers(ipcMain, ctx) {
  function getStatePayload() {
    const config = ctx.accountRotationManager.getConfig();
    const activeAccountId = ctx.getActiveAccountId();
    const allAccounts = ctx.getAccounts();
    const targetChatId = ctx.getActiveSharedTargetChatId();
    const baseConcurrency = ctx.getBaseConcurrency();
    const health = ctx.healthMonitor.getSnapshot(Date.now(), baseConcurrency);
    const rotation = ctx.accountRotationManager.getStatus({
      allAccounts,
      activeAccountId,
      targetChatId,
    });
    const botPool = ctx.botUploadPool.getSnapshot();
    return {
      ok: true,
      config,
      health,
      rotation,
      botsEnabled: botPool.enabled,
      bots: botPool.bots,
      activeTargetChatId: targetChatId,
    };
  }

  ipcMain.handle('uploadBoost:getState', () => {
    try {
      return getStatePayload();
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('uploadBoost:setConfig', async (_evt, partial = {}) => {
    try {
      const updated = ctx.accountRotationManager.setConfig(partial);
      ctx.healthMonitor.updateConfig({
        smartPacingEnabled: updated.smartPacingEnabled,
        slowSpeedBps: updated.slowSpeedKbps * 1024,
      });
      if (typeof partial.botsEnabled === 'boolean') {
        ctx.botPoolStore.setEnabled(partial.botsEnabled);
        await ctx.botUploadPool.syncClients();
      }
      ctx.onBoostChanged?.();
      return getStatePayload();
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('uploadBoost:clearAccountCooldown', (_evt, { accountId } = {}) => {
    try {
      if (accountId) ctx.accountRotationManager.clearCooldown(accountId);
      ctx.onBoostChanged?.();
      return getStatePayload();
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('uploadBoost:rotateNow', async () => {
    try {
      return await ctx.rotateAccountNow();
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('uploadBoost:addBot', async (_evt, { token, name } = {}) => {
    try {
      const added = ctx.botPoolStore.addBot({ token, name });
      if (ctx.botPoolStore.isEnabled()) {
        await ctx.botUploadPool.syncClients();
      }
      ctx.onBoostChanged?.();
      return { ok: true, bot: added, state: getStatePayload() };
    } catch (err) {
      const rawToken = String(token || '');
      const msg = rawToken
        ? String(err?.message || err).replaceAll(rawToken, '***')
        : String(err?.message || err);
      return { ok: false, error: msg };
    }
  });

  ipcMain.handle('uploadBoost:removeBot', async (_evt, { botId } = {}) => {
    try {
      await ctx.botUploadPool.stopWorker(botId);
      ctx.botPoolStore.removeBot(botId);
      ctx.onBoostChanged?.();
      return { ok: true, state: getStatePayload() };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('uploadBoost:toggleBot', async (_evt, { botId, enabled } = {}) => {
    try {
      ctx.botPoolStore.toggleBot(botId, enabled);
      await ctx.botUploadPool.syncClients();
      ctx.onBoostChanged?.();
      return { ok: true, state: getStatePayload() };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('uploadBoost:testBot', async (_evt, { botId, chatId } = {}) => {
    try {
      const target = chatId != null && chatId !== ''
        ? chatId
        : (ctx.getDefaultBotTestChatId?.() ?? ctx.getActiveSharedTargetChatId());
      const result = await ctx.botUploadPool.testBot(botId, target);
      ctx.onBoostChanged?.();
      return { ...result, state: getStatePayload() };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });
}

module.exports = { registerUploadBoostHandlers };
