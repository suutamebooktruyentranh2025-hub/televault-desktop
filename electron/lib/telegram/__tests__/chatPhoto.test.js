const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveChatPhotoPath } = require('../chatPhoto');

describe('resolveChatPhotoPath', () => {
  test('returns null when chat has no photo', async () => {
    const res = await resolveChatPhotoPath({ invoke: async () => ({}) }, { id: -1001, title: 'No Photo' });
    assert.equal(res, null);
  });

  test('returns existing local path without calling downloadFile', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-photo-'));
    const photoFile = path.join(tmp, 'avatar.jpg');
    fs.writeFileSync(photoFile, 'img');
    let invoked = false;
    try {
      const res = await resolveChatPhotoPath(
        { invoke: async () => { invoked = true; return {}; } },
        { photo: { small: { id: 7, local: { is_downloading_completed: true, path: photoFile } } } },
      );
      assert.equal(res, photoFile);
      assert.equal(invoked, false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('downloads photo via TDLib when not yet cached locally', async () => {
    let seenReq = null;
    const res = await resolveChatPhotoPath(
      {
        invoke: async (req) => {
          seenReq = req;
          return { local: { is_downloading_completed: true, path: '/tmp/downloaded.jpg' } };
        },
      },
      { photo: { small: { id: 42, local: { is_downloading_completed: false, path: '' } } } },
    );
    assert.deepEqual(seenReq, { _: 'downloadFile', file_id: 42, priority: 16, synchronous: true });
    assert.equal(res, '/tmp/downloaded.jpg');
  });

  test('returns null gracefully on download error or timeout', async () => {
    const errRes = await resolveChatPhotoPath(
      { invoke: async () => { throw new Error('network failed'); } },
      { photo: { small: { id: 99, local: { is_downloading_completed: false } } } },
    );
    assert.equal(errRes, null);

    const timeoutRes = await resolveChatPhotoPath(
      { invoke: () => new Promise(() => {}) },
      { photo: { small: { id: 100, local: { is_downloading_completed: false } } } },
      20,
    );
    assert.equal(timeoutRes, null);
  });
});
