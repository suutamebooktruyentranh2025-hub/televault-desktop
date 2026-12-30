const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decodeCaption, entryDisplayName, isEncryptedEntry } = require('@televault/core');
const { openIndexDb } = require('../../db/indexDb');
const { TransferQueue } = require('../../transfer/transferQueue');
const { VaultService } = require('../vaultService');
const { readHeader, deriveTvencFileKey, decryptToFile } = require('../../crypto/tvencFormat');

describe('VaultService.enqueueEncryptedUpload', () => {
  it('encrypts to TVENC1, uploads with enc caption, persists enc in DB, and cleans up staging', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvenc-upload-test-'));
    const stagingDir = path.join(dir, 'staging');
    const db = openIndexDb(path.join(dir, 'index.db'));
    const queue = new TransferQueue({ maxConcurrent: 1 });
    let capturedDocPath = null;
    let capturedCaption = null;
    let capturedDisableContentType = null;
    let uploadedBytes = null;

    const fakeClient = {
      invoke: async (req) => {
        if (req._ === 'sendMessage') {
          capturedDocPath = req.input_message_content.document.document.path;
          capturedCaption = req.input_message_content.caption.text;
          capturedDisableContentType = req.input_message_content.document.disable_content_type_detection;
          uploadedBytes = fs.readFileSync(capturedDocPath);
          return { id: 999, message: { id: 999, content: { document: { document: { id: 77 } } } } };
        }
        return {};
      },
    };
    const fakeChannel = {
      markUploadPath: () => {},
      clearUploadPath: () => {},
      markUploadPending: () => {},
      clearUploadPending: () => {},
      tdFileIdFromMessage: () => 77,
      entryFromMessage: () => null,
    };
    const chatId = -100123456789;
    const vault = new VaultService({
      client: fakeClient,
      db,
      channel: fakeChannel,
      queue,
      chatId,
      onChange: () => {},
    });
    vault._awaitUploadComplete = async () => 501;

    try {
      const src = path.join(dir, 'holiday.mp4');
      const plain = crypto.randomBytes(2048);
      fs.writeFileSync(src, plain);
      const masterSecret = crypto.randomBytes(32);

      const { skipped, task, done } = await vault.enqueueEncryptedUpload(src, '/Videos/holiday.mp4', {
        masterSecret,
        chunkPlaintextSize: 1024,
        stagingDir,
      });
      assert.equal(skipped, false);
      assert.equal(task.destPath, '/Videos/holiday.mp4.tvenc');
      await done;

      // Staging file must be cleaned up
      assert.equal(fs.existsSync(capturedDocPath), false);
      assert.equal(capturedDisableContentType, true);

      // Caption must decode with enc metadata
      const decoded = decodeCaption(501, capturedCaption);
      assert.ok(decoded);
      assert.deepEqual(decoded.enc, { v: 1, origExt: 'mp4' });
      assert.equal(isEncryptedEntry(decoded), true);
      assert.equal(entryDisplayName(decoded), 'holiday.mp4');

      // DB must persist enc column
      const stored = db.getByMessageId(501);
      assert.ok(stored);
      assert.deepEqual(stored.enc, { v: 1, origExt: 'mp4' });
      assert.equal(stored.path, '/Videos/holiday.mp4.tvenc');

      // Uploaded bytes must be valid TVENC1 decrypting to exact plaintext
      const encCopy = path.join(dir, 'downloaded.tvenc');
      const decOut = path.join(dir, 'decrypted.mp4');
      fs.writeFileSync(encCopy, uploadedBytes);
      const header = await readHeader(encCopy);
      assert.equal(header.originChatId, chatId);
      const { aesKeyBytes } = await deriveTvencFileKey(masterSecret, header.fileSalt);
      const { meta } = await decryptToFile({ encryptedSourcePath: encCopy, plainDestPath: decOut, fileAesKey: aesKeyBytes });
      assert.equal(meta.originalName, 'holiday.mp4');
      assert.equal(meta.mimeType, 'video/mp4');
      assert.ok(fs.readFileSync(decOut).equals(plain));
    } finally {
      db.close?.();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
