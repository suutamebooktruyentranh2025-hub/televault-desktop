const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openIndexDb } = require('../../db/indexDb');
const { getSharedGDriveDbPath } = require('../../gdrive/sharedGDriveStore');
const {
  sanitizeDbCopyForSafeBackup,
  copyDirectoryRecursiveAsync,
  createAppBackupArchive,
  restoreAppBackupArchive,
} = require('../appBackup');

function makeAccountFixture(root_dir) {
  const account_dir = path.join(root_dir, 'accounts', 'acc1');
  fs.mkdirSync(account_dir, { recursive: true });
  const db_path = path.join(account_dir, 'index.db');
  const db = openIndexDb(db_path);
  db.upsert({
    messageId: 1,
    path: '/GDrive/photo.jpg',
    size: 10,
    sha256: 'abc',
    mtime: new Date(),
    localPath: null,
  });
  db.gdriveManifestUpsert({
    driveFileId: 'drive1',
    drivePath: 'photo.jpg',
    vaultPath: '/GDrive/photo.jpg',
    md5: 'md5a',
    sha256: 'abc',
    size: 10,
    driveModifiedTime: 't1',
  });
  db.gdriveTokenSet('refresh_token', 'secret-refresh');
  db.gdriveTokenSet('access_token', 'secret-access');
  db.close();

  const td_dir = path.join(account_dir, 'td');
  fs.mkdirSync(td_dir, { recursive: true });
  fs.writeFileSync(path.join(td_dir, 'session.bin'), 'td-session');

  const api_path = path.join(root_dir, 'televault-tg-api-acc1.json');
  fs.writeFileSync(api_path, JSON.stringify({ apiId: 1, apiHash: 'hash' }));

  return { account_dir, db_path, api_path, root_dir };
}

test('backup restores per-Vault Drive progress and includes OAuth only with sessions', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-bak-vault-'));
  try {
    const fixture = makeAccountFixture(root);
    const chatId = '-100500';
    const sourcePath = getSharedGDriveDbPath(root, chatId);
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
    const db = openIndexDb(sourcePath);
    db.gdriveSyncQueueAdd({
      driveFileId: 'queued',
      fileName: 'file.txt',
      drivePath: '/file.txt',
      vaultPath: '/file.txt',
      size: 10,
      modifiedTime: '2026-01-01T00:00:00Z',
    });
    db.gdriveTokenSet('refresh_token', 'fixture-vault-token');
    db.close();

    for (const includeSessions of [false, true]) {
      const destRoot = path.join(root, String(includeSessions));
      const zipPath = `${destRoot}.zip`;
      await createAppBackupArchive({
        accountDir: fixture.account_dir,
        accountId: 'acc1',
        userDataPath: root,
        zipPath,
        includeSessions,
        gdriveVaultChatIds: [chatId, Number(chatId)],
      });
      await restoreAppBackupArchive({
        accountDir: path.join(destRoot, 'accounts', 'acc1'),
        accountId: 'acc1',
        userDataPath: destRoot,
        zipPath,
      });
      const restored = openIndexDb(getSharedGDriveDbPath(destRoot, chatId));
      try {
        assert.equal(restored.gdriveSyncQueueGetAll()[0].driveFileId, 'queued');
        assert.equal(restored.gdriveTokenGet('refresh_token'), includeSessions ? 'fixture-vault-token' : null);
      } finally {
        restored.close();
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sanitizeDbCopyForSafeBackup clears gdrive tokens but keeps vault and manifest', () => {
  const temp_root = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-bak-sanitize-'));
  try {
    const { db_path } = makeAccountFixture(temp_root);
    const safe_copy = path.join(temp_root, 'safe.db');
    fs.copyFileSync(db_path, safe_copy);
    sanitizeDbCopyForSafeBackup(safe_copy);

    const db = openIndexDb(safe_copy);
    try {
      assert.equal(db.gdriveTokenGet('refresh_token'), null);
      assert.equal(db.gdriveTokenGet('access_token'), null);
      assert.equal(db.gdriveManifestGet('drive1')?.sha256, 'abc');
      assert.equal(db.getAll().find((row) => row.path === '/GDrive/photo.jpg')?.sha256, 'abc');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(temp_root, { recursive: true, force: true });
  }
});

test('safe backup restore keeps dedupe data and omits sessions/tokens', async () => {
  const temp_root = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-bak-safe-'));
  try {
    const fixture = makeAccountFixture(temp_root);
    const zip_path = path.join(temp_root, 'safe.televault-backup.zip');

    await createAppBackupArchive({
      accountDir: fixture.account_dir,
      userDataPath: fixture.root_dir,
      accountId: 'acc1',
      zipPath: zip_path,
      includeSessions: false,
      appVersion: '0.1.0',
    });

    const restore_root = path.join(temp_root, 'restore');
    const restore_account = path.join(restore_root, 'accounts', 'acc1');
    fs.mkdirSync(restore_account, { recursive: true });

    const result = await restoreAppBackupArchive({
      zipPath: zip_path,
      accountDir: restore_account,
      userDataPath: restore_root,
      accountId: 'acc1',
    });

    assert.equal(result.includesSessions, false);
    assert.equal(fs.existsSync(path.join(restore_account, 'td', 'session.bin')), false);
    assert.equal(fs.existsSync(path.join(restore_root, 'televault-tg-api-acc1.json')), false);

    const db = openIndexDb(path.join(restore_account, 'index.db'));
    try {
      assert.equal(db.gdriveTokenGet('refresh_token'), null);
      assert.equal(db.gdriveManifestGet('drive1')?.md5, 'md5a');
      assert.equal(db.getAll()[0].sha256, 'abc');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(temp_root, { recursive: true, force: true });
  }
});

test('session backup restore includes td, api creds, and gdrive tokens', async () => {
  const temp_root = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-bak-sess-'));
  try {
    const fixture = makeAccountFixture(temp_root);
    const zip_path = path.join(temp_root, 'full.televault-backup.zip');

    await createAppBackupArchive({
      accountDir: fixture.account_dir,
      userDataPath: fixture.root_dir,
      accountId: 'acc1',
      zipPath: zip_path,
      includeSessions: true,
      appVersion: '0.1.0',
    });

    const restore_root = path.join(temp_root, 'restore');
    const restore_account = path.join(restore_root, 'accounts', 'acc1');
    fs.mkdirSync(restore_account, { recursive: true });

    const result = await restoreAppBackupArchive({
      zipPath: zip_path,
      accountDir: restore_account,
      userDataPath: restore_root,
      accountId: 'acc1',
    });

    assert.equal(result.includesSessions, true);
    assert.equal(
      fs.readFileSync(path.join(restore_account, 'td', 'session.bin'), 'utf8'),
      'td-session',
    );
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(restore_root, 'televault-tg-api-acc1.json'), 'utf8')).apiHash,
      'hash',
    );

    const db = openIndexDb(path.join(restore_account, 'index.db'));
    try {
      assert.equal(db.gdriveTokenGet('refresh_token'), 'secret-refresh');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(temp_root, { recursive: true, force: true });
  }
});

test('createAppBackupArchive emits monotonic staged progress for safe and session backups', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-bak-progress-'));
  try {
    const fixture = makeAccountFixture(root);
    const chatId = '-100777';
    const gdrivePath = getSharedGDriveDbPath(root, chatId);
    fs.mkdirSync(path.dirname(gdrivePath), { recursive: true });
    const gdriveDb = openIndexDb(gdrivePath);
    gdriveDb.close();

    // Safe backup (no sessions)
    const safeEvents = [];
    await createAppBackupArchive({
      accountDir: fixture.account_dir,
      userDataPath: root,
      accountId: 'acc1',
      zipPath: path.join(root, 'safe-progress.zip'),
      includeSessions: false,
      gdriveVaultChatIds: [chatId],
      onProgress: (event) => safeEvents.push(event),
    });

    const safeStages = safeEvents.map((e) => e.stage);
    assert.ok(safeStages.includes('copying_db'));
    assert.ok(safeStages.includes('copying_vaults'));
    assert.ok(!safeStages.includes('copying_sessions'));
    assert.ok(safeStages.includes('packing'));
    assert.equal(safeEvents.at(-1)?.stage, 'done');
    assert.equal(safeEvents.at(-1)?.percent, 100);
    for (let i = 1; i < safeEvents.length; i += 1) {
      assert.ok(
        safeEvents[i].percent >= safeEvents[i - 1].percent,
        `percent dropped from ${safeEvents[i - 1].percent} to ${safeEvents[i].percent}`,
      );
    }

    // Full backup (with sessions)
    const fullEvents = [];
    await createAppBackupArchive({
      accountDir: fixture.account_dir,
      userDataPath: root,
      accountId: 'acc1',
      zipPath: path.join(root, 'full-progress.zip'),
      includeSessions: true,
      gdriveVaultChatIds: [chatId],
      onProgress: (event) => fullEvents.push(event),
    });

    const sessionEvents = fullEvents.filter((e) => e.stage === 'copying_sessions');
    assert.ok(sessionEvents.length >= 1);
    assert.ok(sessionEvents.some((e) => e.completed === e.total && e.total >= 1));
    assert.equal(fullEvents.at(-1)?.stage, 'done');
    assert.equal(fullEvents.at(-1)?.percent, 100);
    for (let i = 1; i < fullEvents.length; i += 1) {
      assert.ok(
        fullEvents[i].percent >= fullEvents[i - 1].percent,
        `percent dropped from ${fullEvents[i - 1].percent} to ${fullEvents[i].percent}`,
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('copyDirectoryRecursiveAsync ignores transient ENOENT files removed mid-copy', async () => {
  const temp_root = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-bak-enoent-'));
  try {
    const src = path.join(temp_root, 'src');
    const dst = path.join(temp_root, 'dst');
    fs.mkdirSync(src, { recursive: true });
    const existing = path.join(src, 'keep.bin');
    const vanished = path.join(src, 'vanished.tmp');
    fs.writeFileSync(existing, 'hello');

    await copyDirectoryRecursiveAsync(src, dst, null, [vanished, existing]);

    assert.equal(fs.readFileSync(path.join(dst, 'keep.bin'), 'utf8'), 'hello');
    assert.equal(fs.existsSync(path.join(dst, 'vanished.tmp')), false);
  } finally {
    fs.rmSync(temp_root, { recursive: true, force: true });
  }
});

test('copy fails on destination ENOENT when the source still exists', async (t) => {
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-copy-'));
  t.after(() => fs.rmSync(dst, { recursive: true, force: true }));
  const error = Object.assign(new Error('destination disappeared'), { code: 'ENOENT' });
  t.mock.method(fs.promises, 'copyFile', async () => { throw error; });
  await assert.rejects(copyDirectoryRecursiveAsync(__dirname, dst, null, [__filename]), error);
});
