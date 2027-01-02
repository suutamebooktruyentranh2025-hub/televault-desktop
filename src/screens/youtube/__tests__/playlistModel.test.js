import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { selectPlaylists, actionsFor } from '../playlistModel.js';

describe('youtube/playlistModel', () => {
  test('filter and queued link', () => {
    const p = { id: 'PL1', title: 'Nhiếp ảnh', status: 'queued' };
    const job = { id: 'j1', source: { kind: 'playlist', id: 'PL1' } };
    assert.deepEqual(
      selectPlaylists([p], { query: 'ẢNH', status: 'queued', sort: 'name', locale: 'vi' }),
      [p],
    );
    assert.deepEqual(
      actionsFor(p, { active: null, queued: [job], recent: [] }),
      { locked: true, jobId: 'j1', canRetry: false },
    );
  });

  test('sort order, diacritic-insensitive query, paused/interrupted locks, and retry detection', () => {
    const rows = [
      { id: 'PLb', title: 'Zeta', status: 'partial', lastSyncAt: '2027-01-01T10:00:00.000Z' },
      { id: 'PLa', title: 'An toàn', status: 'completed', lastSyncAt: '2027-01-02T10:00:00.000Z' },
      { id: 'PLc', title: 'Bình minh', status: 'interrupted', lastSyncAt: null },
    ];

    assert.deepEqual(
      selectPlaylists(rows, { query: 'an toan', status: 'all', sort: 'name', locale: 'vi' }).map((r) => r.id),
      ['PLa'],
    );
    assert.deepEqual(
      selectPlaylists(rows, { query: '', status: 'all', sort: 'recent', locale: 'vi' }).map((r) => r.id),
      ['PLa', 'PLb', 'PLc'],
    );
    assert.deepEqual(
      selectPlaylists(rows, { query: '', status: 'all', sort: 'name', locale: 'vi' }).map((r) => r.id),
      ['PLa', 'PLc', 'PLb'],
    );

    const snapshot = {
      active: null,
      queued: [{ id: 'j-int', source: { kind: 'playlist', id: 'PLc' }, status: 'interrupted' }],
      recent: [{ id: 'j-part', source: { kind: 'playlist', id: 'PLb' }, status: 'partial', failedIds: ['v2'], retryAllowed: true }],
    };
    assert.deepEqual(actionsFor(rows[2], snapshot), { locked: true, jobId: 'j-int', canRetry: false });
    assert.deepEqual(actionsFor(rows[0], snapshot), { locked: false, jobId: 'j-part', canRetry: true });
    assert.deepEqual(actionsFor(rows[1], snapshot), { locked: false, jobId: null, canRetry: false });
  });
});
