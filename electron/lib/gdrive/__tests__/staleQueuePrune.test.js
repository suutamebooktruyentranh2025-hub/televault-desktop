const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { openIndexDb } = require('../../db/indexDb');
const { GDriveSyncService } = require('../gdriveSyncService');
const { findStaleQueuedDriveFileIds } = require('../gdriveScanner');

test('findStaleQueuedDriveFileIds prunes only stale queued items inside scanned subscriptions', () => {
  const scannedSubs = [
    { driveId: 'sub_folder', isFolder: 1, vaultPath: '/GDrive/Danh sách truyện 2026/' },
    { driveId: 'sub_file', isFolder: 0, vaultPath: '/GDrive/Single/book.cbz' },
  ];
  const seenDriveFileIds = new Set(['live_1', 'sub_file']);
  const queuedItems = [
    { driveFileId: 'stale_1', status: 'queued', vaultPath: '/GDrive/Danh sách truyện 2026/Old/vol1.cbz' },
    { driveFileId: 'live_1', status: 'queued', vaultPath: '/GDrive/Danh sách truyện 2026/New/vol1.cbz' },
    { driveFileId: 'running_1', status: 'running', vaultPath: '/GDrive/Danh sách truyện 2026/Old/vol2.cbz' },
    { driveFileId: 'manual_1', status: 'queued', vaultPath: '/GoogleDrive/manual.cbz' },
    { driveFileId: 'other_sub_1', status: 'queued', vaultPath: '/GDrive/Other/vol1.cbz' },
    { driveFileId: 'sub_file', status: 'queued', vaultPath: '/GDrive/Single/book.cbz' },
    // NFD vaultPath should still match NFC subscription prefix
    {
      driveFileId: 'stale_nfd',
      status: 'queued',
      vaultPath: '/GDrive/Danh sách truyện 2026/Old/tập1.cbz'.normalize('NFD'),
    },
  ];

  const staleIds = findStaleQueuedDriveFileIds({ queuedItems, scannedSubs, seenDriveFileIds });
  assert.deepEqual(staleIds, ['stale_1', 'stale_nfd']);
});

test('scanNow prunes stale queued items from deleted Drive folders while keeping live and manual items', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-stale-queue-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = openIndexDb(dbPath);
  try {
    db.gdriveSubscriptionAdd({
      driveId: 'sub_2026',
      drivePath: 'Danh sách truyện 2026',
      vaultPath: '/GDrive/Danh sách truyện 2026/',
      isFolder: 1,
    });

    // Seed queue with stale file, live file, and manual file outside subscription
    db.gdriveSyncQueueAdd({
      driveFileId: 'stale_old_folder',
      fileName: 'Shounen no Abyss T01.cbz',
      drivePath: 'Kachou Shima Kousaku/Shounen no Abyss (CBZ)/Shounen no Abyss T01.cbz',
      vaultPath: '/GDrive/Danh sách truyện 2026/Kachou Shima Kousaku/Shounen no Abyss (CBZ)/Shounen no Abyss T01.cbz',
      size: 63000000,
      modifiedTime: '2026-12-26T04:00:00Z',
    });
    db.gdriveSyncQueueAdd({
      driveFileId: 'live_new_folder',
      fileName: 'Kachou Shima Kousaku T01.cbz',
      drivePath: 'Kachou Shima Kousaku/Kachou Shima Kousaku (CBZ)/Kachou Shima Kousaku T01.cbz',
      vaultPath: '/GDrive/Danh sách truyện 2026/Kachou Shima Kousaku/Kachou Shima Kousaku (CBZ)/Kachou Shima Kousaku T01.cbz',
      size: 55000000,
      modifiedTime: '2026-12-26T04:30:00Z',
    });
    db.gdriveSyncQueueAdd({
      driveFileId: 'manual_outside',
      fileName: 'manual.cbz',
      drivePath: 'manual.cbz',
      vaultPath: '/GoogleDrive/manual.cbz',
      size: 1000,
      modifiedTime: '2026-12-26T03:00:00Z',
    });

    const syncService = Object.create(GDriveSyncService.prototype);
    syncService.db = db;
    syncService.auth = { isConnected: () => true };
    syncService._syncInProgress = false;
    syncService.isPaused = false;
    syncService._lifecycleGeneration = 1;
    syncService._folderIdCache = new Map();
    syncService.api = {
      listAllFilesFlat: async () => [
        {
          id: 'sub_2026',
          name: 'Danh sách truyện 2026',
          mimeType: 'application/vnd.google-apps.folder',
          parents: ['root'],
          trashed: false,
        },
        {
          id: 'dir_kachou',
          name: 'Kachou Shima Kousaku',
          mimeType: 'application/vnd.google-apps.folder',
          parents: ['sub_2026'],
          trashed: false,
        },
        {
          id: 'live_new_folder',
          name: 'Kachou Shima Kousaku T01.cbz',
          mimeType: 'application/x-cbz',
          parents: ['dir_kachou'],
          size: '55000000',
          modifiedTime: '2026-12-26T04:30:00Z',
          trashed: false,
        },
      ],
      getChanges: async () => ({ newStartPageToken: 'tok1' }),
    };
    syncService.vault = { chatId: 123, channel: {} };
    syncService._vaultEntries = () => [];
    syncService._startQueueWorker = () => {};
    syncService._awaitTelegramFloodClear = async () => {};

    await syncService.scanNow({ forceIndex: true });

    const remainingIds = db.gdriveSyncQueueGetAll().map((item) => item.driveFileId).sort();
    assert.deepEqual(remainingIds, ['live_new_folder', 'manual_outside']);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
