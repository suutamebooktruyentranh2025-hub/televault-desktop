const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { resolveTvLocalFilePath } = require('../tvLocalProtocol');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tv-proto-test-'));
}

test('resolves encoded query path with special characters inside allowed root', () => {
  const root = makeTempDir();
  const name = process.platform === 'win32' ? 'Tiếng Việt #1 &% test.png' : 'Tiếng Việt #1 ?% test.png';
  const specialFile = path.join(root, name);
  try {
    fs.writeFileSync(specialFile, 'png');
    const url = `tv-local://file?path=${encodeURIComponent(specialFile)}`;
    const res = resolveTvLocalFilePath(url, [root]);
    assert.equal(res.ok, true);
    assert.equal(res.filePath, fs.realpathSync(specialFile));
    assert.equal(res.fileUrl, pathToFileURL(fs.realpathSync(specialFile)).href);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('supports legacy tv-local:///path format inside allowed root', () => {
  const root = makeTempDir();
  const file = path.join(root, 'image.jpg');
  fs.writeFileSync(file, 'jpg');
  try {
    const url = `tv-local://${file}`;
    const res = resolveTvLocalFilePath(url, [root]);
    assert.equal(res.ok, true);
    assert.equal(res.filePath, fs.realpathSync(file));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects paths outside allowed roots and prefix collisions with 403', () => {
  const base = makeTempDir();
  const root = path.join(base, 'vault');
  const sibling = path.join(base, 'vault2');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(sibling, { recursive: true });
  const outsideFile = path.join(sibling, 'secret.png');
  fs.writeFileSync(outsideFile, 'secret');

  try {
    const res1 = resolveTvLocalFilePath(`tv-local://file?path=${encodeURIComponent(outsideFile)}`, [root]);
    assert.deepEqual(res1, { ok: false, status: 403 });

    const traversal = path.join(root, '..', 'vault2', 'secret.png');
    const res2 = resolveTvLocalFilePath(`tv-local://file?path=${encodeURIComponent(traversal)}`, [root]);
    assert.deepEqual(res2, { ok: false, status: 403 });

    const etcRes = resolveTvLocalFilePath(`tv-local://file?path=${encodeURIComponent('/etc/passwd')}`, [root]);
    assert.deepEqual(etcRes, { ok: false, status: 403 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('rejects a directory link escaping allowed root with 403', () => {
  const base = makeTempDir();
  const root = path.join(base, 'vault');
  const outside = path.join(base, 'outside');
  const linkPath = path.join(root, 'link');

  try {
    fs.mkdirSync(root);
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    // Windows junctions work without the symbolic link privilege.
    fs.symlinkSync(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    const linkedFile = path.join(linkPath, 'secret.txt');
    const res = resolveTvLocalFilePath(`tv-local://file?path=${encodeURIComponent(linkedFile)}`, [root]);
    assert.deepEqual(res, { ok: false, status: 403 });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('rejects empty or malformed URLs with 400', () => {
  assert.deepEqual(resolveTvLocalFilePath('', ['/tmp']), { ok: false, status: 400 });
  assert.deepEqual(resolveTvLocalFilePath('tv-local://file?path=', ['/tmp']), { ok: false, status: 400 });
  assert.deepEqual(resolveTvLocalFilePath('not a valid url', ['/tmp']), { ok: false, status: 400 });
});
