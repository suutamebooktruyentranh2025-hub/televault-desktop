const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { openIndexDb } = require('../../db/indexDb');
const { GDriveSyncService } = require('../gdriveSyncService');
const {
  getSharedGDriveDbPath,
  hasSharedGDriveData,
  migrateAccountGDriveToSharedDb,
  findActiveSharedGDriveVaultId,
} = require('../sharedGDriveStore');

describe('SharedGDriveStore & GDriveSyncService handoff', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-gdrive-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('migrateAccountGDriveToSharedDb copies tokens, manifest, queue (releasing running), cache nodes, and state without sync_target_chat_id', () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc1.db'));
    const sharedDb = openIndexDb(path.join(tmpDir, 'shared.db'));

    accDb.gdriveTokenSet('refresh_token', 'rt-1');
    accDb.gdriveTokenSet('email', 'user@gmail.com');
    accDb.gdriveSubscriptionAdd({ driveId: 'f1', drivePath: '/Comics', vaultPath: '/Comics', isFolder: true });
    accDb.gdriveManifestUpsert({
      driveFileId: 'd1',
      drivePath: '/Comics/01.cbz',
      vaultPath: '/Comics/01.cbz',
      md5: 'm1',
      sha256: 's1',
      size: 100,
      driveModifiedTime: '2026-01-01T00:00:00Z',
    });
    accDb.gdriveSyncQueueAdd({
      driveFileId: 'd2',
      fileName: '02.cbz',
      drivePath: '/Comics/02.cbz',
      vaultPath: '/Comics/02.cbz',
      size: 200,
      modifiedTime: '2026-01-01T00:00:00Z',
    });
    const claimed = accDb.gdriveSyncQueueClaimNext('worker-1');
    assert.equal(claimed.driveFileId, 'd2');

    accDb.gdriveCacheNodesUpsertBatch([{
      id: 'd2',
      parentId: 'f1',
      name: '02.cbz',
      mimeType: 'application/octet-stream',
      isFolder: false,
      size: 200,
      drivePath: '/Comics/02.cbz',
    }]);
    accDb.gdriveStateSet('sync_target_chat_id', '-100500');
    accDb.gdriveStateSet('conflict_policy', 'overwrite');

    assert.equal(hasSharedGDriveData(accDb), true);
    assert.equal(hasSharedGDriveData(sharedDb), false);

    migrateAccountGDriveToSharedDb(accDb, sharedDb);

    assert.equal(sharedDb.gdriveTokenGet('refresh_token'), 'rt-1');
    assert.equal(sharedDb.gdriveTokenGet('email'), 'user@gmail.com');
    assert.equal(sharedDb.gdriveSubscriptionsAll().length, 1);
    assert.equal(sharedDb.gdriveManifestAll().length, 1);
    assert.equal(sharedDb.gdriveCacheNodesCount(), 1);
    assert.equal(sharedDb.gdriveStateGet('conflict_policy'), 'overwrite');
    assert.equal(sharedDb.gdriveStateGet('sync_target_chat_id', ''), '');

    // Running row must be released back to queued for the next account
    const nextClaim = sharedDb.gdriveSyncQueueClaimNext('worker-2');
    assert.equal(nextClaim?.driveFileId, 'd2');

    accDb.close();
    sharedDb.close();
  });

  test('Account 2 auto-attaches to writable shared gdrive-sync.db and resumes queue after Account 1 switch', async () => {
    const acc1Dir = path.join(tmpDir, 'accounts', 'acc-1');
    const acc2Dir = path.join(tmpDir, 'accounts', 'acc-2');
    fs.mkdirSync(acc1Dir, { recursive: true });
    fs.mkdirSync(acc2Dir, { recursive: true });

    const acc1Db = openIndexDb(path.join(acc1Dir, 'index.db'));
    const sharedVaultObj = { chatId: -100500, db: { getAll: () => [] } };
    const personalVault1 = { chatId: 111, db: acc1Db };

    const svc1 = new GDriveSyncService({
      db: acc1Db,
      vault: personalVault1,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personalVault1,
      resolveVault: async (cid) => (String(cid) === '-100500' ? sharedVaultObj : personalVault1),
      canWriteVault: () => true,
      listWritableSharedVaultIds: () => [-100500],
    });

    await svc1.setSyncTargetChatId('-100500');
    svc1.db.gdriveTokenSet('refresh_token', 'shared-rt');
    svc1.db.gdriveManifestUpsert({
      driveFileId: 'd201',
      drivePath: '/Comics/201.cbz',
      vaultPath: '/Comics/201.cbz',
      sha256: 'sha201',
      size: 500,
      driveModifiedTime: '2026-01-01T00:00:00Z',
    });
    svc1.db.gdriveSyncQueueAdd({
      driveFileId: 'd202',
      fileName: '202.cbz',
      drivePath: '/Comics/202.cbz',
      vaultPath: '/Comics/202.cbz',
      size: 600,
      modifiedTime: '2026-01-01T00:00:00Z',
    });
    // Simulate active worker on Account 1 claiming d202 before Flood Wait switch
    const claimed1 = svc1.db.gdriveSyncQueueClaimNext('acc1-w1');
    assert.equal(claimed1?.driveFileId, 'd202');

    // Account 1 shuts down / switches
    svc1.dispose();
    acc1Db.close();

    assert.equal(fs.existsSync(getSharedGDriveDbPath(tmpDir, -100500)), true);
    assert.equal(findActiveSharedGDriveVaultId(tmpDir, [-100500]), -100500);

    // Account 2 boots with empty personal index.db
    const acc2Db = openIndexDb(path.join(acc2Dir, 'index.db'));
    const personalVault2 = { chatId: 222, db: acc2Db };
    const svc2 = new GDriveSyncService({
      db: acc2Db,
      vault: personalVault2,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personalVault2,
      resolveVault: async (cid) => (String(cid) === '-100500' ? sharedVaultObj : personalVault2),
      canWriteVault: () => true,
      listWritableSharedVaultIds: () => [-100500],
    });

    await svc2._applySavedSyncTarget();

    assert.equal(svc2.getSyncTargetChatId(), '-100500');
    assert.equal(svc2.getSnapshot().isSharedSyncStore, true);
    assert.equal(svc2.auth.isConnected(), true);
    assert.equal(svc2.db.gdriveManifestAll().length, 1);

    const claimed2 = svc2.db.gdriveSyncQueueClaimNext('acc2-w1');
    assert.equal(claimed2?.driveFileId, 'd202');

    svc2.dispose();
    acc2Db.close();
  });

  test('Read-only account is rejected from attaching to shared gdrive-sync.db', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'ro.db'));
    const personalVault = { chatId: 333, db: accDb };
    const svc = new GDriveSyncService({
      db: accDb,
      vault: personalVault,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personalVault,
      resolveVault: async () => ({ chatId: -100500, db: { getAll: () => [] } }),
      canWriteVault: () => false,
    });

    await assert.rejects(() => svc.setSyncTargetChatId('-100500'), /read-only/i);
    assert.equal(svc.getSyncTargetChatId(), '');
    assert.notEqual(svc._sharedDbChatId, '-100500');
    assert.equal(fs.existsSync(getSharedGDriveDbPath(tmpDir, -100500)), false);

    svc.dispose();
    accDb.close();
  });

  test('legacy state migrates once and cannot reconnect a disconnected Vault', async () => {
    const accountDb = openIndexDb(path.join(tmpDir, 'legacy.db'));
    const personal = { chatId: 111, db: accountDb };
    const shared = { chatId: 222, db: accountDb };
    accountDb.gdriveTokenSet('refresh_token', 'legacy-credential');
    accountDb.gdriveSubscriptionAdd({ driveId: 'folder', drivePath: '/Drive/', vaultPath: '/Personal/', isFolder: true });
    const svc = new GDriveSyncService({
      db: accountDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      resolveVault: async (chatId) => chatId ? shared : personal,
      getPersonalVault: () => personal,
    });
    svc._runPollSync = async () => {};
    try {
      await svc.waitForSyncTarget();
      assert.equal(svc.auth.isConnected(), true);
      assert.equal(svc.db.gdriveSubscriptionsAll().length, 1);
      svc.disconnect();
      await svc.setSyncTargetChatId('222');
      assert.equal(svc.auth.isConnected(), false);
      assert.equal(svc.db.gdriveSubscriptionsAll().length, 0);
      await svc.setSyncTargetChatId('');
      assert.equal(svc.auth.isConnected(), false);
      assert.equal(svc.db.gdriveSubscriptionsAll().length, 1);
    } finally {
      svc.dispose();
      accountDb.close();
    }
  });

  test('Drive poll for previous Vault cannot write the new Vault cursor', async () => {
    const accountDb = openIndexDb(path.join(tmpDir, 'account.db'));
    const personal = { chatId: 111, db: accountDb };
    const shared = { chatId: 222, db: accountDb };
    const svc = new GDriveSyncService({
      db: accountDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      resolveVault: async (chatId) => chatId ? shared : personal,
      getPersonalVault: () => personal,
    });
    svc.startPolling = async () => {};
    try {
      await svc.waitForSyncTarget();
      await svc.setSyncTargetChatId('222');
      svc.db.gdriveTokenSet('refresh_token', 'shared-credential');
      svc.db.gdriveStateSet('changes_page_token', 'shared-cursor');
      await svc.setSyncTargetChatId('');
      svc.db.gdriveTokenSet('refresh_token', 'personal-credential');
      let finishPoll;
      svc.api.getChanges = () => new Promise((resolve) => { finishPoll = resolve; });
      const poll = svc._runPollSync();
      await svc.setSyncTargetChatId('222');
      finishPoll({ newStartPageToken: 'personal-cursor' });
      await poll;
      assert.equal(svc.db.gdriveStateGet('changes_page_token'), 'shared-cursor');
    } finally {
      svc.dispose();
      accountDb.close();
    }
  });

  test('Creator (personal vault -100500, target "") and Admin (shared vault -100500, target "-100500") share the same gdrive-sync.db', async () => {
    const creatorDir = path.join(tmpDir, 'accounts', 'creator');
    const adminDir = path.join(tmpDir, 'accounts', 'admin');
    fs.mkdirSync(creatorDir, { recursive: true });
    fs.mkdirSync(adminDir, { recursive: true });

    const creatorDb = openIndexDb(path.join(creatorDir, 'index.db'));
    creatorDb.setVaultChatId(-100500);
    const creatorVault = { chatId: -100500, db: creatorDb };
    const sharedVaultObj = { chatId: -100500, db: { getAll: () => [] } };

    // Admin has been syncing to -100500 as a shared vault
    const adminDb = openIndexDb(path.join(adminDir, 'index.db'));
    adminDb.setVaultChatId(-100999);
    const adminPersonalVault = { chatId: -100999, db: adminDb };
    const adminSvc = new GDriveSyncService({
      db: adminDb,
      vault: adminPersonalVault,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => adminPersonalVault,
      resolveVault: async (cid) => (String(cid) === '-100500' ? sharedVaultObj : adminPersonalVault),
      canWriteVault: () => true,
      listWritableSharedVaultIds: () => [-100500],
    });
    await adminSvc.setSyncTargetChatId('-100500');
    adminSvc.db.gdriveSyncQueueAdd({
      driveFileId: 'q-shared-1',
      fileName: 'shared.cbz',
      drivePath: '/Comics/shared.cbz',
      vaultPath: '/Comics/shared.cbz',
      size: 400,
      modifiedTime: '2026-01-01T00:00:00Z',
    });
    adminSvc.dispose();
    adminDb.close();

    // Creator boots with personal target ('') whose chatId is -100500
    const creatorSvc = new GDriveSyncService({
      db: creatorDb,
      vault: creatorVault,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => creatorVault,
      resolveVault: async () => creatorVault,
      canWriteVault: () => true,
    });
    await creatorSvc._applySavedSyncTarget();

    assert.equal(creatorSvc.getSyncTargetChatId(), '');
    assert.equal(creatorSvc.getSnapshot().isSharedSyncStore, true);
    assert.equal(creatorSvc.db.gdriveSyncQueueCount(), 1);
    const next = creatorSvc.db.gdriveSyncQueueClaimNext('creator-w1');
    assert.equal(next?.driveFileId, 'q-shared-1');

    creatorSvc.dispose();
    creatorDb.close();
  });
});
