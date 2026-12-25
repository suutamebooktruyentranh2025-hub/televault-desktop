const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openIndexDb } = require('../../db/indexDb');
const { GDriveSyncService } = require('../gdriveSyncService');
const { getSharedGDriveDbPath } = require('../sharedGDriveStore');
const { planRepairs } = require('../pathRepair');

describe('Vault ↔ GDrive sync data integrity & self-healing', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-sync-integrity-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('_requeueOrphanManifests refuses to wipe manifests when vault is misaligned, null, or empty', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc.db'));
    const vaultDb = openIndexDb(path.join(tmpDir, 'vault-100.db'));
    const personal = { chatId: 100, db: vaultDb };
    const shared = { chatId: -100500, db: openIndexDb(path.join(tmpDir, 'vault-500.db')) };

    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async (cid) => (String(cid) === '-100500' ? shared : personal),
      canWriteVault: () => true,
    });
    svc.startPolling = async () => {};

    try {
      await svc.waitForSyncTarget();
      await svc.setSyncTargetChatId('-100500');

      // Seed 25 manifests in -100500/gdrive-sync.db
      for (let i = 1; i <= 25; i++) {
        svc.db.gdriveManifestUpsert({
          driveFileId: `f-${i}`,
          drivePath: `/Books/Book ${i}.cbz`,
          vaultPath: `/GDrive/Books/Book ${i}.cbz`,
          md5: `md5-${i}`,
          sha256: `sha-${i}`,
          size: 1000 + i,
          driveModifiedTime: '2026-12-24T00:00:00Z',
        });
      }

      // Case 1: Empty vault DB (0 files) -> circuit breaker must NOT wipe 25 manifests
      assert.equal(svc._requeueOrphanManifests(), 0);
      assert.equal(svc.db.gdriveManifestAll().length, 25);
      assert.equal(svc.db.gdriveSyncQueueCount(), 0);

      // Case 2: Misaligned vault (chatId mismatch) -> must NOT wipe manifests
      svc.vault = personal; // chatId 100 != _sharedDbChatId '-100500'
      assert.equal(svc._isVaultAlignedWithActiveDb(), false);
      assert.equal(svc._vaultEntries(), null);
      assert.equal(svc._requeueOrphanManifests(), 0);
      assert.equal(svc.db.gdriveManifestAll().length, 25);

      // Case 3: Vault is null -> _vaultEntries() MUST NOT fall back to gdrive-sync.db.getAll()
      svc.vault = null;
      assert.equal(svc._vaultEntries(), null);
      assert.equal(svc._requeueOrphanManifests(), 0);
      assert.equal(svc.db.gdriveManifestAll().length, 25);

      // Case 4: Mass-wipe guard (>=20 manifests and >=80% missing) -> refuses silent wipe
      svc.vault = shared;
      shared.db.upsert({
        messageId: 1,
        path: '/GDrive/Books/Book 1.cbz',
        size: 1001,
        sha256: 'sha-1',
        mtime: new Date('2026-12-24T00:00:00Z'),
        tags: [],
      });
      assert.equal(svc._requeueOrphanManifests(), 0);
      assert.equal(svc.db.gdriveManifestAll().length, 25);

      // Case 5: Normal small orphan (e.g., 2 of 25 deleted on Telegram, < 80%) -> requeues ONLY those 2
      for (let i = 2; i <= 23; i++) {
        shared.db.upsert({
          messageId: i,
          path: `/GDrive/Books/Book ${i}.cbz`,
          size: 1000 + i,
          sha256: `sha-${i}`,
          mtime: new Date('2026-12-24T00:00:00Z'),
          tags: [],
        });
      }
      assert.equal(svc._requeueOrphanManifests(), 2);
      assert.equal(svc.db.gdriveManifestAll().length, 23);
      assert.equal(svc.db.gdriveSyncQueueCount(), 2);
    } finally {
      svc.dispose();
      accDb.close();
      vaultDb.close();
      shared.db.close();
    }
  });

  test('_requeueOrphanManifests normalizes NFC vs NFD paths so Vietnamese filenames are never falsely orphaned', () => {
    const sync_service = Object.create(GDriveSyncService.prototype);
    const nfdPath = '/GDrive/Hoa\u0300ng Tu\u031b\u0309 Hoa/Chap 1.cbz';
    const nfcPath = nfdPath.normalize('NFC');
    assert.notEqual(nfdPath, nfcPath);

    const deleted = [];
    sync_service.db = {
      gdriveManifestAll: () => [{
        driveFileId: 'vn-1',
        drivePath: 'Chap 1.cbz',
        vaultPath: nfdPath,
        md5: 'm1',
        sha256: 's1',
        size: 100,
        driveModifiedTime: '2026-12-24T00:00:00Z',
      }],
      gdriveManifestDelete: (id) => deleted.push(id),
      gdriveSyncQueueGetAll: () => [],
      gdriveSyncQueueAdd: () => {},
    };
    sync_service.vault = {
      chatId: 100,
      db: {
        getAll: () => [{ path: nfcPath, sha256: 's1', size: 100 }],
      },
    };

    assert.equal(sync_service._requeueOrphanManifests(), 0);
    assert.deepEqual(deleted, []);
  });

  test('_switchActiveDb rejects null nextVault and mismatched chatId', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc2.db'));
    const personal = { chatId: 111, db: accDb };
    const wrongVault = { chatId: 999, db: accDb };
    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async () => wrongVault,
      canWriteVault: () => true,
    });

    try {
      await svc.waitForSyncTarget();
      assert.throws(() => svc._switchActiveDb('', null), /unavailable/i);
      assert.throws(() => svc._switchActiveDb('-100500', wrongVault), /mismatch/i);
    } finally {
      svc.dispose();
      accDb.close();
    }
  });

  test('reconcileExistingVaultFiles handles subscription drivePath without leading slash, queue-only items, and auto-heals wiped manifest on attach', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc3.db'));
    const personal = { chatId: 111, db: openIndexDb(path.join(tmpDir, 'p111.db')) };
    const sharedVaultDb = openIndexDb(path.join(tmpDir, 's500.db'));
    const shared = { chatId: -100500, db: sharedVaultDb };

    // Populate Telegram vault index with 3 files (including one NFD path and one /Others/ file not in cache_nodes)
    sharedVaultDb.upsert({
      messageId: 1,
      path: '/GDrive/Danh sách 2025/Manga A/T01.cbz',
      size: 5000,
      sha256: 'sha-1',
      mtime: new Date('2026-12-24T00:00:00Z'),
      tags: [],
    });
    sharedVaultDb.upsert({
      messageId: 2,
      path: '/GDrive/Danh sách 2025/Hoàng Tử Hoa/T02.cbz'.normalize('NFC'),
      size: 6000,
      sha256: 'sha-2',
      mtime: new Date('2026-12-24T00:00:00Z'),
      tags: [],
    });
    sharedVaultDb.upsert({
      messageId: 3,
      path: '/Others/Old Series/T03.cbz',
      size: 7000,
      sha256: 'sha-3',
      mtime: new Date('2026-12-24T00:00:00Z'),
      tags: [],
    });

    // Pre-seed -100500/gdrive-sync.db in the exact broken state H Ng hit: manifest = 0, queue = 3, cache = 2
    const gdriveDbPath = getSharedGDriveDbPath(tmpDir, -100500);
    fs.mkdirSync(path.dirname(gdriveDbPath), { recursive: true });
    const gDb = openIndexDb(gdriveDbPath);
    gDb.gdriveTokenSet('refresh_token', 'rt-shared');
    gDb.gdriveTokenSet('email', 'user@gmail.com');
    gDb.gdriveStateSet('is_paused', '1');
    // Subscription drivePath WITHOUT leading slash (real production format!)
    gDb.gdriveSubscriptionAdd({
      driveId: 'sub-2025',
      drivePath: 'Danh sách 2025',
      vaultPath: '/GDrive/Danh sách 2025/',
      isFolder: true,
    });
    gDb.gdriveCacheNodesUpsertBatch([
      {
        id: 'd-1',
        parentId: 'sub-2025',
        name: 'T01.cbz',
        mimeType: 'application/octet-stream',
        isFolder: false,
        size: 5000,
        md5Checksum: 'md5-1',
        modifiedTime: '2026-12-24T00:00:00Z',
        drivePath: '/Danh sách 2025/Manga A/T01.cbz',
      },
      {
        id: 'd-2',
        parentId: 'sub-2025',
        name: 'T02.cbz',
        mimeType: 'application/octet-stream',
        isFolder: false,
        size: 6000,
        md5Checksum: 'md5-2',
        modifiedTime: '2026-12-24T00:00:00Z',
        drivePath: '/Danh sách 2025/Hoa\u0300ng Tu\u031b\u0309 Hoa/T02.cbz',
      },
    ]);
    gDb.gdriveSyncQueueAdd({
      driveFileId: 'd-1',
      fileName: 'T01.cbz',
      drivePath: '/Danh sách 2025/Manga A/T01.cbz',
      vaultPath: '/GDrive/Danh sách 2025/Manga A/T01.cbz',
      size: 5000,
      modifiedTime: '2026-12-24T00:00:00Z',
      md5Checksum: 'md5-1',
    });
    gDb.gdriveSyncQueueAdd({
      driveFileId: 'd-2',
      fileName: 'T02.cbz',
      drivePath: '/Danh sách 2025/Hoàng Tử Hoa/T02.cbz',
      vaultPath: '/GDrive/Danh sách 2025/Hoàng Tử Hoa/T02.cbz',
      size: 6000,
      modifiedTime: '2026-12-24T00:00:00Z',
      md5Checksum: 'md5-2',
    });
    // Queue item NOT present in gdrive_cache_nodes (like the 23 /Others/ files)
    gDb.gdriveSyncQueueAdd({
      driveFileId: 'd-3',
      fileName: 'T03.cbz',
      drivePath: '/T03.cbz',
      vaultPath: '/Others/Old Series/T03.cbz',
      size: 7000,
      modifiedTime: '2026-12-24T00:00:00Z',
      md5Checksum: 'md5-3',
    });
    gDb.close();

    // H Ng boots with saved sync_target_chat_id = -100500
    accDb.gdriveStateSet('sync_target_chat_id', '-100500');
    accDb.gdriveStateSet('sync_target_explicit', '1');

    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async (cid) => (String(cid) === '-100500' ? shared : personal),
      canWriteVault: () => true,
    });
    svc.startPolling = async () => {};

    try {
      await svc.waitForSyncTarget();
      // Auto self-healing must have reconciled all 3 files back into gdrive_manifest and cleared queue!
      assert.equal(svc.db.gdriveManifestAll().length, 3);
      assert.equal(svc.db.gdriveSyncQueueCount(), 0);
      assert.equal(svc.syncedCount, 3);
      assert.equal(svc.pendingCount, 0);
    } finally {
      svc.dispose();
      accDb.close();
      personal.db.close();
      sharedVaultDb.close();
    }
  });

  test('scanNow, _runPollSync, _syncFile, and planRepairs refuse to enqueue/crash when vault is misaligned or fails mass-orphan sanity', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc4.db'));
    const personal = { chatId: 111, db: openIndexDb(path.join(tmpDir, 'p111-4.db')) };
    const sharedVaultDb = openIndexDb(path.join(tmpDir, 's500-4.db'));
    const shared = { chatId: -100500, db: sharedVaultDb };

    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async (cid) => (String(cid) === '-100500' ? shared : personal),
      canWriteVault: () => true,
    });
    svc.startPolling = async () => {};
    svc.auth.getValidToken = async () => 'tok';
    svc.api.getAbout = async () => ({ user: { emailAddress: 'a@gmail.com' } });
    svc.api.getChanges = async () => ({
      changes: [{
        fileId: 'f-1',
        file: { id: 'f-1', name: 'Book 1.cbz', size: '1001', modifiedTime: '2026-12-25T00:00:00Z', parents: ['sub-1'] },
      }],
      newStartPageToken: 'tok-2',
    });

    try {
      await svc.waitForSyncTarget();
      await svc.setSyncTargetChatId('-100500');
      svc.db.gdriveTokenSet('refresh_token', 'rt');
      svc.db.gdriveSubscriptionAdd({ driveId: 'sub-1', drivePath: '/Books', vaultPath: '/GDrive/Books/', isFolder: true });
      for (let i = 1; i <= 25; i++) {
        svc.db.gdriveManifestUpsert({
          driveFileId: `f-${i}`,
          drivePath: `/Books/Book ${i}.cbz`,
          vaultPath: `/GDrive/Books/Book ${i}.cbz`,
          md5: `m-${i}`,
          sha256: `s-${i}`,
          size: 1000 + i,
          driveModifiedTime: '2026-12-24T00:00:00Z',
        });
      }

      // Empty vault DB with 25 manifests -> scanNow must abort instead of enqueuing 25 files!
      await assert.rejects(() => svc.scanNow({ forceIndex: false }), /Quét lại Televault|chênh lệch/i);
      assert.equal(svc.db.gdriveSyncQueueCount(), 0);
      assert.equal(svc.db.gdriveManifestAll().length, 25);

      // _runPollSync must also skip enqueuing when sanity fails
      await svc._runPollSync();
      assert.equal(svc.db.gdriveSyncQueueCount(), 0);

      // Misaligned vault -> planRepairs returns empty (no null TypeError) and _syncFile aborts cleanly
      svc.vault = personal;
      assert.deepEqual(planRepairs(svc), { items: [], total: 0 });
      await assert.rejects(
        () => svc._syncFile({
          driveFileId: 'f-1',
          fileName: 'Book 1.cbz',
          drivePath: 'Book 1.cbz',
          vaultPath: '/GDrive/Books/Book 1.cbz',
          size: 1001,
          modifiedTime: '2026-12-24T00:00:00Z',
        }),
        /abort/i,
      );
    } finally {
      svc.dispose();
      accDb.close();
      personal.db.close();
      sharedVaultDb.close();
    }
  });

  test('reconcileExistingVaultFiles avoids false cross-folder duplicate matches and handles sub.vaultPath without trailing slash', async () => {
    const accDb = openIndexDb(path.join(tmpDir, 'acc5.db'));
    const personal = { chatId: 111, db: openIndexDb(path.join(tmpDir, 'p111-5.db')) };
    const sharedVaultDb = openIndexDb(path.join(tmpDir, 's500-5.db'));
    const shared = { chatId: -100500, db: sharedVaultDb };

    // Two different books both have cover.jpg of identical size 4096, plus one synced BookA/cover.jpg
    sharedVaultDb.upsert({
      messageId: 10,
      path: '/GDrive/Books/BookA/cover.jpg',
      size: 4096,
      sha256: 'sha-a',
      mtime: new Date('2026-12-24T00:00:00Z'),
      tags: [],
    });
    sharedVaultDb.upsert({
      messageId: 11,
      path: '/GDrive/Books/BookB/cover.jpg',
      size: 4096,
      sha256: 'sha-b',
      mtime: new Date('2026-12-24T00:00:00Z'),
      tags: [],
    });

    const svc = new GDriveSyncService({
      db: accDb,
      vault: personal,
      rootUserDataPath: tmpDir,
      getPersonalVault: () => personal,
      resolveVault: async (cid) => (String(cid) === '-100500' ? shared : personal),
      canWriteVault: () => true,
    });
    svc.startPolling = async () => {};

    try {
      await svc.waitForSyncTarget();
      await svc.setSyncTargetChatId('-100500');
      // Subscription WITHOUT trailing slash on vaultPath
      svc.db.gdriveSubscriptionAdd({
        driveId: 'sub-books',
        drivePath: 'Books',
        vaultPath: '/GDrive/Books',
        isFolder: true,
      });
      // BookA is already in manifest
      svc.db.gdriveManifestUpsert({
        driveFileId: 'drive-a',
        drivePath: 'BookA/cover.jpg',
        vaultPath: '/GDrive/Books/BookA/cover.jpg',
        md5: 'm-a',
        sha256: 'sha-a',
        size: 4096,
        driveModifiedTime: '2026-12-24T00:00:00Z',
      });
      // Drive has BookB (matches vault) AND BookC (NOT uploaded yet, same name+size 4096)
      svc.db.gdriveCacheNodesUpsertBatch([
        {
          id: 'drive-b',
          parentId: 'sub-books',
          name: 'cover.jpg',
          mimeType: 'image/jpeg',
          isFolder: false,
          size: 4096,
          md5Checksum: 'm-b',
          modifiedTime: '2026-12-24T00:00:00Z',
          drivePath: '/Books/BookB/cover.jpg',
        },
        {
          id: 'drive-c',
          parentId: 'sub-books',
          name: 'cover.jpg',
          mimeType: 'image/jpeg',
          isFolder: false,
          size: 4096,
          md5Checksum: 'm-c',
          modifiedTime: '2026-12-24T00:00:00Z',
          drivePath: '/Books/BookC/cover.jpg',
        },
      ]);

      const res = svc.reconcileExistingVaultFiles();
      assert.equal(res.ok, true);
      // Only BookB matches; BookC must NOT steal BookA or BookB!
      assert.equal(res.matchedCount, 1);
      assert.ok(svc.db.gdriveManifestGet('drive-b'));
      assert.equal(svc.db.gdriveManifestGet('drive-b').vaultPath, '/GDrive/Books/BookB/cover.jpg');
      assert.equal(svc.db.gdriveManifestGet('drive-c'), null);
    } finally {
      svc.dispose();
      accDb.close();
      personal.db.close();
      sharedVaultDb.close();
    }
  });
});
