import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptSnapshot,
  progressSummary,
  buildRequest,
  resolveYoutubeThumbnailUrl,
  resolveVideoSizeForQuality,
  summarizeSelectedVideos,
  getJobItemStatus,
  resolveJobThumbnailVideoId,
  splitRecentJobs,
  classifyYoutubeQueueStage,
  classifyYoutubeQueueRowStage,
  flattenYoutubeActivity,
  filterYoutubeActivityItems,
  resolveYoutubePipelineState,
  extractSourcesFromText,
  filterNewAutoQueueSources,
  computeLiveActivityPercent,
} from '../model.js';

describe('youtube/model', () => {
  test('progress and late events', () => {
    const current = { sessionId: 'B', revision: 4 };
    assert.equal(acceptSnapshot(current, { sessionId: 'A', revision: 9 }), current);
    assert.equal(acceptSnapshot(current, { sessionId: 'B', revision: 3 }), current);
    assert.deepEqual(
      progressSummary([{ outcome: 'saved' }, { outcome: 'skipped' }, { outcome: 'failed' }], 5),
      { processed: 3, percent: 60 },
    );
    assert.equal(progressSummary([], null).percent, null);
  });

  test('buildRequest parses mixed URLs, validates destination, and rejects invalid URLs', () => {
    const url = 'https://www.youtube.com/watch?v=AbCd1234567&list=PL123&si=tracking';
    const videoReq = buildRequest(url, 'video', { chatId: '-1001', quality: 1080, encrypt: false });
    assert.equal(videoReq.ok, true);
    assert.deepEqual(videoReq.command.source, { kind: 'video', id: 'AbCd1234567' });
    assert.equal(videoReq.command.config.folder, '/YouTube/Single Videos/');

    const plReq = buildRequest(url, 'playlist', { chatId: '-1001', quality: 720, encrypt: true, title: 'TẦN THƯƠNG' });
    assert.equal(plReq.ok, true);
    assert.deepEqual(plReq.command.source, { kind: 'playlist', id: 'PL123' });
    assert.equal(plReq.command.title, 'TẦN THƯƠNG');
    assert.equal(plReq.command.config.folder, '/YouTube/TẦN THƯƠNG/');
    assert.equal(plReq.command.config.encrypt, true);

    const noChat = buildRequest(url, 'video', { chatId: '', quality: 720, encrypt: false });
    assert.equal(noChat.ok, false);
    assert.equal(noChat.errorCode, 'MISSING_TARGET_VAULT');

    const badUrl = buildRequest('https://evil.example/watch?v=AbCd1234567', 'video', { chatId: '-1001', quality: 720, encrypt: false });
    assert.equal(badUrl.ok, false);
    assert.equal(badUrl.errorCode, 'INVALID_URL');
  });

  test('resolveYoutubeThumbnailUrl validates trusted HTTPS hosts and falls back safely', () => {
    assert.equal(
      resolveYoutubeThumbnailUrl('https://i.ytimg.com/vi/AbCd1234567/hqdefault.jpg', 'AbCd1234567'),
      'https://i.ytimg.com/vi/AbCd1234567/hqdefault.jpg',
    );
    assert.equal(
      resolveYoutubeThumbnailUrl('https://evil.example/thumb.jpg', 'AbCd1234567'),
      'https://i.ytimg.com/vi/AbCd1234567/mqdefault.jpg',
    );
    assert.equal(
      resolveYoutubeThumbnailUrl('javascript:alert(1)', 'AbCd1234567'),
      'https://i.ytimg.com/vi/AbCd1234567/mqdefault.jpg',
    );
    assert.equal(
      resolveYoutubeThumbnailUrl('http://i.ytimg.com/vi/AbCd1234567/hqdefault.jpg', 'AbCd1234567'),
      'https://i.ytimg.com/vi/AbCd1234567/mqdefault.jpg',
    );
    assert.equal(resolveYoutubeThumbnailUrl('https://evil.example/a.jpg', 'bad$id'), null);
    assert.equal(resolveYoutubeThumbnailUrl(null, null), null);
  });

  test('resolveVideoSizeForQuality and summarizeSelectedVideos compute exact and estimated sizes', () => {
    const exactVideo = { id: 'v1', qualitySizeBytes: { 720: 5000000, 1080: 12000000 }, durationSec: 60 };
    assert.deepEqual(resolveVideoSizeForQuality(exactVideo, 720), { bytes: 5000000, exact: true });

    const estVideo = { id: 'v2', durationSec: 60 };
    const est = resolveVideoSizeForQuality(estVideo, 720);
    assert.equal(est.exact, false);
    assert.ok(est.bytes > 0);

    assert.deepEqual(resolveVideoSizeForQuality({ id: 'v3' }, 720), { bytes: null, exact: false });

    const sum = summarizeSelectedVideos([exactVideo, estVideo], new Set(['v1', 'v2']), 720);
    assert.equal(sum.selectedCount, 2);
    assert.equal(sum.totalCount, 2);
    assert.equal(sum.exact, false);
    assert.equal(sum.totalBytes, 5000000 + est.bytes);

    const reqWithIds = buildRequest('https://www.youtube.com/playlist?list=PL123', 'playlist', {
      chatId: '-1001',
      quality: 720,
      encrypt: false,
      title: 'Test',
      selectedIds: ['v1'],
    });
    assert.deepEqual(reqWithIds.command.selectedIds, ['v1']);
  });

  test('getJobItemStatus maps skipped, saved, failed, active progress, and unstarted scan items', () => {
    assert.deepEqual(
      getJobItemStatus({ videoId: 'v1', stage: 'verify', outcome: 'skipped' }, null),
      { tone: 'success', key: 'ytOutcomeSkippedExisting', errorCode: null, percent: null },
    );
    assert.deepEqual(
      getJobItemStatus({ videoId: 'v2', stage: 'verify', outcome: 'saved' }, null),
      { tone: 'success', key: 'ytOutcome_saved', errorCode: null, percent: null },
    );
    assert.deepEqual(
      getJobItemStatus({ videoId: 'v3', stage: 'upload', outcome: 'failed', errorCode: 'UPLOAD_FAILED' }, null),
      { tone: 'danger', key: null, errorCode: 'UPLOAD_FAILED', percent: null },
    );
    assert.deepEqual(
      getJobItemStatus(
        { videoId: 'v4', stage: 'download', outcome: 'pending' },
        { videoId: 'v4', stage: 'download', bytes: 42, totalBytes: 100 },
      ),
      { tone: 'primary', key: 'ytStage_download', errorCode: null, percent: 42 },
    );
    assert.deepEqual(
      getJobItemStatus({ videoId: 'v5', stage: 'scan', outcome: 'pending' }, { videoId: 'v4', stage: 'download', bytes: 42, totalBytes: 100 }),
      { tone: 'muted', key: 'ytStatusQueued', errorCode: null, percent: null },
    );
  });

  test('resolveJobThumbnailVideoId, splitRecentJobs, classifyYoutubeQueueStage, and filterYoutubeActivityItems', () => {
    assert.equal(
      resolveJobThumbnailVideoId({ source: { kind: 'video', id: 'vid123' }, items: [] }),
      'vid123',
    );
    assert.equal(
      resolveJobThumbnailVideoId({ source: { kind: 'playlist', id: 'PL1' }, items: [{ videoId: 'firstVid' }] }),
      'firstVid',
    );
    assert.equal(resolveJobThumbnailVideoId({ source: { kind: 'playlist', id: 'PL1' }, items: [] }), null);

    const { errorJobs, historyJobs } = splitRecentJobs([
      { id: 'j1', status: 'completed', failedIds: [] },
      { id: 'j2', status: 'failed', failedIds: ['v1'] },
      { id: 'j3', status: 'partial', failedIds: ['v2'] },
      { id: 'j4', status: 'cancelled', failedIds: [] },
    ]);
    assert.deepEqual(errorJobs.map((j) => j.id), ['j2', 'j3']);
    assert.deepEqual(historyJobs.map((j) => j.id), ['j1', 'j3', 'j4']);

    assert.equal(classifyYoutubeQueueStage({ id: 'a' }, false, { stage: 'upload' }), 'waiting');
    assert.equal(classifyYoutubeQueueStage({ id: 'a' }, true, { stage: 'download' }), 'youtube');
    assert.equal(classifyYoutubeQueueStage({ id: 'a' }, true, { stage: 'merge' }), 'youtube');
    assert.equal(classifyYoutubeQueueStage({ id: 'a' }, true, { stage: 'upload' }), 'telegram');
    assert.equal(classifyYoutubeQueueStage({ id: 'a' }, true, { stage: 'encrypt' }), 'telegram');
    assert.equal(classifyYoutubeQueueStage({ id: 'a' }, true, { stage: 'verify' }), 'telegram');

    const rows = [
      { title: 'Kubernetes Deep Dive', dest: '/YouTube/DevOps/', stage: 'telegram' },
      { title: 'Rust Async Tokio', dest: '/YouTube/Rust/', stage: 'youtube' },
      { title: 'Podcast TechTalk', dest: '/YouTube/Podcast/', stage: 'waiting' },
    ];
    assert.equal(
      filterYoutubeActivityItems(rows, {
        query: 'rust',
        stageFilter: 'all',
        getTitle: (r) => r.title,
        getDest: (r) => r.dest,
        getStage: (r) => r.stage,
      }).length,
      1,
    );
    assert.equal(
      filterYoutubeActivityItems(rows, {
        query: '',
        stageFilter: 'telegram',
        getTitle: (r) => r.title,
        getDest: (r) => r.dest,
        getStage: (r) => r.stage,
      }).length,
      1,
    );
  });

  test('flattenYoutubeActivity splits playlist items into flat per-video Queue, Errors, and History rows', () => {
    const snap = {
      progress: { videoId: 'v3', stage: 'upload', bytes: 50, totalBytes: 100 },
      active: {
        id: 'job-pl',
        source: { kind: 'playlist', id: 'PL1' },
        title: 'My Playlist',
        config: { chatId: '-1001', folder: '/YouTube/PL/', quality: 1080, encrypt: false },
        status: 'running',
        items: [
          { videoId: 'v1', title: 'Ep 1', stage: 'download', outcome: 'failed', errorCode: 'DOWNLOAD_FAILED', errorDetail: 'HTTP 403' },
          { videoId: 'v2', title: 'Ep 2', stage: 'verify', outcome: 'saved' },
          { videoId: 'v3', title: 'Ep 3', stage: 'upload', outcome: 'pending' },
          { videoId: 'v4', title: 'Ep 4', stage: 'scan', outcome: 'pending' },
        ],
      },
      queued: [
        {
          id: 'job-unscanned',
          source: { kind: 'playlist', id: 'PL2' },
          title: 'Queued Playlist',
          config: { chatId: '-1001', folder: '/YouTube/PL2/', quality: 720, encrypt: false },
          status: 'queued',
          items: [],
        },
      ],
      recent: [],
    };

    const { queueRows, errorRows, historyRows } = flattenYoutubeActivity(snap);
    assert.deepEqual(queueRows.map((r) => r.videoId), ['v3', 'v4', null]);
    assert.equal(queueRows[0].isActiveVideo, true);
    assert.equal(classifyYoutubeQueueRowStage(queueRows[0], snap.progress), 'telegram');
    assert.equal(classifyYoutubeQueueRowStage(queueRows[1], snap.progress), 'waiting');
    assert.equal(errorRows.length, 1);
    assert.equal(errorRows[0].videoId, 'v1');
    assert.equal(errorRows[0].errorDetail, 'HTTP 403');
    assert.equal(errorRows[0].isTerminal, false);
    assert.equal(historyRows.length, 1);
    assert.equal(historyRows[0].videoId, 'v2');
  });

  test('resolveYoutubePipelineState handles scan, download, merge, encrypt, upload, and verify', () => {
    // scan
    const scan = resolveYoutubePipelineState({ stage: 'scan', encrypt: false });
    assert.equal(scan.stage, 'scan');
    assert.equal(scan.indeterminate, true);
    assert.equal(scan.percent, null);
    assert.equal(scan.badgeText, 'yt-dlp');
    assert.equal(scan.tone, 'primary');
    assert.equal(scan.labelKey, 'ytStage_scan');
    assert.equal(scan.detailKey, 'ytStageDetailScan');
    assert.deepEqual(scan.steps.map((s) => [s.id, s.status]), [
      ['download', 'pending'],
      ['merge', 'pending'],
      ['upload', 'pending'],
    ]);

    // download without totalBytes
    const dlUnknown = resolveYoutubePipelineState({ stage: 'download', bytes: 100, totalBytes: null });
    assert.equal(dlUnknown.indeterminate, true);
    assert.equal(dlUnknown.percent, null);
    assert.equal(dlUnknown.steps[0].status, 'active');

    const dlZero = resolveYoutubePipelineState({ stage: 'download', bytes: 0, totalBytes: 0 });
    assert.equal(dlZero.indeterminate, true);
    assert.equal(dlZero.percent, null);

    // download with valid totalBytes
    const dl = resolveYoutubePipelineState({ stage: 'download', bytes: 42, totalBytes: 100 });
    assert.equal(dl.indeterminate, false);
    assert.equal(dl.percent, 42);
    assert.equal(dl.tone, 'primary');
    assert.equal(dl.detailKey, 'ytPipelineYoutubeLabel');
    assert.equal(dl.badgeText, null);
    assert.deepEqual(dl.steps.map((s) => [s.id, s.status]), [
      ['download', 'active'],
      ['merge', 'pending'],
      ['upload', 'pending'],
    ]);

    // merge always indeterminate even when totalBytes > 0
    const merge = resolveYoutubePipelineState({ stage: 'merge', bytes: 0, totalBytes: 500 });
    assert.equal(merge.indeterminate, true);
    assert.equal(merge.percent, null);
    assert.equal(merge.tone, 'warning');
    assert.equal(merge.badgeText, 'FFmpeg');
    assert.equal(merge.detailKey, 'ytStageDetailMerge');
    assert.deepEqual(merge.steps.map((s) => [s.id, s.status]), [
      ['download', 'done'],
      ['merge', 'active'],
      ['upload', 'pending'],
    ]);

    // encrypt stage includes 4 steps even if encrypt flag omitted
    const encrypt = resolveYoutubePipelineState({ stage: 'encrypt', encrypt: false, totalBytes: 500 });
    assert.equal(encrypt.indeterminate, true);
    assert.equal(encrypt.percent, null);
    assert.equal(encrypt.tone, 'primary');
    assert.equal(encrypt.badgeText, 'TVENC');
    assert.equal(encrypt.detailKey, 'ytStageDetailEncrypt');
    assert.deepEqual(encrypt.steps.map((s) => [s.id, s.status]), [
      ['download', 'done'],
      ['merge', 'done'],
      ['encrypt', 'active'],
      ['upload', 'pending'],
    ]);

    // upload with encrypt: false vs encrypt: true (and clamped percent)
    const upPlain = resolveYoutubePipelineState({ stage: 'upload', encrypt: false, bytes: 120, totalBytes: 100 });
    assert.equal(upPlain.indeterminate, false);
    assert.equal(upPlain.percent, 100);
    assert.equal(upPlain.tone, 'success');
    assert.equal(upPlain.detailKey, 'ytStageDetailUpload');
    assert.deepEqual(upPlain.steps.map((s) => [s.id, s.status]), [
      ['download', 'done'],
      ['merge', 'done'],
      ['upload', 'active'],
    ]);

    const upEnc = resolveYoutubePipelineState({ stage: 'upload', encrypt: true, bytes: 68, totalBytes: 100 });
    assert.equal(upEnc.percent, 68);
    assert.deepEqual(upEnc.steps.map((s) => [s.id, s.status]), [
      ['download', 'done'],
      ['merge', 'done'],
      ['encrypt', 'done'],
      ['upload', 'active'],
    ]);

    // verify
    const verify = resolveYoutubePipelineState({ stage: 'verify', encrypt: false });
    assert.equal(verify.indeterminate, true);
    assert.equal(verify.percent, null);
    assert.equal(verify.tone, 'success');
    assert.equal(verify.detailKey, 'ytStageDetailVerify');
    assert.deepEqual(verify.steps.map((s) => [s.id, s.status]), [
      ['download', 'done'],
      ['merge', 'done'],
      ['upload', 'done'],
    ]);
  });

  test('flattenYoutubeActivity supports concurrent activeJobs and progressByVideoId', () => {
    const snap = {
      progress: { videoId: 'v1', stage: 'download', bytes: 20, totalBytes: 100, speedBps: 50 },
      progressByVideoId: {
        v1: { videoId: 'v1', stage: 'download', bytes: 20, totalBytes: 100, speedBps: 50 },
        v2: { videoId: 'v2', stage: 'upload', bytes: 60, totalBytes: 100, speedBps: 90, uploaderLabel: 'Bot #1', uploaderType: 'bot' },
        v3: { videoId: 'v3', stage: 'merge', bytes: 0, totalBytes: 200, speedBps: 0 },
      },
      active: null,
      activeJobs: [
        {
          id: 'job-pl',
          source: { kind: 'playlist', id: 'PL1' },
          title: 'PL1',
          config: { chatId: '-1001', folder: '/YouTube/PL1/', quality: 1080, encrypt: false },
          status: 'running',
          items: [
            { videoId: 'v1', title: 'V1', stage: 'download', outcome: 'pending' },
            { videoId: 'v2', title: 'V2', stage: 'upload', outcome: 'pending' },
            { videoId: 'v4', title: 'V4', stage: 'scan', outcome: 'pending' },
          ],
        },
        {
          id: 'job-single',
          source: { kind: 'video', id: 'v3' },
          title: 'V3',
          config: { chatId: '-1001', folder: '/YouTube/V3/', quality: 720, encrypt: false },
          status: 'running',
          items: [
            { videoId: 'v3', title: 'V3', stage: 'merge', outcome: 'pending' },
          ],
        },
      ],
      queued: [],
      recent: [],
    };

    const { queueRows } = flattenYoutubeActivity(snap);
    const byId = Object.fromEntries(queueRows.map((r) => [r.videoId, r]));
    assert.equal(byId.v1.isActiveVideo, true);
    assert.equal(byId.v2.isActiveVideo, true);
    assert.equal(byId.v3.isActiveVideo, true);
    assert.equal(byId.v4.isActiveVideo, false);
    assert.equal(byId.v2.progress?.uploaderLabel, 'Bot #1');
    assert.equal(classifyYoutubeQueueRowStage(byId.v1, snap.progress), 'youtube');
    assert.equal(classifyYoutubeQueueRowStage(byId.v2, snap.progress), 'telegram');
    assert.equal(classifyYoutubeQueueRowStage(byId.v3, snap.progress), 'youtube');
    assert.equal(classifyYoutubeQueueRowStage(byId.v4, snap.progress), 'waiting');
  });

  test('filterNewAutoQueueSources deduplicates sources and skips in-flight keys', () => {
    const extracted = extractSourcesFromText(
      'https://www.youtube.com/playlist?list=PL1 https://youtu.be/V1 https://www.youtube.com/playlist?list=PL2',
    );
    const inFlight = new Set(['playlist:PL1']);
    const next = filterNewAutoQueueSources(extracted.sources, inFlight);
    assert.deepEqual(next, [
      { kind: 'video', id: 'V1' },
      { kind: 'playlist', id: 'PL2' },
    ]);

    const withDupes = filterNewAutoQueueSources(
      [
        { kind: 'playlist', id: 'PL2' },
        { kind: 'playlist', id: 'PL2' },
        null,
        { kind: 'playlist', id: '' },
      ],
      inFlight,
    );
    assert.deepEqual(withDupes, [{ kind: 'playlist', id: 'PL2' }]);
  });

  test('computeLiveActivityPercent blends completed and in-flight item progress across active jobs', () => {
    const bigPlaylist = {
      id: 'job-big',
      total: 100,
      items: [
        { videoId: 'v1', outcome: 'pending', stage: 'download' },
        { videoId: 'v2', outcome: 'pending', stage: 'download' },
        ...Array.from({ length: 98 }, (_, i) => ({ videoId: `rest_${i}`, outcome: 'pending', stage: 'scan' })),
      ],
    };
    const progressMap = {
      v1: { videoId: 'v1', stage: 'download', bytes: 80, totalBytes: 100 },
      v2: { videoId: 'v2', stage: 'upload', bytes: 50, totalBytes: 100 },
    };
    // 0 completed, yet active bytes > 0 -> must show >= 1% (not stuck at 0%)
    const pct = computeLiveActivityPercent([bigPlaylist], progressMap);
    assert.ok(pct >= 1, `expected >= 1, got ${pct}`);

    const mixedJobs = [
      {
        id: 'j1',
        total: 4,
        items: [
          { videoId: 'a1', outcome: 'saved' },
          { videoId: 'a2', outcome: 'skipped' },
          { videoId: 'a3', outcome: 'pending' },
          { videoId: 'a4', outcome: 'pending' },
        ],
      },
      {
        id: 'j2',
        total: 2,
        items: [
          { videoId: 'b1', outcome: 'saved' },
          { videoId: 'b2', outcome: 'pending' },
        ],
      },
    ];
    // (1 + 1 + 0.55 + 0 + 1 + 0) / 6 = 3.55 / 6 = 59%
    assert.equal(
      computeLiveActivityPercent(mixedJobs, { a3: { videoId: 'a3', stage: 'merge', bytes: 0, totalBytes: null } }),
      59,
    );

    assert.equal(computeLiveActivityPercent([], {}), null);
    assert.equal(computeLiveActivityPercent([{ id: 'u', total: null, items: [] }], {}), null);
  });
});
