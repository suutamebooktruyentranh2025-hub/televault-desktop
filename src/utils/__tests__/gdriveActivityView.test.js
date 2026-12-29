import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getFileExtensionBadge,
  classifyQueueItemStage,
  summarizeQueueTelemetry,
  filterActivityItems,
} from '../gdriveActivityView.js';

test('getFileExtensionBadge extracts normalized extension and tone with fallback', () => {
  assert.deepEqual(getFileExtensionBadge('book.cbz'), { label: 'CBZ', tone: 'blue' });
  assert.deepEqual(getFileExtensionBadge('archive.ZIP'), { label: 'ZIP', tone: 'amber' });
  assert.deepEqual(getFileExtensionBadge('novel.mobi'), { label: 'MOBI', tone: 'emerald' });
  assert.deepEqual(getFileExtensionBadge('paper.pdf'), { label: 'PDF', tone: 'red' });
  assert.deepEqual(getFileExtensionBadge('story.epub'), { label: 'EPUB', tone: 'violet' });
  assert.deepEqual(getFileExtensionBadge('no-extension'), { label: 'FILE', tone: 'neutral' });
  assert.deepEqual(getFileExtensionBadge('archive.tar.gz'), { label: 'GZ', tone: 'amber' });
});

test('classifyQueueItemStage resolves active tasks, fallback sync, and waiting state', () => {
  const byId = new Map([
    ['id-dl', { driveFileId: 'id-dl', phase: 'download', progress: 0.4, speedBps: 1024 }],
    ['id-hash', { driveFileId: 'id-hash', phase: 'hash', speedBps: 0 }],
    ['id-up', { driveFileId: 'id-up', phase: 'upload', progress: 0.75, speedBps: 2048, uploaderLabel: '@bot1', uploaderType: 'bot' }],
  ]);
  const activeMap = { byId, byName: new Map() };

  assert.equal(classifyQueueItemStage({ driveFileId: 'id-dl', fileName: 'a.zip' }, activeMap, null, false).stage, 'drive');
  assert.equal(classifyQueueItemStage({ driveFileId: 'id-hash', fileName: 'b.zip' }, activeMap, null, false).stage, 'hash');
  const up = classifyQueueItemStage({ driveFileId: 'id-up', fileName: 'c.zip' }, activeMap, null, false);
  assert.equal(up.stage, 'telegram');
  assert.equal(up.downloadProgress, 1);
  assert.equal(up.uploadProgress, 0.75);
  assert.equal(up.uploaderLabel, '@bot1');

  assert.equal(classifyQueueItemStage({ driveFileId: 'id-wait', fileName: 'd.zip' }, activeMap, null, false).stage, 'waiting');

  const fb = classifyQueueItemStage(
    { driveFileId: 'x', fileName: 'fallback.cbz' },
    { byId: new Map(), byName: new Map() },
    { fileName: 'fallback.cbz', phase: 'download', downloadProgress: 0.5, uploadProgress: 0, speedBps: 500 },
    true,
  );
  assert.equal(fb.stage, 'drive');
  assert.equal(fb.downloadProgress, 0.5);
});

test('summarizeQueueTelemetry sums speed by phase and deduplicates active bots', () => {
  const activeTasks = [
    { driveFileId: '1', phase: 'download', speedBps: 512, uploaderLabel: '@botA', uploaderType: 'bot' },
    { driveFileId: '2', phase: 'upload', speedBps: 1024, uploaderLabel: '@botA', uploaderType: 'bot' },
    { driveFileId: '3', phase: 'upload', speedBps: 256, uploaderLabel: '@botB', uploaderType: 'bot' },
    { driveFileId: '4', phase: 'upload', speedBps: 100, uploaderLabel: 'Main', uploaderType: 'main' },
  ];
  assert.deepEqual(summarizeQueueTelemetry(activeTasks, null), {
    totalSpeedBps: 1892,
    downloadSpeedBps: 512,
    uploadSpeedBps: 1380,
    activeCount: 4,
    botCount: 2,
  });
  assert.deepEqual(summarizeQueueTelemetry([], { fileName: 'a.cbz', phase: 'download', speedBps: 300 }), {
    totalSpeedBps: 300,
    downloadSpeedBps: 300,
    uploadSpeedBps: 0,
    activeCount: 1,
    botCount: 0,
  });
  assert.deepEqual(summarizeQueueTelemetry([], { fileName: 'b.cbz', phase: 'upload', speedBps: 450 }), {
    totalSpeedBps: 450,
    downloadSpeedBps: 0,
    uploadSpeedBps: 450,
    activeCount: 1,
    botCount: 0,
  });
  assert.deepEqual(summarizeQueueTelemetry([], null), {
    totalSpeedBps: 0,
    downloadSpeedBps: 0,
    uploadSpeedBps: 0,
    activeCount: 0,
    botCount: 0,
  });
});

test('filterActivityItems filters by search query and stage filter', () => {
  const items = [
    { name: 'Gatsby.cbz', path: '/Books/EN/', stage: 'drive' },
    { name: 'Naruto.cbz', path: '/Manga/', stage: 'telegram' },
    { name: 'Sapiens.pdf', path: '/Books/History/', stage: 'waiting' },
  ];
  const opts = {
    getFileName: (x) => x.name,
    getPath: (x) => x.path,
    getStage: (x) => x.stage,
  };
  assert.equal(filterActivityItems(items, { ...opts, query: '', stageFilter: 'all' }).length, 3);
  assert.deepEqual(filterActivityItems(items, { ...opts, query: 'books', stageFilter: 'drive' }).map((x) => x.name), ['Gatsby.cbz']);
  assert.deepEqual(filterActivityItems(items, { ...opts, query: '', stageFilter: 'telegram' }).map((x) => x.name), ['Naruto.cbz']);
  assert.deepEqual(filterActivityItems(items, { ...opts, query: '', stageFilter: 'waiting' }).map((x) => x.name), ['Sapiens.pdf']);
});
