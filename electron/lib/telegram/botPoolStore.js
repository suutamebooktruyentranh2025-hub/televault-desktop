const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const BOT_TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{16,}$/;

function isValidBotToken(token) {
  return typeof token === 'string' && BOT_TOKEN_RE.test(token.trim());
}

function maskBotToken(token) {
  const raw = String(token || '').trim();
  const colonIdx = raw.indexOf(':');
  if (colonIdx <= 0) return '***';
  const idPart = raw.slice(0, colonIdx);
  const secretPart = raw.slice(colonIdx + 1);
  const tail = secretPart.length > 4 ? secretPart.slice(-4) : '';
  return `${idPart}:***${tail}`;
}

function toPublicBot(bot) {
  return {
    id: bot.id,
    name: bot.name || '',
    username: bot.username || '',
    maskedToken: maskBotToken(bot.token),
    enabled: bot.enabled !== false,
    addedAt: bot.addedAt || null,
  };
}

class BotPoolStore {
  constructor(rootUserDataPath) {
    this.rootUserDataPath = rootUserDataPath;
    this.filePath = path.join(rootUserDataPath, 'upload-bots.json');
    this.state = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          enabled: Boolean(parsed?.enabled),
          bots: Array.isArray(parsed?.bots) ? parsed.bots : [],
        };
      }
    } catch (err) {
      console.warn('[BotPoolStore] failed to load upload-bots.json:', err?.message || err);
    }
    return { enabled: false, bots: [] };
  }

  _save() {
    try {
      fs.mkdirSync(this.rootUserDataPath, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (err) {
      console.warn('[BotPoolStore] failed to save upload-bots.json:', err?.message || err);
    }
  }

  isEnabled() {
    return Boolean(this.state.enabled);
  }

  setEnabled(enabled) {
    this.state.enabled = Boolean(enabled);
    this._save();
    return this.state.enabled;
  }

  getPublicBots() {
    return this.state.bots.map(toPublicBot);
  }

  getBotToken(botId) {
    const match = this.state.bots.find((b) => b.id === botId);
    return match ? match.token : null;
  }

  getInternalBots() {
    return this.state.bots.map((b) => ({ ...b }));
  }

  addBot({ token, name = '' } = {}) {
    const trimmed = String(token || '').trim();
    if (!isValidBotToken(trimmed)) {
      throw new Error('Invalid Telegram bot token format');
    }
    if (this.state.bots.some((b) => b.token === trimmed)) {
      throw new Error('Bot token already exists in pool');
    }
    const bot = {
      id: randomUUID(),
      token: trimmed,
      name: String(name || '').trim(),
      username: '',
      enabled: true,
      addedAt: new Date().toISOString(),
    };
    this.state.bots.push(bot);
    this._save();
    return toPublicBot(bot);
  }

  updateBotMeta(botId, { name, username } = {}) {
    const bot = this.state.bots.find((b) => b.id === botId);
    if (!bot) return null;
    if (typeof name === 'string' && name.trim()) bot.name = name.trim();
    if (typeof username === 'string') bot.username = username.trim().replace(/^@+/, '');
    this._save();
    return toPublicBot(bot);
  }

  toggleBot(botId, enabled) {
    const bot = this.state.bots.find((b) => b.id === botId);
    if (!bot) return null;
    bot.enabled = Boolean(enabled);
    this._save();
    return toPublicBot(bot);
  }

  removeBot(botId) {
    const before = this.state.bots.length;
    this.state.bots = this.state.bots.filter((b) => b.id !== botId);
    if (this.state.bots.length === before) return false;
    this._save();
    return true;
  }
}

module.exports = {
  BotPoolStore,
  maskBotToken,
  isValidBotToken,
};
