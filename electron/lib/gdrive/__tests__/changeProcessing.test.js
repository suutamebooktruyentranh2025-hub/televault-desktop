const test = require('node:test');
const assert = require('node:assert/strict');
const { openIndexDb } = require('../../db/indexDb');
const { VaultService } = require('../../vault/vaultService');
const { GDriveSyncService } = require('../gdriveSyncService');
const { applyCachedChanges, bindDriveEntry } = require('../versionChanges');

const subs = [{ driveId: 'root', isFolder: true, enabled: true, drivePath: '/', vaultPath: '/Drive/' }];
function setup(t, count = 1) {
  const db = openIndexDb(':memory:');
  t.after(() => db.close());
  db.gdriveStateSet('cache_status', 'ready');
  db.gdriveSubscriptionAdd(subs[0]);
  const vault = { chatId: 10, db, async renameFile(id, path) {
    db.upsert({ ...db.getByMessageId(id), path });
    return true;
  } };
  for (let i = 1; i <= count; i++) {
    const path = '/Drive/' + i;
    db.upsert({ messageId: i, path, size: 10, sha256: 'hash', mtime: new Date(), tags: [] });
    db.gdriveManifestUpsert({ driveFileId: String(i), drivePath: String(i), vaultPath: path, sha256: 'hash', size: 10, md5: 'same', driveModifiedTime: 'now' });
    bindDriveEntry(vault, String(i), path, 'hash');
    db.gdriveCacheNodesUpsertBatch([{ id: String(i), name: String(i), drivePath: '/' + i, trashed: true }]);
  }
  return Object.assign(Object.create(GDriveSyncService.prototype), {
    db, vault, auth: { isConnected: () => true }, _awaitTelegramFloodClear: async () => {},
    api: { getFile: async id => ({ id, trashed: true }) },
  });
}

test('verify at most three cached trash records at once and never archive a restored file', async t => {
  const svc = setup(t, 7);
  let active = 0, peak = 0;
  svc.api.getFile = async id => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return { id, trashed: id !== '2' };
  };
  const events = [];
  await applyCachedChanges(svc, subs, null, (...args) => events.push(args));
  assert.equal(peak, 3);
  assert.deepEqual(svc.db.getAll().map(e => e.path), ['/Drive/2']);
  assert.ok(events.some(([, , , detail]) => detail?.operation === 'drive' && detail.fileName));
  assert.ok(events.some(([, , , detail]) => detail?.operation === 'archive'));
});

test('abort a stalled trash lookup without waiting for Drive', async t => {
  const svc = setup(t);
  const controller = new AbortController();
  let release, expired = false;
  svc.api.getFile = () => new Promise(resolve => {
    release = setTimeout(() => { expired = true; resolve(null); }, 1000);
    setImmediate(() => controller.abort());
  });
  await applyCachedChanges(svc, subs, controller.signal);
  assert.equal(expired, false);
  clearTimeout(release);
  assert.equal(svc.db.getAll().length, 1);
});

test('stop waits for an already issued edit and records only that edit', async t => {
  const svc = setup(t, 2);
  const rename = svc.vault.renameFile;
  let locked;
  svc.vault.renameFile = async (...args) => {
    svc.abortScan();
    locked = svc.isSyncing();
    return rename(...args);
  };
  await svc.scanNow();
  assert.equal(locked, true);
  assert.equal(svc.db.gdriveManifestAll().length, 1);
  assert.equal(svc.db.getAll().length, 1);
  assert.equal(svc.isSyncing(), false);
  assert.equal(svc.scanPhase, null);
});

test('a cancelled Telegram verification cannot send a late edit', async t => {
  const svc = setup(t);
  const controller = new AbortController();
  const vault = Object.assign(Object.create(VaultService.prototype), svc.vault, {
    verifyVersion: async () => controller.abort(),
    _editWithRecovery: async () => assert.fail('late edit'),
  });
  delete vault.renameFile;
  await assert.rejects(vault.renameFile(1, '/new', { vaultPath: '/Drive/1', sha256: 'hash', signal: controller.signal }), { name: 'AbortError' });
});

test('read deadline signals the underlying request and releases the caller', async () => {
  const { withReadDeadline } = require('../../readDeadline');
  let request;
  await assert.rejects(withReadDeadline(signal => {
    request = signal;
    return new Promise(() => {});
  }, null, 5), { name: 'TimeoutError' });
  assert.equal(request.aborted, true);
});

test('a lone slow Drive lookup reaches the renderer while the catalog is already usable', async t => {
  const svc = setup(t);
  const events = [];
  svc.onProgress = ({ scanPhase, scanInfo }) => {
    events.push([scanPhase, scanInfo.operation, scanInfo.fileName]);
  };
  svc.api.getFile = async () => {
    await new Promise(resolve => setTimeout(resolve, 350));
    return { id: '1', trashed: false };
  };
  svc.api.getChanges = async () => ({ newStartPageToken: 'next' });
  await svc.scanNow();
  assert.ok(events.findIndex(([phase]) => phase === 'reconciling') >= 0);
  assert.ok(events.some(([phase, op, name]) => phase === 'applying' && op === 'drive' && name === '1'));
});

test('cancelling message recovery prevents retry and local rename', async t => {
  const { db } = setup(t);
  const controller = new AbortController();
  let edits = 0;
  const vault = Object.assign(Object.create(VaultService.prototype), {
    db, chatId: 10, verifyVersion: async () => {},
    _syncEntryMetadata: async () => {
      if (++edits === 1) throw new Error('Message not found');
    },
    client: { invoke: async ({ _ }) => {
      if (_ === 'getMessage') {
        controller.abort();
        return { id: 1, chat_id: 10 };
      }
      return { can_be_edited: true };
    } },
  });
  await assert.rejects(vault.renameFile(1, '/new', { vaultPath: '/Drive/1', sha256: 'hash', signal: controller.signal }), { name: 'AbortError' });
  assert.equal(edits, 1);
  assert.equal(db.getAll()[0].path, '/Drive/1');
});

test('unverified trash never starts pending uploads or removes the original', async t => {
  const svc = setup(t);
  svc.db.gdriveSyncQueueAdd({ driveFileId: 'other', drivePath: '/other', vaultPath: '/Other/path', fileName: 'other', size: 222 });
  svc.api.getFile = async () => { throw new Error('offline'); };
  svc.api.getChanges = async () => ({ newStartPageToken: 'next' });
  let starts = 0;
  svc._startQueueWorker = () => starts++;
  await assert.rejects(svc.scanNow(), /drive_trash_unverified/);
  assert.equal(starts, 0);
  assert.equal(svc.db.getAll().length, 1);
  assert.ok(svc.db.gdriveManifestGet('1'));
});

test('scan prevents new workers and subscription or target changes during cleanup', async t => {
  const { registerGDriveHandlers } = require('../../ipc/gdriveHandlers');
  const svc = setup(t);
  svc.scanPhase = 'stopping';
  let starts = 0;
  svc._adjustWorkers = () => starts++;
  svc._startQueueWorker();
  assert.equal(starts, 0);
  const handlers = {};
  registerGDriveHandlers({ handle: (name, fn) => { handlers[name] = fn; } }, { getGDriveSyncService: () => svc });
  for (const key of ['removeSubscription', 'toggleSubscription', 'setSyncTarget', 'disconnect']) {
    assert.equal((await handlers['gdrive:' + key](null, { driveId: 'root' })).busy, true);
  }
  assert.equal(svc.db.gdriveSubscriptionsAll().length, 1);
});

test('a connection probe finishing mid-scan cannot release the active scan lock', async t => {
  const svc = setup(t);
  Object.assign(svc.auth, { clientId: true, clientSecret: true, refreshToken: true });
  svc.api.getAbout = async () => { throw new Error('offline'); };
  const probe = svc.checkConnection();
  svc.scanPhase = 'applying';
  svc._syncInProgress = true;
  svc.status = 'syncing';
  assert.equal((await probe).ok, false);
  assert.deepEqual([svc.scanPhase, svc.isSyncing(), svc.status], ['applying', true, 'syncing']);
});
