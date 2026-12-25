import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBackupExportProgress } from '../backupProgress.js';

const t = (key, params = {}) => `${key}:${JSON.stringify(params)}`;

test('formatBackupExportProgress returns null for empty or idle progress', () => {
  assert.equal(formatBackupExportProgress(null, t), null);
  assert.equal(formatBackupExportProgress(undefined, t), null);
  assert.equal(formatBackupExportProgress({ stage: 'idle' }, t), null);
});

test('formatBackupExportProgress maps stages to localized labels and counters', () => {
  assert.deepEqual(formatBackupExportProgress({ stage: 'preparing', percent: 5 }, t), {
    stage: 'preparing',
    percent: 5,
    label: 'settingsBackupProgressPreparing:{}',
  });
  assert.deepEqual(formatBackupExportProgress({ stage: 'copying_db', percent: 25 }, t), {
    stage: 'copying_db',
    percent: 25,
    label: 'settingsBackupProgressCopyingDb:{}',
  });
  assert.deepEqual(
    formatBackupExportProgress({ stage: 'copying_vaults', percent: 50, completed: 1, total: 2 }, t),
    {
      stage: 'copying_vaults',
      percent: 50,
      label: 'settingsBackupProgressCopyingVaults:{"completed":1,"total":2}',
    },
  );
  assert.deepEqual(
    formatBackupExportProgress({ stage: 'copying_sessions', percent: 70, completed: 3, total: 4 }, t),
    {
      stage: 'copying_sessions',
      percent: 70,
      label: 'settingsBackupProgressCopyingSessions:{"completed":3,"total":4}',
    },
  );
  assert.deepEqual(
    formatBackupExportProgress({ stage: 'packing', percent: 90, completed: 5, total: 6 }, t),
    {
      stage: 'packing',
      percent: 90,
      label: 'settingsBackupProgressPacking:{"completed":5,"total":6}',
    },
  );
  assert.deepEqual(formatBackupExportProgress({ stage: 'done', percent: 100 }, t), {
    stage: 'done',
    percent: 100,
    label: 'settingsBackupProgressDone:{}',
  });
});

test('formatBackupExportProgress clamps percent and handles invalid values', () => {
  assert.equal(formatBackupExportProgress({ stage: 'preparing', percent: -10 }, t).percent, 0);
  assert.equal(formatBackupExportProgress({ stage: 'done', percent: 150 }, t).percent, 100);
  assert.equal(formatBackupExportProgress({ stage: 'preparing', percent: Number.NaN }, t).percent, 0);
  assert.equal(formatBackupExportProgress({ stage: 'preparing' }, t).percent, 0);
});
