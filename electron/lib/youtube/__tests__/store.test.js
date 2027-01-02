const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-store-test-'));
  const dirA = path.join(base, 'accA');
  const dirB = path.join(base, 'accB');
  fs.mkdirSync(dirA, { recursive: true });
  fs.mkdirSync(dirB, { recursive: true });
  const job = {
    id: 'job-1',
    source: { kind: 'playlist', id: 'PL123' },
    title: 'Sample Playlist',
    config: { chatId: '-1001', folder: '/YouTube/Sample/', quality: 1080, encrypt: false },
    status: 'queued',
    items: [{ videoId: 'vid1', title: 'One', stage: 'scan', outcome: 'pending' }],
    failedIds: [],
    createdAt: '2027-01-02T00:00:00.000Z',
  };
  return {
    base,
    dirA,
    dirB,
    job,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

describe('youtube/store', () => {
  test('reopen account', () => {
    const { openStore } = require('../store');
    const { dirA, dirB, job, cleanup } = fixture();
    try {
      const a = openStore(dirA);
      a.enqueue(job);
      a.updateJob({ ...job, status: 'running' });
      a.close();
      const b = openStore(dirB);
      assert.equal(b.read().jobs.length, 0);
      const reopened = openStore(dirA);
      reopened.recover();
      assert.equal(reopened.read().jobs[0].status, 'interrupted');
      b.close();
      reopened.close();
    } finally {
      cleanup();
    }
  });

  test('enforces playlist revision conflict, duplicate active jobs, read-only history on remove, and immutable job config', () => {
    const { openStore } = require('../store');
    const { dirA, job, cleanup } = fixture();
    try {
      const s = openStore(dirA);
      const saved = s.savePlaylist({
        id: 'PL123',
        title: 'Sample Playlist',
        config: { chatId: '-1001', folder: '/YouTube/Sample/', quality: 1080, encrypt: false },
        total: 5,
        knownVideoIds: ['v1', 'v2', 'v3', 'v4', 'v5'],
        status: 'idle',
      }, 0);
      assert.equal(saved.revision, 1);

      assert.throws(
        () => s.savePlaylist({ ...saved, title: 'Stale' }, 0),
        (e) => e.code === 'REVISION_CONFLICT',
      );

      const updated = s.savePlaylist({
        ...saved,
        title: 'Updated Playlist',
        config: { ...saved.config, quality: 720 },
      }, 1);
      assert.equal(updated.revision, 2);

      // Prefs roundtrip
      s.savePrefs({
        chatId: '-1001',
        quality: 720,
        encrypt: true,
        customVideoFolder: '/Custom/Videos/',
        customPlaylistFolder: null,
        tempDir: '/Volumes/Data/YT-Temp',
      });
      assert.equal(s.getPrefs().quality, 720);
      assert.equal(s.getPrefs().encrypt, true);
      assert.equal(s.getPrefs().customVideoFolder, '/Custom/Videos/');
      assert.equal(s.getPrefs().tempDir, '/Volumes/Data/YT-Temp');

      // Reset tempDir back to null
      s.savePrefs({
        ...s.getPrefs(),
        tempDir: '   ',
      });
      assert.equal(s.getPrefs().tempDir, null);

      // Enqueue job + reject duplicate active/queued for same source+dest
      s.enqueue(job);
      assert.throws(() => s.enqueue({ ...job, id: 'job-dup' }), (e) => e.code === 'DUPLICATE_JOB');

      // Immutable config snapshot on updateJob + persist item errorDetail
      s.updateJob({
        ...job,
        config: { ...job.config, folder: '/Hacked/' },
        status: 'running',
        items: [{ videoId: 'vid1', title: 'One', stage: 'download', outcome: 'failed', errorCode: 'DOWNLOAD_FAILED', errorDetail: 'HTTP 403 Forbidden' }],
      });
      assert.equal(s.read().jobs[0].config.folder, '/YouTube/Sample/');
      assert.equal(s.read().jobs[0].items[0].errorDetail, 'HTTP 403 Forbidden');

      // Remove playlist marks historical job retryAllowed=false
      s.updateJob({
        ...job,
        status: 'partial',
        failedIds: ['vid1'],
        items: [{ videoId: 'vid1', title: 'One', stage: 'download', outcome: 'failed', errorCode: 'DOWNLOAD_FAILED' }],
        endedAt: '2027-01-02T01:00:00.000Z',
      });
      s.removePlaylist('PL123');
      const afterRemove = s.read();
      assert.equal(afterRemove.playlists.length, 0);
      assert.equal(afterRemove.jobs.length, 1);
      assert.equal(afterRemove.jobs[0].retryAllowed, false);

      // Re-adding removed playlist works cleanly with revision 1
      const readded = s.savePlaylist({
        id: 'PL123',
        title: 'Readded',
        config: { chatId: '-1001', folder: '/YouTube/New/', quality: 1080, encrypt: false },
      }, 0);
      assert.equal(readded.revision, 1);

      // deleteJobs ignores non-terminal jobs and deletes terminal jobs only
      const qJob = { ...job, id: 'job-queued', status: 'queued', source: { kind: 'video', id: 'vidQ' } };
      const cJob = { ...job, id: 'job-completed', status: 'completed', source: { kind: 'video', id: 'vidC' } };
      const fJob = { ...job, id: 'job-failed', status: 'failed', source: { kind: 'video', id: 'vidF' } };
      s.enqueue(qJob);
      s.enqueue(cJob);
      s.enqueue(fJob);

      const delRes = s.deleteJobs(['job-queued', 'job-completed']);
      assert.equal(delRes.deletedCount, 1);
      assert.deepEqual(
        s.read().jobs.map((j) => j.id).sort(),
        ['job-1', 'job-failed', 'job-queued'],
      );

      // Add a partial job with 1 saved and 1 failed item to verify per-video delete & clear
      s.enqueue({
        ...job,
        id: 'job-mix',
        status: 'partial',
        source: { kind: 'playlist', id: 'PL_MIX' },
        items: [
          { videoId: 'm1', title: 'M1', stage: 'download', outcome: 'failed', errorCode: 'DOWNLOAD_FAILED' },
          { videoId: 'm2', title: 'M2', stage: 'verify', outcome: 'saved' },
        ],
      });
      // deleteJobItems deletes only m1 from terminal job-mix, leaving m2
      const itemDel = s.deleteJobItems([
        { jobId: 'job-queued', videoId: 'vid1' }, // ignored (non-terminal)
        { jobId: 'job-mix', videoId: 'm1' },
      ]);
      assert.equal(itemDel.deletedCount, 1);
      const mixAfter = s.read().jobs.find((j) => j.id === 'job-mix');
      assert.ok(mixAfter);
      assert.deepEqual(mixAfter.items.map((it) => it.videoId), ['m2']);

      // clearRecentJobs('errors') clears failed items & failed jobs, keeps saved m2 & queued job
      const errClear = s.clearRecentJobs('errors');
      assert.ok(errClear.deletedCount >= 2);
      assert.deepEqual(s.read().jobs.map((j) => j.id).sort(), ['job-mix', 'job-queued']);

      // clearRecentJobs('history') clears saved m2 (and removes now-empty job-mix), leaves queued untouched
      const histClear = s.clearRecentJobs('history');
      assert.ok(histClear.deletedCount >= 1);
      assert.deepEqual(s.read().jobs.map((j) => j.id), ['job-queued']);

      // clearFailedVideo removes only the matching failed item for chatId+folder and preserves saved siblings
      s.enqueue({
        ...job,
        id: 'job-cfv',
        status: 'partial',
        source: { kind: 'playlist', id: 'PL_CFV' },
        failedIds: ['f1', 'f2'],
        items: [
          { videoId: 'f1', title: 'F1', stage: 'download', outcome: 'failed', errorCode: 'DOWNLOAD_FAILED' },
          { videoId: 'f2', title: 'F2', stage: 'download', outcome: 'failed', errorCode: 'UPLOAD_FAILED' },
          { videoId: 's1', title: 'S1', stage: 'verify', outcome: 'saved' },
        ],
      });
      const cfvRes = s.clearFailedVideo('f1', '-1001', '/YouTube/Sample/');
      assert.equal(cfvRes.deletedCount, 1);
      const cfvAfter = s.read().jobs.find((j) => j.id === 'job-cfv');
      assert.ok(cfvAfter);
      assert.deepEqual(cfvAfter.items.map((it) => it.videoId).sort(), ['f2', 's1']);
      assert.deepEqual(cfvAfter.failedIds, ['f2']);

      s.close();
    } finally {
      cleanup();
    }
  });

  test('prefs.dedupeAcrossPlaylists defaults to true and persists across reopen', () => {
    const { openStore } = require('../store');
    const { dirA, cleanup } = fixture();
    try {
      const s1 = openStore(dirA);
      assert.equal(s1.read().prefs.dedupeAcrossPlaylists, true);
      s1.savePrefs({
        chatId: '-1001',
        quality: 1080,
        encrypt: false,
        customVideoFolder: null,
        customPlaylistFolder: null,
        tempDir: null,
        dedupeAcrossPlaylists: false,
      });
      s1.close();

      const s2 = openStore(dirA);
      assert.equal(s2.read().prefs.dedupeAcrossPlaylists, false);
      s2.savePrefs({
        chatId: '-1001',
        quality: 1080,
        encrypt: false,
        customVideoFolder: null,
        customPlaylistFolder: null,
        tempDir: null,
        dedupeAcrossPlaylists: true,
      });
      s2.close();

      const s3 = openStore(dirA);
      assert.equal(s3.read().prefs.dedupeAcrossPlaylists, true);
      s3.close();
    } finally {
      cleanup();
    }
  });
});
