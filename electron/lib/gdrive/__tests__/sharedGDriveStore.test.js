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
  hasGDriveAuthTokens,
  readVaultGDriveTokens,
  readVaultGDriveAuthSummary,
  writeTokensToDb,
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

  test('readVaultGDriveTokens & readVaultGDriveAuthSummary read per-vault tokens safely without creating DBs', () => {
    assert.deepEqual(readVaultGDriveAuthSummary(tmpDir, -100777), { connected: false, email: '' });
    assert.equal(readVaultGDriveTokens(tmpDir, -100777), null);
    assert.equal(fs.existsSync(getSharedGDriveDbPath(tmpDir, -100777)), false);

    const dbPath = getSharedGDriveDbPath(tmpDir, -100777);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = openIndexDb(dbPath);
    assert.equal(hasGDriveAuthTokens(db), false);
    writeTokensToDb({
      client_id: 'cid-1',
      client_secret: 'csec-1',
      refresh_token: 'rt-777',
      access_token: 'at-777',
      expiry: '999999',
      email: 'alice@gmail.com',
    }, db);
    assert.equal(hasGDriveAuthTokens(db), true);
    db.close();

    assert.deepEqual(readVaultGDriveAuthSummary(tmpDir, -100777), {
      connected: true,
      email: 'alice@gmail.com',
    });
    const tokens = readVaultGDriveTokens(tmpDir, -100777);
    assert.equal(tokens.refresh_token, 'rt-777');
    assert.equal(tokens.client_id, 'cid-1');
    assert.equal(tokens.email, 'alice@gmail.com');

    // Reject invalid / path-traversal vaultChatId values
    assert.equal(readVaultGDriveTokens(tmpDir, '../evil'), null);
    assert.equal(readVaultGDriveTokens(tmpDir, '0'), null);
    assert.equal(readVaultGDriveTokens(tmpDir, 'NaN'), null);
    assert.deepEqual(readVaultGDriveAuthSummary(tmpDir, '../evil'), { connected: false, email: '' });
  });

  test('switching target vault from a connected vault inherits OAuth tokens into a brand-new vault without copying subscriptions or queue', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc.db'));
    const personal = { chatId: 111, db: accDb };
    const shared = { chatId: -100222, db: { getAll: () => [] } };
    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async (cid) => (String(cid) === '-100222' ? shared : personal),
      canWriteVault: () => true,
    });
    svc.startPolling = async () => {};

    try {
      await svc.waitForSyncTarget();
      svc.db.gdriveTokenSet('client_id', 'cid-A');
      svc.db.gdriveTokenSet('client_secret', 'csec-A');
      svc.db.gdriveTokenSet('refresh_token', 'rt-A');
      svc.db.gdriveTokenSet('access_token', 'at-A');
      svc.db.gdriveTokenSet('email', 'userA@gmail.com');
      svc.db.gdriveSubscriptionAdd({ driveId: 'sub1', drivePath: '/Books', vaultPath: '/Books', isFolder: true });
      svc.db.gdriveSyncQueueAdd({
        driveFileId: 'q1',
        fileName: 'a.pdf',
        drivePath: '/Books/a.pdf',
        vaultPath: '/Books/a.pdf',
        size: 10,
        modifiedTime: '2026-01-01T00:00:00Z',
      });

      const res = await svc.setSyncTargetChatId('-100222');
      assert.equal(res.connected, true);
      assert.equal(res.reusedAuthEmail, 'userA@gmail.com');
      assert.equal(svc.auth.isConnected(), true);
      assert.equal(svc.auth.email, 'userA@gmail.com');
      assert.equal(svc.auth.refreshToken, 'rt-A');
      assert.equal(svc.auth.clientId, 'cid-A');
      // Per-vault sync data stays isolated
      assert.equal(svc.db.gdriveSubscriptionsAll().length, 0);
      assert.equal(svc.db.gdriveSyncQueueCount(), 0);
    } finally {
      svc.dispose();
      accDb.close();
    }
  });

  test('explicitly disconnected vault does NOT silently re-inherit tokens on switch, but supports 1-click reuseAuthSessionFromVault', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc2.db'));
    const personal = { chatId: 111, db: accDb };
    const shared = { chatId: -100333, db: { getAll: () => [] } };
    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async (cid) => (String(cid) === '-100333' ? shared : personal),
      canWriteVault: (cid) => String(cid) === '-100333',
    });
    svc.startPolling = async () => {};

    try {
      await svc.waitForSyncTarget();
      // Connect personal vault
      svc.db.gdriveTokenSet('client_id', 'cid-P');
      svc.db.gdriveTokenSet('client_secret', 'csec-P');
      svc.db.gdriveTokenSet('refresh_token', 'rt-P');
      svc.db.gdriveTokenSet('email', 'personal@gmail.com');

      // Switch to shared -> inherits personal session
      await svc.setSyncTargetChatId('-100333');
      assert.equal(svc.auth.isConnected(), true);

      // Explicitly disconnect shared vault only
      svc.disconnect();
      assert.equal(svc.auth.isConnected(), false);

      // Switch back to personal -> still connected
      await svc.setSyncTargetChatId('');
      assert.equal(svc.auth.isConnected(), true);
      assert.equal(svc.auth.email, 'personal@gmail.com');

      // Switch back to shared -> must stay disconnected because user explicitly disconnected it
      const switchRes = await svc.setSyncTargetChatId('-100333');
      assert.equal(switchRes.connected, false);
      assert.equal(switchRes.reusedAuthEmail, null);
      assert.equal(svc.auth.isConnected(), false);

      // Explicit 1-click reuse from personal vault ('') succeeds
      const reuseRes = await svc.reuseAuthSessionFromVault('');
      assert.equal(reuseRes.ok, true);
      assert.equal(reuseRes.email, 'personal@gmail.com');
      assert.equal(svc.auth.isConnected(), true);
      assert.equal(svc.auth.refreshToken, 'rt-P');

      // Rejects reusing from an unauthorized/read-only vault
      const denied = await svc.reuseAuthSessionFromVault('-100999');
      assert.equal(denied.ok, false);
      assert.match(String(denied.error), /read-only/i);
    } finally {
      svc.dispose();
      accDb.close();
    }
  });

  test('reuseAuthSessionFromVault clears stale subscriptions/manifest/cache when reusing a different Google account email', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc3.db'));
    const personal = { chatId: 111, db: accDb };
    const shared = { chatId: -100444, db: { getAll: () => [] } };
    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async (cid) => (String(cid) === '-100444' ? shared : personal),
      canWriteVault: () => true,
    });
    svc.startPolling = async () => {};

    try {
      await svc.waitForSyncTarget();
      // Personal vault connected as accountB
      svc.db.gdriveTokenSet('client_id', 'cid-B');
      svc.db.gdriveTokenSet('client_secret', 'csec-B');
      svc.db.gdriveTokenSet('refresh_token', 'rt-B');
      svc.db.gdriveTokenSet('email', 'accountB@gmail.com');

      // Prepare shared vault previously synced with accountA and disconnected
      await svc.setSyncTargetChatId('-100444');
      svc.db.gdriveStateSet('last_connected_email', 'accountA@gmail.com');
      svc.db.gdriveSubscriptionAdd({ driveId: 'old-sub', drivePath: '/Old', vaultPath: '/Old', isFolder: true });
      svc.db.gdriveManifestUpsert({
        driveFileId: 'old-file',
        drivePath: '/Old/a.txt',
        vaultPath: '/Old/a.txt',
        sha256: 's1',
        size: 10,
        driveModifiedTime: '2026-01-01T00:00:00Z',
      });
      svc.db.gdriveSyncQueueAdd({
        driveFileId: 'old-q1',
        fileName: 'old.txt',
        drivePath: '/Old/old.txt',
        vaultPath: '/Old/old.txt',
        size: 20,
        modifiedTime: '2026-01-01T00:00:00Z',
      });
      svc.db.gdriveSyncErrorAdd({
        driveFileId: 'old-e1',
        fileName: 'err.txt',
        drivePath: '/Old/err.txt',
        vaultPath: '/Old/err.txt',
        size: 30,
        modifiedTime: '2026-01-01T00:00:00Z',
        errorMessage: '404',
      });
      svc.db.gdriveStateSet('changes_page_token', 'cursor-accountA');
      svc.syncedCount = 5;
      svc.pendingCount = 2;
      svc.disconnect();
      // Re-seed queue/errors/cursor to verify cross-account cleanup clears them even if present
      svc.db.gdriveSyncQueueAdd({
        driveFileId: 'stale-q',
        fileName: 'stale.txt',
        drivePath: '/Old/stale.txt',
        vaultPath: '/Old/stale.txt',
        size: 20,
        modifiedTime: '2026-01-01T00:00:00Z',
      });
      svc.db.gdriveSyncErrorAdd({
        driveFileId: 'stale-e',
        fileName: 'stale-err.txt',
        drivePath: '/Old/stale-err.txt',
        vaultPath: '/Old/stale-err.txt',
        size: 20,
        modifiedTime: '2026-01-01T00:00:00Z',
        errorMessage: 'stale',
      });
      svc.db.gdriveStateSet('changes_page_token', 'stale-cursor-A');

      // Simulate an in-flight OAuth flow that must be cancelled on reuse
      let oauthCancelled = false;
      svc.auth._active_authorization = true;
      svc.auth.cancelAuthorization = () => {
        oauthCancelled = true;
        svc.auth._active_authorization = false;
      };
      const prevGen = svc._lifecycleGeneration;

      const res = await svc.reuseAuthSessionFromVault('');
      assert.equal(res.ok, true);
      assert.equal(res.email, 'accountB@gmail.com');
      assert.equal(oauthCancelled, true);
      assert.equal(svc._lifecycleGeneration, prevGen + 1);
      assert.equal(svc.db.gdriveSubscriptionsAll().length, 0);
      assert.equal(svc.db.gdriveManifestAll().length, 0);
      assert.equal(svc.db.gdriveSyncQueueCount(), 0);
      assert.equal(svc.db.gdriveSyncErrorsAll().length, 0);
      assert.equal(svc.db.gdriveStateGet('changes_page_token'), '');
      assert.equal(svc.syncedCount, 0);
      assert.equal(svc.pendingCount, 0);
      assert.equal(svc.db.gdriveStateGet('last_connected_email'), 'accountb@gmail.com');
    } finally {
      svc.dispose();
      accDb.close();
    }
  });

  test('reuseAuthSessionFromVault rejects writing when active target fell back or is read-only', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc4.db'));
    accDb.gdriveStateSet('sync_target_chat_id', '-100888');
    const personal = { chatId: 111, db: accDb };
    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async () => { throw new Error('offline'); },
      canWriteVault: () => false,
    });

    try {
      await svc.waitForSyncTarget();
      // Fell back to personal DB, while saved target is read-only -100888
      const res = await svc.reuseAuthSessionFromVault('');
      assert.equal(res.ok, false);
      assert.match(String(res.error), /read-only|unavailable/i);
    } finally {
      svc.dispose();
      accDb.close();
    }
  });
});
