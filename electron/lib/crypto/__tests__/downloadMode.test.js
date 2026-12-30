const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { encryptFile } = require('../tvencFormat');
const { TvencKeyService } = require('../tvencKeyService');
const { maybeDecryptEncryptedFile } = require('../../ipc/cryptoHandlers');

function makeMemoryStorage() {
  const map = new Map();
  return {
    get: (k) => (map.has(k) ? map.get(k) : null),
    set: (k, v) => map.set(k, String(v)),
    delete: (k) => map.delete(k),
  };
}

describe('maybeDecryptEncryptedFile download mode', () => {
  it('returns raw .tvenc when locked with allowRawWhenLocked and decrypts when unlocked', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvenc-download-mode-'));
    try {
      const storage = makeMemoryStorage();
      const keyService = new TvencKeyService({
        getStorage: () => storage,
        pbkdf2Iterations: 1000,
      });
      const src = path.join(dir, 'clip.png');
      const enc = path.join(dir, 'clip.png.tvenc');
      const payload = Buffer.from('fake-png-binary-content-123456');
      fs.writeFileSync(src, payload);

      const chatId = -1004310533766;
      const master = await keyService.deriveMasterSecret('pass-123', chatId);
      await encryptFile({
        sourcePath: src,
        destPath: enc,
        originChatId: chatId,
        masterSecret: master,
        meta: { originalName: 'clip.png', mimeType: 'image/png' },
      });

      const entry = {
        messageId: 42,
        path: '/clip.png.tvenc',
        enc: { v: 1, origExt: 'png' },
      };

      // Default state is locked -> returns raw .tvenc
      assert.equal(keyService.isUnlocked(), false);
      const rawRes = await maybeDecryptEncryptedFile({
        entry,
        cachedLocalPath: enc,
        tvencKeyService: keyService,
        allowRawWhenLocked: true,
      });
      assert.equal(rawRes.ok, true);
      assert.equal(rawRes.rawEncrypted, true);
      assert.equal(rawRes.decryptedTemp, false);
      assert.equal(rawRes.localPath, enc);
      assert.equal(rawRes.displayName, 'clip.png.tvenc');

      // Unlock session -> decrypts to original plaintext
      await keyService.savePassphrase('pass-123', { primaryChatId: chatId });
      assert.equal(keyService.isUnlocked(), true);
      const decRes = await maybeDecryptEncryptedFile({
        entry,
        cachedLocalPath: enc,
        tvencKeyService: keyService,
        allowRawWhenLocked: true,
      });
      assert.equal(decRes.ok, true);
      assert.equal(decRes.rawEncrypted, false);
      assert.equal(decRes.decryptedTemp, true);
      assert.equal(decRes.displayName, 'clip.png');
      assert.ok(fs.readFileSync(decRes.localPath).equals(payload));
      fs.unlinkSync(decRes.localPath);

      // Manual lock -> back to raw .tvenc
      keyService.lockSession();
      const lockedAgainRes = await maybeDecryptEncryptedFile({
        entry,
        cachedLocalPath: enc,
        tvencKeyService: keyService,
        allowRawWhenLocked: true,
      });
      assert.equal(lockedAgainRes.ok, true);
      assert.equal(lockedAgainRes.rawEncrypted, true);
      assert.equal(lockedAgainRes.displayName, 'clip.png.tvenc');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
