import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSFER_MONITOR_SECTIONS,
  shouldShowUploadActivityPanel,
  sortTransferTasks,
  summarizeTransferTasks,
} from '../transferViewState.js';

test('sortTransferTasks filters cancelled tasks and orders by status priority', () => {
  const sorted = sortTransferTasks([
    { id: '1', status: 'done', label: 'done.zip' },
    { id: '2', status: 'cancelled', label: 'cancelled.zip' },
    { id: '3', status: 'queued', label: 'queued.zip' },
    { id: '4', status: 'running', label: 'running.zip' },
    { id: '5', status: 'failed', label: 'failed.zip' },
    { id: '6', status: 'paused', label: 'paused.zip' },
  ]);

  assert.deepEqual(
    sorted.map((t) => t.status),
    ['running', 'queued', 'paused', 'failed', 'done'],
  );
});

test('summarizeTransferTasks computes splits, search/kind filter, separated speeds, and average progress', () => {
  const tasks = [
    { id: '1', kind: 'upload', status: 'running', label: 'Alpha.cbz', progress: 0.5, speedBps: 1000, metadata: { vaultPath: '/Manga/Alpha.cbz' } },
    { id: '2', kind: 'download', status: 'running', label: 'Beta.cbz', progress: 0.7, speedBps: 2000, metadata: { vaultPath: '/Manga/Beta.cbz' } },
    { id: '3', kind: 'upload', status: 'queued', label: 'Gamma.pdf', progress: 0 },
    { id: '4', kind: 'upload', status: 'failed', label: 'Delta.cbz', progress: 0.2 },
    { id: '5', kind: 'download', status: 'done', label: 'Alpha_old.cbz', progress: 1 },
  ];

  const all = summarizeTransferTasks(tasks, '');
  assert.equal(all.active.length, 3);
  assert.equal(all.finished.length, 2);
  assert.equal(all.failed.length, 1);
  assert.equal(all.history.length, 1);
  assert.equal(all.runningCount, 2);
  assert.equal(all.failedCount, 1);
  assert.equal(all.doneCount, 1);
  assert.equal(all.totalSpeedBps, 3000);
  assert.equal(all.uploadSpeedBps, 1000);
  assert.equal(all.downloadSpeedBps, 2000);
  assert.equal(all.averageProgressPct, 60);

  const filtered = summarizeTransferTasks(tasks, 'alpha');
  assert.deepEqual(filtered.filteredActive.map((t) => t.id), ['1']);
  assert.deepEqual(filtered.filteredFinished.map((t) => t.id), ['5']);
  assert.deepEqual(filtered.filteredHistory.map((t) => t.id), ['5']);
  assert.deepEqual(filtered.filteredFailed.map((t) => t.id), []);

  const uploadsOnly = summarizeTransferTasks(tasks, '', 'upload');
  assert.deepEqual(uploadsOnly.filteredActive.map((t) => t.id), ['1', '3']);
  assert.deepEqual(uploadsOnly.filteredFailed.map((t) => t.id), ['4']);
  assert.deepEqual(uploadsOnly.filteredHistory.map((t) => t.id), []);
});

test('TRANSFER_MONITOR_SECTIONS lists dedicated transfer/pipeline monitoring sections', () => {
  assert.deepEqual(TRANSFER_MONITOR_SECTIONS, ['transfers', 'youtube', 'gdrive']);
});

test('shouldShowUploadActivityPanel hides popup on monitoring tabs unless folderProgress is active', () => {
  for (const section of ['transfers', 'youtube', 'gdrive']) {
    assert.equal(shouldShowUploadActivityPanel({ section }), false);
    assert.equal(shouldShowUploadActivityPanel({ section, folderProgress: null }), false);
    assert.equal(
      shouldShowUploadActivityPanel({
        section,
        folderProgress: { current: 1, total: 3, name: 'doc.pdf' },
      }),
      true,
    );
  }

  for (const section of ['vault', 'shared-vault', 'dashboard', 'versions', 'duplicates', 'settings', undefined, 'other']) {
    assert.equal(shouldShowUploadActivityPanel({ section }), true);
  }
});
