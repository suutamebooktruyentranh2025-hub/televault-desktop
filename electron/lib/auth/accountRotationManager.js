const fs = require('fs');
const path = require('path');

const HOUR_MS = 60 * 60 * 1000;
const GB_BYTES = 1024 * 1024 * 1024;

const DEFAULT_CONFIG = {
  smartPacingEnabled: true,
  autoRotateEnabled: false,
  dailyBudgetGb: 150,
  slowSpeedKbps: 250,
  cooldownMinutes: 180,
};

function normalizeConfig(raw = {}) {
  const cfg = { ...DEFAULT_CONFIG };
  if (typeof raw.smartPacingEnabled === 'boolean') cfg.smartPacingEnabled = raw.smartPacingEnabled;
  if (typeof raw.autoRotateEnabled === 'boolean') cfg.autoRotateEnabled = raw.autoRotateEnabled;
  if (raw.dailyBudgetGb != null && Number.isFinite(Number(raw.dailyBudgetGb))) {
    cfg.dailyBudgetGb = Math.max(0, Math.round(Number(raw.dailyBudgetGb)));
  }
  if (raw.slowSpeedKbps != null && Number.isFinite(Number(raw.slowSpeedKbps)) && Number(raw.slowSpeedKbps) > 0) {
    cfg.slowSpeedKbps = Math.max(50, Math.round(Number(raw.slowSpeedKbps)));
  }
  if (raw.cooldownMinutes != null && Number.isFinite(Number(raw.cooldownMinutes)) && Number(raw.cooldownMinutes) > 0) {
    cfg.cooldownMinutes = Math.max(5, Math.round(Number(raw.cooldownMinutes)));
  }
  return cfg;
}

class AccountRotationManager {
  constructor(rootUserDataPath) {
    this.rootUserDataPath = rootUserDataPath;
    this.filePath = path.join(rootUserDataPath, 'upload-rotation.json');
    this.state = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          config: normalizeConfig(parsed?.config || parsed || {}),
          accounts: parsed?.accounts && typeof parsed.accounts === 'object' ? parsed.accounts : {},
        };
      }
    } catch (err) {
      console.warn('[AccountRotationManager] failed to load state:', err?.message || err);
    }
    return { config: { ...DEFAULT_CONFIG }, accounts: {} };
  }

  _save() {
    try {
      fs.mkdirSync(this.rootUserDataPath, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (err) {
      console.warn('[AccountRotationManager] failed to save state:', err?.message || err);
    }
  }

  _ensureAccount(accountId) {
    const id = String(accountId || '').trim();
    if (!id) return null;
    if (!this.state.accounts[id]) {
      this.state.accounts[id] = {
        buckets: [],
        cooldownUntil: 0,
        lastThrottleReason: null,
        writableVaultIds: [],
      };
    }
    return this.state.accounts[id];
  }

  _pruneBuckets(entry, now) {
    const minHour = Math.floor(now / HOUR_MS) - 23;
    if (!Array.isArray(entry.buckets)) {
      entry.buckets = [];
      return;
    }
    entry.buckets = entry.buckets.filter(
      (b) => b && Number.isFinite(Number(b.hour)) && Number(b.hour) >= minHour && Number(b.bytes) > 0,
    );
  }

  getConfig() {
    return { ...this.state.config };
  }

  setConfig(partial = {}) {
    this.state.config = normalizeConfig({ ...this.state.config, ...partial });
    this._save();
    return this.getConfig();
  }

  recordWritableVaults(accountId, chatIds) {
    const entry = this._ensureAccount(accountId);
    if (!entry) return;
    entry.writableVaultIds = [...new Set(
      (Array.isArray(chatIds) ? chatIds : [])
        .map(Number)
        .filter(Number.isFinite),
    )];
    this._save();
  }

  recordUploadedBytes(accountId, bytes, now = Date.now()) {
    const safeBytes = Math.max(0, Number(bytes) || 0);
    if (!safeBytes) return;
    const entry = this._ensureAccount(accountId);
    if (!entry) return;
    this._pruneBuckets(entry, now);
    const hour = Math.floor(now / HOUR_MS);
    const bucket = entry.buckets.find((b) => Number(b.hour) === hour);
    if (bucket) {
      bucket.bytes += safeBytes;
    } else {
      entry.buckets.push({ hour, bytes: safeBytes });
    }
    this._save();
  }

  getBytes24h(accountId, now = Date.now()) {
    const entry = this.state.accounts[String(accountId || '')];
    if (!entry) return 0;
    const minHour = Math.floor(now / HOUR_MS) - 23;
    let total = 0;
    for (const b of entry.buckets || []) {
      if (Number(b.hour) >= minHour && Number(b.bytes) > 0) {
        total += Number(b.bytes);
      }
    }
    return total;
  }

  markCooldown(accountId, { reason = 'throttle', cooldownMs = null, now = Date.now() } = {}) {
    const entry = this._ensureAccount(accountId);
    if (!entry) return 0;
    const duration = Number.isFinite(Number(cooldownMs)) && Number(cooldownMs) > 0
      ? Number(cooldownMs)
      : this.state.config.cooldownMinutes * 60 * 1000;
    entry.cooldownUntil = Math.max(entry.cooldownUntil || 0, now + duration);
    entry.lastThrottleReason = reason || null;
    this._save();
    return entry.cooldownUntil;
  }

  clearCooldown(accountId) {
    const entry = this.state.accounts[String(accountId || '')];
    if (!entry) return;
    entry.cooldownUntil = 0;
    entry.lastThrottleReason = null;
    this._save();
  }

  removeAccount(accountId) {
    const key = String(accountId || '');
    if (!key || !this.state.accounts[key]) return false;
    delete this.state.accounts[key];
    this._save();
    return true;
  }

  isInCooldown(accountId, now = Date.now()) {
    const entry = this.state.accounts[String(accountId || '')];
    return Boolean(entry && Number(entry.cooldownUntil) > now);
  }

  isOverBudget(accountId, now = Date.now()) {
    const budgetGb = Number(this.state.config.dailyBudgetGb) || 0;
    if (budgetGb <= 0) return false;
    return this.getBytes24h(accountId, now) >= budgetGb * GB_BYTES;
  }

  canWriteTarget(accountId, targetChatId) {
    const chatNum = Number(targetChatId);
    if (!Number.isFinite(chatNum) || !targetChatId) return false;
    const entry = this.state.accounts[String(accountId || '')];
    if (!entry || !Array.isArray(entry.writableVaultIds)) return false;
    return entry.writableVaultIds.some((id) => Number(id) === chatNum);
  }

  pickNextAccount({ activeAccountId, targetChatId, allAccountIds = [], now = Date.now() } = {}) {
    if (targetChatId == null || targetChatId === '') return null;
    const chatNum = Number(targetChatId);
    if (!Number.isFinite(chatNum)) return null;

    const candidates = [];
    for (const rawId of allAccountIds) {
      const id = String(rawId || '');
      if (!id || id === String(activeAccountId || '')) continue;
      if (!this.canWriteTarget(id, chatNum)) continue;
      if (this.isInCooldown(id, now)) continue;
      if (this.isOverBudget(id, now)) continue;
      candidates.push({ id, bytes24h: this.getBytes24h(id, now) });
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.bytes24h - b.bytes24h);
    return candidates[0].id;
  }

  getStatus({ allAccounts = [], activeAccountId = null, targetChatId = null, now = Date.now() } = {}) {
    const hasTarget = targetChatId != null && targetChatId !== '' && Number.isFinite(Number(targetChatId));
    return {
      config: this.getConfig(),
      targetChatId: hasTarget ? Number(targetChatId) : null,
      accounts: allAccounts.map((acc) => {
        const entry = this.state.accounts[String(acc.id)] || {};
        const cooldownUntil = Number(entry.cooldownUntil) > now ? Number(entry.cooldownUntil) : 0;
        const bytes24h = this.getBytes24h(acc.id, now);
        return {
          id: acc.id,
          name: acc.name || '',
          username: acc.username || '',
          isActive: acc.id === activeAccountId,
          bytes24h,
          overBudget: this.isOverBudget(acc.id, now),
          cooldownUntil,
          cooldownRemainingSec: cooldownUntil ? Math.ceil((cooldownUntil - now) / 1000) : 0,
          lastThrottleReason: cooldownUntil ? (entry.lastThrottleReason || null) : null,
          canWriteTarget: hasTarget ? this.canWriteTarget(acc.id, targetChatId) : false,
        };
      }),
    };
  }
}

module.exports = { AccountRotationManager, DEFAULT_CONFIG };
