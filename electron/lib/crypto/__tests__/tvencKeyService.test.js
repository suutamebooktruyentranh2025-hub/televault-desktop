const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { encryptFile, readHeader } = require('../tvencFormat');
const { TvencKeyService, TvencWrongPassphraseError } = require('../tvencKeyService');

function makeMemoryStorage() {
  const map = new Map();
  return {
    map,
    get: (k) => (map.has(k) ? map.get(k) : null),
    set: (k, v) => map.set(k, String(v)),
    delete: (k) => map.delete(k),
  };
}

function makeFakeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(`enc:${s}`, 'utf8'),
    decryptString: (b) => b.toString('utf8').replace(/^enc:/, ''),
  };
}

describe('TvencKeyService', () => {
  it('derives deterministic per-chat master secrets', async () => {
    const storage = makeMemoryStorage();
    const svc = new TvencKeyService({ getStorage: () => storage, pbkdf2Iterations: 1000 });
    const a1 = await svc.deriveMasterSecret('secret-pass', -100111);
    const a2 = await svc.deriveMasterSecret('secret-pass', -100111);
    const b1 = await svc.deriveMasterSecret('secret-pass', -100222);
    assert.ok(a1.equals(a2));
    assert.equal(a1.equals(b1), false);
    assert.equal(a1.length, 32);
  });

  it('persists secrets when policy is never and keeps RAM-only for timed policies', async () => {
    const storage = makeMemoryStorage();
    const svc = new TvencKeyService({
      getStorage: () => storage,
      safeStorage: makeFakeSafeStorage(),
      pbkdf2Iterations: 1000,
      defaultPolicy: 'never',
    });
    assert.equal(svc.isUnlocked(), false);

    await svc.savePassphrase('my-pass', { primaryChatId: -1001 });
    assert.equal(svc.isUnlocked(), true);
    assert.equal(svc.hasSavedPassphrase(), true);

    // Switching to timed policy purges persisted secrets but keeps RAM session alive
    svc.setAutoLockPolicy('after_5m');
    assert.equal(svc.hasSavedPassphrase(), false);
    assert.equal(svc.isUnlocked(), true);

    // Locking session clears RAM
    svc.lockSession();
    assert.equal(svc.isUnlocked(), false);
  });

  it('unlocks header with right passphrase and rejects wrong passphrase', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvenc-key-test-'));
    try {
      const storage = makeMemoryStorage();
      let nowMs = 1000;
      const svc = new TvencKeyService({
        getStorage: () => storage,
        safeStorage: makeFakeSafeStorage(),
        pbkdf2Iterations: 1000,
        now: () => nowMs,
      });

      const src = path.join(dir, 'a.txt');
      const enc = path.join(dir, 'a.txt.tvenc');
      fs.writeFileSync(src, 'hello encrypted world');
      const master = await svc.deriveMasterSecret('correct-horse', -100555);
      await encryptFile({
        sourcePath: src,
        destPath: enc,
        originChatId: -100555,
        masterSecret: master,
        meta: { originalName: 'a.txt', mimeType: 'text/plain' },
      });
      const header = await readHeader(enc);

      await assert.rejects(
        () => svc.unlockHeaderWithPassphrase(header, 'wrong-pass'),
        TvencWrongPassphraseError,
      );

      const derived = await svc.unlockHeaderWithPassphrase(header, 'correct-horse', {
        rememberInKeychain: true,
        policyOverride: 'after_1m',
      });
      assert.equal(derived.aesKeyBytes.length, 32);
      assert.equal(svc.isUnlocked(), true);
      assert.equal(svc.getAutoLockPolicy(), 'after_1m');

      const autoResolved = await svc.tryResolveFileKeyForHeader(header);
      assert.ok(autoResolved);
      assert.ok(autoResolved.aesKeyBytes.equals(derived.aesKeyBytes));

      // Background timeout locks session
      svc.onAppBlurred();
      nowMs += 61 * 1000;
      assert.equal(svc.onAppFocused(), true);
      assert.equal(svc.isUnlocked(), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lockDevice clears persisted secrets and resetForAccountSwitch clears only RAM', async () => {
    const storage = makeMemoryStorage();
    const svc = new TvencKeyService({
      getStorage: () => storage,
      safeStorage: makeFakeSafeStorage(),
      pbkdf2Iterations: 1000,
      defaultPolicy: 'never',
    });
    await svc.savePassphrase('vault-pass', { primaryChatId: -1001 });
    assert.equal(svc.hasSavedPassphrase(), true);

    svc.resetForAccountSwitch();
    assert.equal(svc.hasSavedPassphrase(), true);

    svc.lockDevice();
    assert.equal(svc.hasSavedPassphrase(), false);
    assert.equal(svc.isUnlocked(), false);
  });

  it('invokes onLock callback when locking session or device', async () => {
    const storage = makeMemoryStorage();
    let lockCalls = 0;
    const svc = new TvencKeyService({
      getStorage: () => storage,
      safeStorage: makeFakeSafeStorage(),
      pbkdf2Iterations: 1000,
      onLock: () => { lockCalls += 1; },
    });
    await svc.savePassphrase('vault-pass', { primaryChatId: -1001 });
    svc.lockSession();
    assert.equal(lockCalls, 1);
    svc.lockDevice();
    assert.equal(lockCalls, 2);
  });

  it('defaults to after_5m RAM-only policy and starts locked', () => {
    const storage = makeMemoryStorage();
    const svc = new TvencKeyService({
      getStorage: () => storage,
      safeStorage: makeFakeSafeStorage(),
      pbkdf2Iterations: 1000,
    });
    assert.equal(svc.getAutoLockPolicy(), 'after_5m');
    assert.equal(svc.isUnlocked(), false);
    assert.equal(svc.hasSavedPassphrase(), false);
  });

  it('manual lockSession overrides saved passphrase even when policy is never', async () => {
    const storage = makeMemoryStorage();
    const svc = new TvencKeyService({
      getStorage: () => storage,
      safeStorage: makeFakeSafeStorage(),
      pbkdf2Iterations: 1000,
      defaultPolicy: 'never',
    });
    await svc.savePassphrase('vault-pass', { primaryChatId: -1001 });
    assert.equal(svc.isUnlocked(), true);
    assert.equal(svc.hasSavedPassphrase(), true);

    svc.lockSession();
    assert.equal(svc.isUnlocked(), false);
    assert.equal(svc.hasSavedPassphrase(), true);
    assert.equal(await svc.tryResolveMasterSecretForChat(-1001), null);

    await svc.savePassphrase('vault-pass', { primaryChatId: -1001 });
    assert.equal(svc.isUnlocked(), true);
    assert.ok(await svc.tryResolveMasterSecretForChat(-1001));
  });
});
