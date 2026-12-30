const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  generateRandomStem,
  generateRandomFileName,
  generateRandomVaultPath,
} = require('../src');

describe('randomFilename', () => {
  it('generateRandomStem produces lowercase alphanumeric string of requested length', () => {
    let idx = 0;
    const deterministic = (n) => Buffer.from(Array.from({ length: n }, () => idx++));
    const stem = generateRandomStem(12, deterministic);
    assert.equal(stem.length, 12);
    assert.match(stem, /^[a-z0-9]{12}$/);
  });

  it('generateRandomFileName preserves extension and omits for extensionless/dotfiles', () => {
    const fixed = (n) => Buffer.alloc(n, 0);
    assert.equal(generateRandomFileName('vacation.mp4', { stemLength: 6, randomBytesFn: fixed }), 'aaaaaa.mp4');
    assert.equal(generateRandomFileName('archive.tar.gz', { stemLength: 6, randomBytesFn: fixed }), 'aaaaaa.gz');
    assert.equal(generateRandomFileName('README', { stemLength: 6, randomBytesFn: fixed }), 'aaaaaa');
    assert.equal(generateRandomFileName('.gitignore', { stemLength: 6, randomBytesFn: fixed }), 'aaaaaa');
  });

  it('generateRandomVaultPath preserves folder and avoids collisions in usedPaths', () => {
    let call = 0;
    const seq = (n) => {
      const val = call < 2 ? 0 : 1; // First two calls collide on 'aaaaaa.mp4'
      call += 1;
      return Buffer.alloc(n, val);
    };
    const used = new Set();
    const p1 = generateRandomVaultPath('/Videos/holiday/clip.mp4', { stemLength: 6, randomBytesFn: seq, usedPaths: used });
    const p2 = generateRandomVaultPath('/Videos/holiday/clip2.mp4', { stemLength: 6, randomBytesFn: seq, usedPaths: used });
    assert.equal(p1, '/Videos/holiday/aaaaaa.mp4');
    assert.equal(p2, '/Videos/holiday/bbbbbb.mp4');
    assert.equal(used.size, 2);
  });

  it('generateRandomVaultPath normalizes root path and Windows slashes', () => {
    const fixed = (n) => Buffer.alloc(n, 2);
    assert.equal(generateRandomVaultPath('clip.mp4', { stemLength: 4, randomBytesFn: fixed }), '/cccc.mp4');
    assert.equal(generateRandomVaultPath('\\Movies\\a.mkv', { stemLength: 4, randomBytesFn: fixed }), '/Movies/cccc.mkv');
  });
});
