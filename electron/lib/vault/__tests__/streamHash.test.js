const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { sha256Stream } = require('../streamHash');

test('sha256Stream matches sync hash for small file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-hash-'));
  const filePath = path.join(tmpDir, 'test.bin');
  const content = Buffer.alloc(1024 * 1024, 0xab);
  fs.writeFileSync(filePath, content);
  const expected = crypto.createHash('sha256').update(content).digest('hex');
  const actual = await sha256Stream(filePath, {});
  assert.equal(actual, expected);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('sha256Stream reports progress', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-hash-'));
  const filePath = path.join(tmpDir, 'progress.bin');
  fs.writeFileSync(filePath, Buffer.alloc(256 * 1024, 0xcd));
  let lastFraction = 0;
  await sha256Stream(filePath, {
    onProgress: (fraction) => {
      lastFraction = fraction;
    },
  });
  assert.ok(lastFraction >= 0.99);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('sha256Stream with already-aborted signal followed by immediate unlink does not emit uncaught ENOENT', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-hash-abort-'));
  const filePath = path.join(tmpDir, 'aborted.bin');
  fs.writeFileSync(filePath, Buffer.alloc(64 * 1024, 0x11));

  const uncaught = [];
  const onUncaught = (err) => uncaught.push(err);
  process.on('uncaughtException', onUncaught);

  try {
    const controller = new AbortController();
    controller.abort();

    await assert.rejects(
      sha256Stream(filePath, { signal: controller.signal }),
      /Hash aborted/,
    );
    fs.unlinkSync(filePath);
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.deepEqual(uncaught, []);
  } finally {
    process.removeListener('uncaughtException', onUncaught);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sha256Stream aborted mid-open followed by immediate unlink does not emit uncaught ENOENT', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-hash-mid-abort-'));
  const filePath = path.join(tmpDir, 'mid-abort.bin');
  fs.writeFileSync(filePath, Buffer.alloc(64 * 1024, 0x22));

  const uncaught = [];
  const onUncaught = (err) => uncaught.push(err);
  process.on('uncaughtException', onUncaught);

  try {
    const controller = new AbortController();
    const pending = sha256Stream(filePath, { signal: controller.signal });
    controller.abort();

    await assert.rejects(pending, /Hash aborted/);
    fs.unlinkSync(filePath);
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.deepEqual(uncaught, []);
  } finally {
    process.removeListener('uncaughtException', onUncaught);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
