import test from 'node:test';
import assert from 'node:assert/strict';
import { sortTransferTasks, summarizeTransferTasks } from '../transferViewState.js';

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

test('summarizeTransferTasks computes splits, search filter, speed, and average progress', () => {
  const tasks = [
    { id: '1', status: 'running', label: 'Alpha.cbz', progress: 0.5, speedBps: 1000, metadata: { vaultPath: '/Manga/Alpha.cbz' } },
    { id: '2', status: 'running', label: 'Beta.cbz', progress: 0.7, speedBps: 2000, metadata: { vaultPath: '/Manga/Beta.cbz' } },
    { id: '3', status: 'queued', label: 'Gamma.pdf', progress: 0 },
    { id: '4', status: 'failed', label: 'Delta.cbz', progress: 0.2 },
    { id: '5', status: 'done', label: 'Alpha_old.cbz', progress: 1 },
  ];

  const all = summarizeTransferTasks(tasks, '');
  assert.equal(all.active.length, 3);
  assert.equal(all.finished.length, 2);
  assert.equal(all.runningCount, 2);
  assert.equal(all.failedCount, 1);
  assert.equal(all.doneCount, 1);
  assert.equal(all.totalSpeedBps, 3000);
  assert.equal(all.averageProgressPct, 60);

  const filtered = summarizeTransferTasks(tasks, 'alpha');
  assert.deepEqual(filtered.filteredActive.map((t) => t.id), ['1']);
  assert.deepEqual(filtered.filteredFinished.map((t) => t.id), ['5']);
});
