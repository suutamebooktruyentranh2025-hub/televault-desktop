const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { deriveTvencFileKey, zeroize } = require('./tvencFormat');

const pbkdf2Async = promisify(crypto.pbkdf2);

const DEFAULT_PBKDF2_ITERATIONS = 600000;
const SCOPE_PREFIX = 'TeleVault-TVENC1-Scope:';
const SAFE_PREFIX = 'safe:';
const PLAIN_PREFIX = 'raw:';

const AUTO_LOCK_POLICIES = Object.freeze([
  'immediate',
  'after_1m',
  'after_5m',
  'after_15m',
  'after_30m',
  'never',
]);

const AUTO_LOCK_TIMEOUT_MS = Object.freeze({
  immediate: 0,
  after_1m: 60 * 1000,
  after_5m: 5 * 60 * 1000,
  after_15m: 15 * 60 * 1000,
  after_30m: 30 * 60 * 1000,
  never: null,
});

const KEY_PASSPHRASE = 'tvenc_passphrase_v1';
const KEY_CHAT_INDEX = 'tvenc_master_chats_v1';
const KEY_POLICY = 'tvenc_autolock_policy_v1';
const masterSecretKey = (chatId) => `tvenc_master_v1_${String(chatId)}`;

class TvencWrongPassphraseError extends Error {
  constructor() {
    super('Passphrase does not match TVENC1 header');
    this.name = 'TvencWrongPassphraseError';
  }
}

function normalizePolicy(raw, fallback = 'never') {
  if (typeof raw === 'string' && AUTO_LOCK_POLICIES.includes(raw)) {
    return raw;
  }
  return fallback;
}

function constantTimeEquals(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

class TvencKeyService {
  /**
   * @param {{
   *   getStorage: () => { get: (k: string) => string|null|undefined, set: (k: string, v: string) => void, delete: (k: string) => void } | null,
   *   safeStorage?: { isEncryptionAvailable?: () => boolean, encryptString?: (s: string) => Buffer, decryptString?: (b: Buffer) => string } | null,
   *   pbkdf2Iterations?: number,
   *   defaultPolicy?: string,
   *   now?: () => number,
   * }} opts
   */
  constructor({
    getStorage,
    safeStorage = null,
    pbkdf2Iterations = DEFAULT_PBKDF2_ITERATIONS,
    defaultPolicy = 'after_5m',
    now = () => Date.now(),
    onLock = null,
  }) {
    if (typeof getStorage !== 'function') {
      throw new TypeError('getStorage must be a function');
    }
    if (!Number.isInteger(pbkdf2Iterations) || pbkdf2Iterations < 1) {
      throw new RangeError('pbkdf2Iterations must be a positive integer');
    }
    this._getStorage = getStorage;
    this._safeStorage = safeStorage;
    this._pbkdf2Iterations = pbkdf2Iterations;
    this._defaultPolicy = normalizePolicy(defaultPolicy, 'never');
    this._now = now;
    this._onLock = typeof onLock === 'function' ? onLock : null;

    /** @type {Map<string, Buffer>} */
    this._masterSecretCache = new Map();
    /** @type {string|null} */
    this._ramPassphrase = null;
    /** @type {string|null} */
    this._cachedPolicy = null;
    /** @type {number|null} */
    this._backgroundedAt = null;
    this._manuallyLocked = false;
    this._lockEpoch = 0;
  }

  _storage() {
    return this._getStorage?.() || null;
  }

  _isSafeStorageAvailable() {
    try {
      return Boolean(this._safeStorage?.isEncryptionAvailable?.());
    } catch {
      return false;
    }
  }

  _protectSecret(plainStr) {
    if (this._isSafeStorageAvailable()) {
      const encrypted = this._safeStorage.encryptString(plainStr);
      return `${SAFE_PREFIX}${encrypted.toString('base64')}`;
    }
    return `${PLAIN_PREFIX}${Buffer.from(plainStr, 'utf8').toString('base64')}`;
  }

  _unprotectSecret(stored) {
    if (typeof stored !== 'string' || !stored) return null;
    try {
      if (stored.startsWith(SAFE_PREFIX)) {
        if (!this._isSafeStorageAvailable()) return null;
        const buf = Buffer.from(stored.slice(SAFE_PREFIX.length), 'base64');
        return this._safeStorage.decryptString(buf);
      }
      if (stored.startsWith(PLAIN_PREFIX)) {
        return Buffer.from(stored.slice(PLAIN_PREFIX.length), 'base64').toString('utf8');
      }
      return null;
    } catch {
      return null;
    }
  }

  _clearRamCache() {
    for (const buf of this._masterSecretCache.values()) {
      zeroize(buf);
    }
    this._masterSecretCache.clear();
  }

  _storeRamMaster(chatId, masterSecret) {
    const key = String(chatId);
    const existing = this._masterSecretCache.get(key);
    if (existing) zeroize(existing);
    this._masterSecretCache.set(key, Buffer.from(masterSecret));
  }

  _storeRamSession(passphrase, chatId, masterSecret) {
    this._ramPassphrase = passphrase;
    this._storeRamMaster(chatId, masterSecret);
    zeroize(masterSecret);
  }

  _readTrackedChatIds() {
    const storage = this._storage();
    if (!storage) return new Set();
    const raw = storage.get(KEY_CHAT_INDEX);
    if (!raw) return new Set();
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.map(String));
    } catch {
      /* ignore */
    }
    return new Set();
  }

  _writeTrackedChatIds(chatIds) {
    const storage = this._storage();
    if (!storage) return;
    storage.set(KEY_CHAT_INDEX, JSON.stringify([...chatIds]));
  }

  _deletePersistedSecrets() {
    const storage = this._storage();
    if (!storage) return;
    const chatIds = this._readTrackedChatIds();
    for (const key of this._masterSecretCache.keys()) chatIds.add(key);
    for (const chatId of chatIds) {
      storage.delete(masterSecretKey(chatId));
    }
    storage.delete(KEY_CHAT_INDEX);
    storage.delete(KEY_PASSPHRASE);
  }

  _readSavedPassphrase() {
    const storage = this._storage();
    if (!storage) return null;
    const raw = storage.get(KEY_PASSPHRASE);
    const plain = this._unprotectSecret(raw);
    return plain && plain.length > 0 ? plain : null;
  }

  _persistMasterSecret(chatId, masterSecret, epoch) {
    if (this._lockEpoch !== epoch) {
      zeroize(masterSecret);
      return;
    }
    const storage = this._storage();
    if (storage) {
      storage.set(masterSecretKey(chatId), this._protectSecret(masterSecret.toString('base64')));
      const tracked = this._readTrackedChatIds();
      tracked.add(String(chatId));
      this._writeTrackedChatIds(tracked);
    }
    this._storeRamMaster(chatId, masterSecret);
    zeroize(masterSecret);
  }

  _replacePersistedPassphrase({ passphrase, chatId, masterSecret, epoch }) {
    const storage = this._storage();
    const existingPassphrase = this._readSavedPassphrase();
    if (this._lockEpoch !== epoch) {
      zeroize(masterSecret);
      return;
    }
    if (existingPassphrase !== passphrase) {
      const staleChats = this._readTrackedChatIds();
      for (const key of this._masterSecretCache.keys()) staleChats.add(key);
      this._clearRamCache();
      if (storage) {
        for (const staleId of staleChats) {
          if (String(staleId) !== String(chatId)) {
            storage.delete(masterSecretKey(staleId));
          }
        }
        storage.set(KEY_PASSPHRASE, this._protectSecret(passphrase));
        storage.set(masterSecretKey(chatId), this._protectSecret(masterSecret.toString('base64')));
        this._writeTrackedChatIds(new Set([String(chatId)]));
      }
      this._storeRamMaster(chatId, masterSecret);
      zeroize(masterSecret);
      return;
    }
    this._persistMasterSecret(chatId, masterSecret, epoch);
  }

  _enforceBackgroundTimeoutIfNeeded() {
    if (this._backgroundedAt == null) return;
    const policy = this.getAutoLockPolicy();
    const timeout = AUTO_LOCK_TIMEOUT_MS[policy];
    if (timeout == null) {
      this._backgroundedAt = null;
      return;
    }
    if (this._now() - this._backgroundedAt >= timeout) {
      this.lockSession();
    }
  }

  getAutoLockPolicy() {
    if (this._cachedPolicy) return this._cachedPolicy;
    const storage = this._storage();
    const raw = storage?.get(KEY_POLICY) ?? null;
    const policy = normalizePolicy(raw, this._defaultPolicy);
    this._cachedPolicy = policy;
    return policy;
  }

  setAutoLockPolicy(policy) {
    const normalized = normalizePolicy(policy, null);
    if (!normalized) {
      throw new RangeError(`Invalid auto-lock policy: ${policy}`);
    }
    const epoch = this._lockEpoch;
    this._cachedPolicy = normalized;
    const storage = this._storage();
    storage?.set(KEY_POLICY, normalized);

    if (normalized !== 'never') {
      if (!this._ramPassphrase) {
        const existing = this._readSavedPassphrase();
        if (this._lockEpoch === epoch && existing) {
          this._ramPassphrase = existing;
        }
      }
      this._deletePersistedSecrets();
      return;
    }

    // policy === 'never': persist active RAM session if unlocked
    if (this._lockEpoch === epoch && this._ramPassphrase) {
      const first = this._masterSecretCache.entries().next();
      if (!first.done) {
        const [firstChatId, firstMaster] = first.value;
        this._replacePersistedPassphrase({
          passphrase: this._ramPassphrase,
          chatId: firstChatId,
          masterSecret: Buffer.from(firstMaster),
          epoch,
        });
      } else if (storage) {
        storage.set(KEY_PASSPHRASE, this._protectSecret(this._ramPassphrase));
      }
    }
    this._backgroundedAt = null;
  }

  hasSavedPassphrase() {
    return Boolean(this._readSavedPassphrase());
  }

  isUnlocked() {
    this._enforceBackgroundTimeoutIfNeeded();
    if (this._manuallyLocked) return false;
    if (this._ramPassphrase) return true;
    if (this._masterSecretCache.size > 0) return true;
    return this.hasSavedPassphrase();
  }

  getStatus() {
    return {
      unlocked: this.isUnlocked(),
      hasSavedPassphrase: this.hasSavedPassphrase(),
      policy: this.getAutoLockPolicy(),
      safeStorageAvailable: this._isSafeStorageAvailable(),
    };
  }

  lockSession() {
    this._lockEpoch += 1;
    this._manuallyLocked = true;
    this._ramPassphrase = null;
    this._backgroundedAt = null;
    this._clearRamCache();
    this._onLock?.();
  }

  lockDevice() {
    this.lockSession();
    this._deletePersistedSecrets();
  }

  resetForAccountSwitch() {
    this.lockSession();
    this._manuallyLocked = false;
    this._cachedPolicy = null;
  }

  onAppBlurred() {
    const policy = this.getAutoLockPolicy();
    const timeout = AUTO_LOCK_TIMEOUT_MS[policy];
    if (timeout == null) return;
    if (timeout === 0) {
      this.lockSession();
      return;
    }
    if (this._backgroundedAt == null) {
      this._backgroundedAt = this._now();
    }
  }

  onAppFocused() {
    const bgAt = this._backgroundedAt;
    this._backgroundedAt = null;
    if (bgAt == null) return false;
    const policy = this.getAutoLockPolicy();
    const timeout = AUTO_LOCK_TIMEOUT_MS[policy];
    if (timeout == null) return false;
    if (this._now() - bgAt >= timeout) {
      this.lockSession();
      return true;
    }
    return false;
  }

  async deriveMasterSecret(passphrase, originChatId) {
    const salt = crypto
      .createHash('sha256')
      .update(`${SCOPE_PREFIX}${String(originChatId)}`, 'utf8')
      .digest();
    const key = await pbkdf2Async(
      Buffer.from(String(passphrase), 'utf8'),
      salt,
      this._pbkdf2Iterations,
      32,
      'sha256',
    );
    return Buffer.from(key);
  }

  async deriveFileKeyFromMaster(masterSecret, fileSalt) {
    return deriveTvencFileKey(masterSecret, fileSalt);
  }

  async savePassphrase(passphrase, { primaryChatId }) {
    if (typeof passphrase !== 'string' || !passphrase) {
      throw new Error('Passphrase must not be empty');
    }
    const epoch = this._lockEpoch;
    const policy = this.getAutoLockPolicy();
    const masterSecret = await this.deriveMasterSecret(passphrase, primaryChatId);
    if (this._lockEpoch !== epoch) {
      zeroize(masterSecret);
      return;
    }
    if (policy !== 'never') {
      this._manuallyLocked = false;
      this._storeRamSession(passphrase, primaryChatId, masterSecret);
      this._deletePersistedSecrets();
      return;
    }
    this._manuallyLocked = false;
    this._replacePersistedPassphrase({
      passphrase,
      chatId: primaryChatId,
      masterSecret,
      epoch,
    });
  }

  async tryResolveMasterSecretForChat(originChatId) {
    this._enforceBackgroundTimeoutIfNeeded();
    if (this._manuallyLocked) return null;
    const epoch = this._lockEpoch;
    const key = String(originChatId);

    const ramMaster = this._masterSecretCache.get(key);
    if (ramMaster) return Buffer.from(ramMaster);

    if (this._ramPassphrase) {
      const derived = await this.deriveMasterSecret(this._ramPassphrase, originChatId);
      if (this._lockEpoch !== epoch) {
        zeroize(derived);
        return null;
      }
      this._storeRamMaster(originChatId, derived);
      return derived;
    }

    const storage = this._storage();
    const storedRaw = storage?.get(masterSecretKey(originChatId));
    const storedB64 = this._unprotectSecret(storedRaw);
    if (storedB64) {
      const decoded = Buffer.from(storedB64, 'base64');
      if (decoded.length === 32) {
        this._storeRamMaster(originChatId, decoded);
        return decoded;
      }
      zeroize(decoded);
    }

    const savedPassphrase = this._readSavedPassphrase();
    if (this._lockEpoch !== epoch || !savedPassphrase) return null;

    const derived = await this.deriveMasterSecret(savedPassphrase, originChatId);
    if (this._lockEpoch !== epoch) {
      zeroize(derived);
      return null;
    }
    this._persistMasterSecret(originChatId, Buffer.from(derived), epoch);
    if (this._lockEpoch !== epoch) {
      zeroize(derived);
      return null;
    }
    return derived;
  }

  async tryResolveFileKeyForHeader(header) {
    this._enforceBackgroundTimeoutIfNeeded();
    if (this._manuallyLocked) return null;
    const epoch = this._lockEpoch;
    const chatId = header.originChatId;
    const key = String(chatId);

    const ramMaster = this._masterSecretCache.get(key);
    if (ramMaster) {
      const derived = await this.deriveFileKeyFromMaster(ramMaster, header.fileSalt);
      if (this._lockEpoch !== epoch) {
        zeroize(derived.aesKeyBytes);
        return null;
      }
      if (constantTimeEquals(derived.verificationTag, header.keyVerificationTag)) {
        return derived;
      }
      zeroize(derived.aesKeyBytes);
    }

    if (this._ramPassphrase) {
      const master = await this.deriveMasterSecret(this._ramPassphrase, chatId);
      if (this._lockEpoch !== epoch) {
        zeroize(master);
        return null;
      }
      const derived = await this.deriveFileKeyFromMaster(master, header.fileSalt);
      if (this._lockEpoch === epoch && constantTimeEquals(derived.verificationTag, header.keyVerificationTag)) {
        this._storeRamMaster(chatId, master);
        zeroize(master);
        return derived;
      }
      zeroize(master);
      zeroize(derived.aesKeyBytes);
    }

    const storage = this._storage();
    const storedB64 = this._unprotectSecret(storage?.get(masterSecretKey(chatId)));
    if (storedB64) {
      const decoded = Buffer.from(storedB64, 'base64');
      if (decoded.length === 32) {
        const derived = await this.deriveFileKeyFromMaster(decoded, header.fileSalt);
        if (this._lockEpoch === epoch && constantTimeEquals(derived.verificationTag, header.keyVerificationTag)) {
          this._storeRamMaster(chatId, decoded);
          zeroize(decoded);
          return derived;
        }
        zeroize(derived.aesKeyBytes);
      }
      zeroize(decoded);
    }

    const savedPassphrase = this._readSavedPassphrase();
    if (this._lockEpoch !== epoch || !savedPassphrase) return null;

    const master = await this.deriveMasterSecret(savedPassphrase, chatId);
    if (this._lockEpoch !== epoch) {
      zeroize(master);
      return null;
    }
    const derived = await this.deriveFileKeyFromMaster(master, header.fileSalt);
    if (this._lockEpoch === epoch && constantTimeEquals(derived.verificationTag, header.keyVerificationTag)) {
      this._persistMasterSecret(chatId, master, epoch);
      return derived;
    }
    zeroize(master);
    zeroize(derived.aesKeyBytes);
    return null;
  }

  async unlockHeaderWithPassphrase(header, passphrase, { rememberInKeychain = true, policyOverride = null } = {}) {
    if (typeof passphrase !== 'string' || !passphrase) {
      throw new TvencWrongPassphraseError();
    }
    const epoch = this._lockEpoch;
    const masterSecret = await this.deriveMasterSecret(passphrase, header.originChatId);
    const derived = await this.deriveFileKeyFromMaster(masterSecret, header.fileSalt);

    if (!constantTimeEquals(derived.verificationTag, header.keyVerificationTag)) {
      zeroize(masterSecret);
      zeroize(derived.aesKeyBytes);
      throw new TvencWrongPassphraseError();
    }

    if (rememberInKeychain && this._lockEpoch === epoch) {
      const policy = policyOverride ? normalizePolicy(policyOverride, this.getAutoLockPolicy()) : this.getAutoLockPolicy();
      if (policyOverride) {
        this._cachedPolicy = policy;
        this._storage()?.set(KEY_POLICY, policy);
      }
      if (policy !== 'never') {
        this._manuallyLocked = false;
        this._storeRamSession(passphrase, header.originChatId, masterSecret);
        this._deletePersistedSecrets();
      } else {
        this._manuallyLocked = false;
        this._replacePersistedPassphrase({
          passphrase,
          chatId: header.originChatId,
          masterSecret,
          epoch,
        });
      }
    } else {
      zeroize(masterSecret);
    }

    return derived;
  }
}

module.exports = {
  AUTO_LOCK_POLICIES,
  AUTO_LOCK_TIMEOUT_MS,
  DEFAULT_PBKDF2_ITERATIONS,
  TvencWrongPassphraseError,
  TvencKeyService,
};
