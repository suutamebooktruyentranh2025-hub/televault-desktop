const fs = require('fs');
const path = require('path');
const { ensureTdlibConfigured } = require('./tdConfig');
const { extractTelegramUsername } = require('./telegramUserInfo');
const { isWritableSupergroupStatus } = require('../vault/sharedVaultPermissions');

const DAY_MS = 24 * 60 * 60 * 1000;
const SUPERGROUP_OFFSET = 1_000_000_000_000;
const BOT_AUTH_TIMEOUT_MS = 25_000;
const SLOW_BOT_MIN_BYTES = 5 * 1024 * 1024;
const SLOW_BOT_SPEED_BPS = 250 * 1024;
const SLOW_BOT_COOLDOWN_MS = 60_000;

/**
 * Convert a TDLib channel/supergroup chat_id (-100XXXXXXXXXX) into its numeric supergroup_id.
 * @param {number|string} chatId
 * @returns {number|null}
 */
function chatIdToSupergroupId(chatId) {
  const num = Number(chatId);
  if (!Number.isFinite(num) || num >= -SUPERGROUP_OFFSET) return null;
  const sgId = Math.abs(num) - SUPERGROUP_OFFSET;
  return Number.isSafeInteger(sgId) && sgId > 0 ? sgId : null;
}

function defaultCreateBotClient({ botId, apiId, apiHash, rootUserDataPath }) {
  ensureTdlibConfigured();
  const tdl = require('tdl');
  const tdDir = path.join(rootUserDataPath, 'bots', botId, 'td');
  const filesDir = path.join(tdDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  return tdl.createClient({
    apiId,
    apiHash,
    databaseDirectory: tdDir,
    filesDirectory: filesDir,
    tdlibParameters: {
      use_message_database: false,
      use_chat_info_database: false,
      use_secret_chats: false,
      use_file_database: true,
      use_storage_optimizer: true,
      system_language_code: 'vi',
      application_version: '1.0.0',
      device_model: 'TeleVault Bot Worker',
      system_version: process.platform,
      api_id: apiId,
      api_hash: apiHash,
      database_directory: tdDir,
      files_directory: filesDir,
      use_test_dc: false,
    },
  });
}

class BotUploadPool {
  /**
   * @param {{
   *   store: import('./botPoolStore').BotPoolStore,
   *   rootUserDataPath: string,
   *   getApiCredentials: () => { apiId: number, apiHash: string } | null,
   *   createClient?: Function,
   *   now?: () => number,
   *   onChange?: () => void,
   * }} opts
   */
  constructor(opts) {
    this.store = opts.store;
    this.rootUserDataPath = opts.rootUserDataPath;
    this.getApiCredentials = opts.getApiCredentials || (() => null);
    this._createClient = opts.createClient || defaultCreateBotClient;
    this._now = opts.now || Date.now;
    this.onChange = opts.onChange || (() => {});

    /** @type {Map<string, {
     *   botId: string,
     *   client: any,
     *   ready: boolean,
     *   status: 'starting'|'ready'|'cooldown'|'error'|'stopped',
     *   lastError: string | null,
     *   cooldownUntil: number,
     *   activeUploads: number,
     *   inaccessibleChats: Set<number>,
     *   resolvedChats: Set<number>,
     *   uploadEvents: Array<{ ts: number, bytes: number }>,
     *   bootPromise: Promise<void> | null,
     * }>} */
    this._workers = new Map();
    this._rrCursor = 0;
    this._disposed = false;
  }

  isEnabled() {
    return this.store.isEnabled();
  }

  /**
   * True when the bot pool is enabled and at least one enabled bot can potentially
   * upload to `chatId` (either not booted yet, starting, or ready without cooldown).
   * @param {number|string} chatId
   */
  hasAvailableBot(chatId) {
    return this.getAvailableBotCount(chatId) > 0;
  }

  /**
   * Number of enabled bots that can potentially upload to `chatId`
   * (either not booted yet, starting, or ready without cooldown/access error).
   * @param {number|string} chatId
   * @returns {number}
   */
  getAvailableBotCount(chatId) {
    if (!this.isEnabled() || this._disposed) return 0;
    const numericId = Number(chatId);
    const hasChatId = chatId != null && chatId !== '' && Number.isFinite(numericId);
    const bots = this.store.getInternalBots().filter((b) => b.enabled !== false);
    if (bots.length === 0) return 0;
    const now = this._now();
    let count = 0;
    for (const bot of bots) {
      const worker = this._workers.get(bot.id);
      if (!worker) {
        count += 1;
        continue;
      }
      if (worker.status === 'error' || worker.status === 'stopped') continue;
      if (worker.cooldownUntil > now) continue;
      if (hasChatId && worker.inaccessibleChats.has(numericId)) continue;
      count += 1;
    }
    return count;
  }

  _pruneEvents(worker, now) {
    const cutoff = now - DAY_MS;
    while (worker.uploadEvents.length > 0 && worker.uploadEvents[0].ts < cutoff) {
      worker.uploadEvents.shift();
    }
  }

  _bytes24h(worker, now) {
    this._pruneEvents(worker, now);
    let total = 0;
    for (const ev of worker.uploadEvents) total += ev.bytes;
    return total;
  }

  async _bootWorker(bot) {
    if (this._disposed) return null;
    const existing = this._workers.get(bot.id);
    if (existing?.ready && existing.client) return existing;
    if (existing?.bootPromise) {
      await existing.bootPromise;
      return this._workers.get(bot.id) || null;
    }

    const creds = this.getApiCredentials();
    if (!creds?.apiId || !creds?.apiHash) {
      const errWorker = {
        botId: bot.id,
        client: null,
        ready: false,
        status: 'error',
        lastError: 'Telegram API credentials unavailable',
        cooldownUntil: 0,
        slowCooldownUntil: 0,
        ewmaSpeedBps: 0,
        activeUploads: 0,
        inaccessibleChats: new Set(),
        resolvedChats: new Set(),
        uploadEvents: [],
        bootPromise: null,
      };
      this._workers.set(bot.id, errWorker);
      return errWorker;
    }

    const worker = {
      botId: bot.id,
      client: null,
      ready: false,
      status: 'starting',
      lastError: null,
      cooldownUntil: 0,
      slowCooldownUntil: 0,
      ewmaSpeedBps: 0,
      activeUploads: 0,
      inaccessibleChats: new Set(),
      resolvedChats: new Set(),
      uploadEvents: existing?.uploadEvents || [],
      bootPromise: null,
    };
    this._workers.set(bot.id, worker);

    worker.bootPromise = (async () => {
      let client = null;
      try {
        client = this._createClient({
          botId: bot.id,
          token: bot.token,
          apiId: creds.apiId,
          apiHash: creds.apiHash,
          rootUserDataPath: this.rootUserDataPath,
        });
        worker.client = client;

        await this._authenticateBotClient(client, bot.token);
        const me = await client.invoke({ _: 'getMe' });
        const username = extractTelegramUsername(me);
        const name = [me?.first_name, me?.last_name].filter(Boolean).join(' ').trim();
        this.store.updateBotMeta(bot.id, {
          username,
          name: bot.name || name,
        });
        worker.ready = true;
        worker.status = 'ready';
        worker.lastError = null;
      } catch (err) {
        worker.ready = false;
        worker.status = 'error';
        // Never leak raw token in error string
        const safeMsg = String(err?.message || err).replaceAll(bot.token, '***');
        worker.lastError = safeMsg;
        if (client) {
          try { await client.close(); } catch { /* ignore */ }
        }
        worker.client = null;
      } finally {
        worker.bootPromise = null;
        this.onChange();
      }
    })();

    await worker.bootPromise;
    return worker;
  }

  _authenticateBotClient(client, token) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let tokenSent = false;

      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.off('update', onUpdate);
        if (err) reject(err);
        else resolve();
      };

      const timer = setTimeout(() => {
        finish(new Error('Bot authentication timed out'));
      }, BOT_AUTH_TIMEOUT_MS);

      const sendToken = () => {
        if (tokenSent) return;
        tokenSent = true;
        client.invoke({ _: 'checkAuthenticationBotToken', token }).catch((err) => {
          finish(err);
        });
      };

      const onUpdate = (u) => {
        if (u?._ !== 'updateAuthorizationState') return;
        const st = u.authorization_state?._;
        if (st === 'authorizationStateReady') {
          finish();
        } else if (st === 'authorizationStateWaitPhoneNumber') {
          sendToken();
        } else if (st === 'authorizationStateClosed' || st === 'authorizationStateClosing') {
          finish(new Error('Bot TDLib client closed before ready'));
        }
      };

      client.on('update', onUpdate);

      // Also probe current state in case update already fired before listener attached
      client.invoke({ _: 'getAuthorizationState' }).then((state) => {
        const st = state?._;
        if (st === 'authorizationStateReady') finish();
        else if (st === 'authorizationStateWaitPhoneNumber') sendToken();
      }).catch(() => {});
    });
  }

  async ensureChatResolved(worker, chatId) {
    const numericId = Number(chatId);
    if (!worker?.client || !Number.isFinite(numericId)) return false;
    if (worker.resolvedChats.has(numericId)) return true;
    try {
      await worker.client.invoke({ _: 'getChat', chat_id: numericId });
      worker.resolvedChats.add(numericId);
      return true;
    } catch {
      const sgId = chatIdToSupergroupId(numericId);
      if (sgId == null) return false;
      try {
        await worker.client.invoke({ _: 'createSupergroupChat', supergroup_id: sgId, force: false });
        await worker.client.invoke({ _: 'getChat', chat_id: numericId });
        worker.resolvedChats.add(numericId);
        return true;
      } catch {
        try {
          await worker.client.invoke({ _: 'getSupergroup', supergroup_id: sgId });
          await worker.client.invoke({ _: 'createSupergroupChat', supergroup_id: sgId, force: true });
          await worker.client.invoke({ _: 'getChat', chat_id: numericId });
          worker.resolvedChats.add(numericId);
          return true;
        } catch {
          return false;
        }
      }
    }
  }

  async syncClients() {
    if (this._disposed) return;
    const enabledPool = this.store.isEnabled();
    const bots = this.store.getInternalBots();
    const activeIds = new Set(enabledPool ? bots.filter((b) => b.enabled !== false).map((b) => b.id) : []);

    // Shut down removed or disabled workers
    for (const [botId, worker] of [...this._workers.entries()]) {
      if (!activeIds.has(botId)) {
        await this.stopWorker(botId);
      }
    }

    if (!enabledPool) {
      this.onChange();
      return;
    }

    await Promise.all(
      bots.filter((b) => activeIds.has(b.id)).map((b) => this._bootWorker(b)),
    );
    this.onChange();
  }

  async stopWorker(botId) {
    const worker = this._workers.get(botId);
    if (!worker) return;
    this._workers.delete(botId);
    worker.ready = false;
    worker.status = 'stopped';
    if (worker.client) {
      try {
        await worker.client.close();
      } catch {
        // ignore close errors
      }
      worker.client = null;
    }
    this.onChange();
  }

  /**
   * Lease the best eligible bot worker for uploading to a Shared Vault channel.
   * Returns null if pool is disabled or no healthy bot can upload to chatId.
   * @param {number} chatId
   * @param {{ excludeBotIds?: Set<string> }} [opts]
   */
  async acquireBot(chatId, { excludeBotIds = null } = {}) {
    if (!this.isEnabled() || this._disposed) return null;
    const numericId = Number(chatId);
    if (!Number.isFinite(numericId)) return null;

    const now = this._now();
    const bots = this.store.getInternalBots().filter((b) => b.enabled !== false);
    if (bots.length === 0) return null;

    // Kick off booting for any enabled, non-excluded bots not yet started
    // without blocking if an idle ready bot is already available.
    for (const bot of bots) {
      if (excludeBotIds?.has(bot.id)) continue;
      if (!this._workers.has(bot.id)) {
        void this._bootWorker(bot);
      }
    }

    const collectCandidates = () => {
      const ts = this._now();
      const list = [];
      for (let idx = 0; idx < bots.length; idx += 1) {
        const bot = bots[idx];
        if (excludeBotIds?.has(bot.id)) continue;
        const worker = this._workers.get(bot.id);
        if (!worker || !worker.ready || !worker.client) continue;
        if (worker.cooldownUntil > ts) continue;
        if (worker.inaccessibleChats.has(numericId)) continue;
        list.push({
          worker,
          activeUploads: worker.activeUploads,
          isSlow: (worker.slowCooldownUntil || 0) > ts,
          slowCooldownUntil: worker.slowCooldownUntil || 0,
          bytes24h: this._bytes24h(worker, ts),
          order: (idx - this._rrCursor + bots.length) % bots.length,
        });
      }
      return list;
    };

    const waitedPromises = new Set();
    let candidates = collectCandidates();
    while (!candidates.some((c) => c.activeUploads === 0 && !c.isSlow)) {
      const pendingBoots = [];
      for (const bot of bots) {
        if (excludeBotIds?.has(bot.id)) continue;
        const worker = this._workers.get(bot.id);
        if (worker?.bootPromise && !waitedPromises.has(worker.bootPromise)) {
          pendingBoots.push(worker.bootPromise);
        }
      }
      if (pendingBoots.length === 0) break;
      await Promise.race(
        pendingBoots.map((p) => p.then(
          () => { waitedPromises.add(p); },
          () => { waitedPromises.add(p); },
        )),
      );
      if (this._disposed) return null;
      candidates = collectCandidates();
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => (
      a.activeUploads - b.activeUploads
      || Number(a.isSlow) - Number(b.isSlow)
      || (a.isSlow && b.isSlow ? a.slowCooldownUntil - b.slowCooldownUntil : 0)
      || a.bytes24h - b.bytes24h
      || a.order - b.order
    ));

    const chosen = candidates[0].worker;
    this._rrCursor = (this._rrCursor + 1) % bots.length;
    chosen.activeUploads += 1;

    const resolved = await this.ensureChatResolved(chosen, numericId);
    if (!resolved) {
      chosen.activeUploads = Math.max(0, chosen.activeUploads - 1);
      chosen.inaccessibleChats.add(numericId);
      chosen.lastError = 'Bot cannot access this channel (add bot as channel Admin)';
      this.onChange();
      const nextExcluded = new Set(excludeBotIds || []);
      nextExcluded.add(chosen.botId);
      return this.acquireBot(numericId, { excludeBotIds: nextExcluded });
    }

    const pubBot = this.store.getPublicBots().find((b) => b.id === chosen.botId);
    const uploaderLabel = pubBot?.username
      ? `@${pubBot.username}`
      : (pubBot?.name || pubBot?.maskedToken || chosen.botId);

    let released = false;
    return {
      botId: chosen.botId,
      uploaderLabel,
      client: chosen.client,
      release: () => {
        if (released) return;
        released = true;
        chosen.activeUploads = Math.max(0, chosen.activeUploads - 1);
        this.onChange();
      },
      reportSuccess: (bytes = 0, speedBps = 0) => {
        const ts = this._now();
        const safeBytes = Number(bytes) || 0;
        const safeSpeed = Number(speedBps) || 0;
        if (safeBytes > 0) {
          chosen.uploadEvents.push({ ts, bytes: safeBytes });
          this._pruneEvents(chosen, ts);
        }
        if (safeSpeed > 0) {
          chosen.ewmaSpeedBps = chosen.ewmaSpeedBps > 0
            ? Math.round(chosen.ewmaSpeedBps * 0.6 + safeSpeed * 0.4)
            : Math.round(safeSpeed);
          if (safeBytes >= SLOW_BOT_MIN_BYTES && safeSpeed < SLOW_BOT_SPEED_BPS) {
            chosen.slowCooldownUntil = ts + SLOW_BOT_COOLDOWN_MS;
          } else if (safeSpeed >= SLOW_BOT_SPEED_BPS) {
            chosen.slowCooldownUntil = 0;
          }
        }
        chosen.lastError = null;
        if (chosen.cooldownUntil <= ts) chosen.status = 'ready';
        this.onChange();
      },
      reportFlood: (waitSec = 30) => {
        const ts = this._now();
        const ms = (Math.max(1, Number(waitSec) || 30) + 5) * 1000;
        chosen.cooldownUntil = Math.max(chosen.cooldownUntil, ts + ms);
        chosen.status = 'cooldown';
        chosen.lastError = `FLOOD_WAIT_${Math.ceil(waitSec)}`;
        this.onChange();
      },
      reportInaccessible: (targetChatId, reason = 'CHAT_WRITE_FORBIDDEN') => {
        chosen.inaccessibleChats.add(Number(targetChatId));
        chosen.lastError = String(reason);
        this.onChange();
      },
    };
  }

  async testBot(botId, chatId = null) {
    const bot = this.store.getInternalBots().find((b) => b.id === botId);
    if (!bot) return { ok: false, error: 'Bot not found' };

    const wasRunning = this._workers.has(botId);
    const worker = await this._bootWorker(bot);
    if (!worker?.ready || !worker.client) {
      return { ok: false, error: worker?.lastError || 'Bot authentication failed' };
    }

    const pub = this.store.getPublicBots().find((b) => b.id === botId);
    let canPost = null;
    if (chatId != null && chatId !== '' && Number.isFinite(Number(chatId))) {
      const numericId = Number(chatId);
      const resolved = await this.ensureChatResolved(worker, numericId);
      if (!resolved) {
        canPost = false;
      } else {
        try {
          const sgId = chatIdToSupergroupId(numericId);
          if (sgId != null) {
            const sg = await worker.client.invoke({ _: 'getSupergroup', supergroup_id: sgId });
            canPost = isWritableSupergroupStatus(sg?.status);
          } else {
            canPost = true;
          }
        } catch {
          canPost = false;
        }
      }
      if (canPost) {
        worker.inaccessibleChats.delete(numericId);
        worker.lastError = null;
      }
    }

    if (!wasRunning && (!this.isEnabled() || bot.enabled === false)) {
      await this.stopWorker(botId);
    }

    return {
      ok: true,
      username: pub?.username || '',
      name: pub?.name || '',
      canPost,
    };
  }

  getSnapshot() {
    const now = this._now();
    return {
      enabled: this.store.isEnabled(),
      bots: this.store.getPublicBots().map((bot) => {
        const worker = this._workers.get(bot.id);
        const cooldownUntil = worker && worker.cooldownUntil > now ? worker.cooldownUntil : 0;
        let status = 'stopped';
        if (!bot.enabled || !this.store.isEnabled()) {
          status = 'disabled';
        } else if (worker) {
          if (cooldownUntil > 0) status = 'cooldown';
          else status = worker.status;
        }
        return {
          ...bot,
          status,
          cooldownUntil,
          cooldownRemainingSec: cooldownUntil ? Math.ceil((cooldownUntil - now) / 1000) : 0,
          activeUploads: worker?.activeUploads || 0,
          uploadedBytes24h: worker ? this._bytes24h(worker, now) : 0,
          lastError: worker?.lastError || null,
        };
      }),
    };
  }

  async dispose() {
    this._disposed = true;
    const ids = [...this._workers.keys()];
    await Promise.all(ids.map((id) => this.stopWorker(id)));
  }
}

module.exports = {
  BotUploadPool,
  chatIdToSupergroupId,
};
