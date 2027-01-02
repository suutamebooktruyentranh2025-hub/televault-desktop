const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { ALLOWED_QUALITIES, DEFAULT_QUALITY } = require('./types');

const NON_TERMINAL_STATUSES = new Set(['queued', 'scanning', 'running', 'pausing', 'paused', 'interrupted', 'blocked']);
const RECOVERABLE_RUNNING_STATUSES = ['scanning', 'running', 'pausing'];

function createStoreError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function defaultPrefs() {
  return {
    chatId: null,
    quality: DEFAULT_QUALITY,
    encrypt: false,
    customVideoFolder: null,
    customPlaylistFolder: null,
    tempDir: null,
    dedupeAcrossPlaylists: true,
  };
}

function sanitizePrefs(raw) {
  const q = Number(raw?.quality);
  return {
    chatId: raw?.chatId != null && String(raw.chatId).trim() !== '' ? String(raw.chatId).trim() : null,
    quality: ALLOWED_QUALITIES.includes(q) ? q : DEFAULT_QUALITY,
    encrypt: Boolean(raw?.encrypt),
    customVideoFolder: raw?.customVideoFolder ? String(raw.customVideoFolder).trim() : null,
    customPlaylistFolder: raw?.customPlaylistFolder ? String(raw.customPlaylistFolder).trim() : null,
    tempDir: typeof raw?.tempDir === 'string' && raw.tempDir.trim() ? raw.tempDir.trim() : null,
    dedupeAcrossPlaylists: raw?.dedupeAcrossPlaylists === undefined ? true : Boolean(raw.dedupeAcrossPlaylists),
  };
}

function safeJsonParse(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function applyMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS prefs (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      chat_id TEXT,
      quality INTEGER NOT NULL DEFAULT 1080,
      encrypt INTEGER NOT NULL DEFAULT 0,
      custom_video_folder TEXT,
      custom_playlist_folder TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      config_json TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      total INTEGER,
      known_video_ids_json TEXT NOT NULL DEFAULT '[]',
      thumbnail_url TEXT,
      last_sync_at TEXT,
      status TEXT NOT NULL DEFAULT 'never_synced',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jobs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT UNIQUE NOT NULL,
      source_kind TEXT NOT NULL,
      source_id TEXT NOT NULL,
      title TEXT,
      chat_id TEXT NOT NULL,
      folder TEXT NOT NULL,
      config_json TEXT NOT NULL,
      status TEXT NOT NULL,
      total INTEGER,
      failed_ids_json TEXT NOT NULL DEFAULT '[]',
      retry_allowed INTEGER NOT NULL DEFAULT 1,
      error_code TEXT,
      created_at TEXT NOT NULL,
      ended_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_active_key
      ON jobs (source_kind, source_id, chat_id, folder, status);

    CREATE TABLE IF NOT EXISTS job_items (
      job_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      video_id TEXT NOT NULL,
      title TEXT NOT NULL,
      stage TEXT NOT NULL DEFAULT 'scan',
      outcome TEXT NOT NULL DEFAULT 'pending',
      error_code TEXT,
      error_detail TEXT,
      dest_path TEXT,
      bytes INTEGER NOT NULL DEFAULT 0,
      total_bytes INTEGER,
      PRIMARY KEY (job_id, ordinal),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );
  `);

  const cols = db.prepare('PRAGMA table_info(playlists)').all();
  if (!cols.some((c) => c.name === 'thumbnail_url')) {
    db.exec('ALTER TABLE playlists ADD COLUMN thumbnail_url TEXT');
  }

  const prefCols = db.prepare('PRAGMA table_info(prefs)').all();
  if (!prefCols.some((c) => c.name === 'temp_dir')) {
    db.exec('ALTER TABLE prefs ADD COLUMN temp_dir TEXT');
  }
  if (!prefCols.some((c) => c.name === 'dedupe_across_playlists')) {
    db.exec('ALTER TABLE prefs ADD COLUMN dedupe_across_playlists INTEGER NOT NULL DEFAULT 1');
  }

  const itemCols = db.prepare('PRAGMA table_info(job_items)').all();
  if (!itemCols.some((c) => c.name === 'error_detail')) {
    db.exec('ALTER TABLE job_items ADD COLUMN error_detail TEXT');
  }
}

function rowToPlaylist(row) {
  return {
    id: row.id,
    title: row.title,
    config: safeJsonParse(row.config_json, { chatId: '', folder: '/YouTube/', quality: DEFAULT_QUALITY, encrypt: false }),
    revision: Number(row.revision) || 1,
    total: row.total == null ? null : Number(row.total),
    synced: 0,
    knownVideoIds: safeJsonParse(row.known_video_ids_json, []),
    thumbnailUrl: row.thumbnail_url || null,
    lastSyncAt: row.last_sync_at || null,
    status: row.status || 'never_synced',
  };
}

function rowToItem(row) {
  return {
    videoId: row.video_id,
    title: row.title,
    stage: row.stage,
    outcome: row.outcome,
    errorCode: row.error_code || null,
    errorDetail: row.error_detail || null,
    destPath: row.dest_path || null,
    bytes: Number(row.bytes) || 0,
    totalBytes: row.total_bytes == null ? null : Number(row.total_bytes),
  };
}

function rowToJob(row, items) {
  return {
    id: row.id,
    source: { kind: row.source_kind, id: row.source_id },
    title: row.title || row.source_id,
    config: safeJsonParse(row.config_json, { chatId: row.chat_id, folder: row.folder, quality: DEFAULT_QUALITY, encrypt: false }),
    status: row.status,
    total: row.total == null ? null : Number(row.total),
    items: items || [],
    failedIds: safeJsonParse(row.failed_ids_json, []),
    retryAllowed: Boolean(row.retry_allowed),
    errorCode: row.error_code || null,
    createdAt: row.created_at,
    endedAt: row.ended_at || null,
  };
}

/**
 * Opens the per-account YouTube sync SQLite database at `<accountDir>/youtube.sqlite`.
 * @param {string} accountDir
 */
function openStore(accountDir) {
  fs.mkdirSync(accountDir, { recursive: true });
  const dbPath = path.join(accountDir, 'youtube.sqlite');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  applyMigrations(db);

  function getPrefs() {
    const row = db.prepare('SELECT * FROM prefs WHERE id = 1').get();
    if (!row) return defaultPrefs();
    return sanitizePrefs({
      chatId: row.chat_id,
      quality: row.quality,
      encrypt: Boolean(row.encrypt),
      customVideoFolder: row.custom_video_folder,
      customPlaylistFolder: row.custom_playlist_folder,
      tempDir: row.temp_dir,
      dedupeAcrossPlaylists: row.dedupe_across_playlists == null ? true : Boolean(row.dedupe_across_playlists),
    });
  }

  function savePrefs(prefs) {
    const clean = sanitizePrefs(prefs);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO prefs (id, chat_id, quality, encrypt, custom_video_folder, custom_playlist_folder, temp_dir, dedupe_across_playlists, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        chat_id = excluded.chat_id,
        quality = excluded.quality,
        encrypt = excluded.encrypt,
        custom_video_folder = excluded.custom_video_folder,
        custom_playlist_folder = excluded.custom_playlist_folder,
        temp_dir = excluded.temp_dir,
        dedupe_across_playlists = excluded.dedupe_across_playlists,
        updated_at = excluded.updated_at
    `).run(
      clean.chatId,
      clean.quality,
      clean.encrypt ? 1 : 0,
      clean.customVideoFolder,
      clean.customPlaylistFolder,
      clean.tempDir,
      clean.dedupeAcrossPlaylists ? 1 : 0,
      now,
    );
    return clean;
  }

  const savePlaylistTx = db.transaction((record, expectedRevision) => {
    const now = new Date().toISOString();
    const existing = db.prepare('SELECT * FROM playlists WHERE id = ?').get(record.id);
    if (!existing) {
      if (expectedRevision != null && Number(expectedRevision) !== 0) {
        throw createStoreError('REVISION_CONFLICT', 'Playlist does not exist at expected revision');
      }
      db.prepare(`
        INSERT INTO playlists (id, title, config_json, revision, total, known_video_ids_json, thumbnail_url, last_sync_at, status, created_at, updated_at)
        VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        String(record.id),
        String(record.title || record.id),
        JSON.stringify(record.config),
        record.total == null ? null : Number(record.total),
        JSON.stringify(Array.isArray(record.knownVideoIds) ? record.knownVideoIds : []),
        record.thumbnailUrl || null,
        record.lastSyncAt || null,
        record.status || 'never_synced',
        now,
        now,
      );
      return rowToPlaylist(db.prepare('SELECT * FROM playlists WHERE id = ?').get(record.id));
    }

    if (expectedRevision != null && Number(existing.revision) !== Number(expectedRevision)) {
      throw createStoreError('REVISION_CONFLICT', 'Playlist revision mismatch');
    }

    const nextRev = Number(existing.revision) + 1;
    db.prepare(`
      UPDATE playlists
      SET title = ?, config_json = ?, revision = ?, total = ?, known_video_ids_json = ?, thumbnail_url = ?, last_sync_at = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(
      String(record.title ?? existing.title),
      JSON.stringify(record.config ?? safeJsonParse(existing.config_json, {})),
      nextRev,
      record.total === undefined ? existing.total : (record.total == null ? null : Number(record.total)),
      JSON.stringify(
        record.knownVideoIds !== undefined
          ? (Array.isArray(record.knownVideoIds) ? record.knownVideoIds : [])
          : safeJsonParse(existing.known_video_ids_json, []),
      ),
      record.thumbnailUrl === undefined ? (existing.thumbnail_url || null) : (record.thumbnailUrl || null),
      record.lastSyncAt === undefined ? existing.last_sync_at : (record.lastSyncAt || null),
      record.status ?? existing.status,
      now,
      String(record.id),
    );
    return rowToPlaylist(db.prepare('SELECT * FROM playlists WHERE id = ?').get(record.id));
  });

  function savePlaylist(record, expectedRevision) {
    return savePlaylistTx(record, expectedRevision);
  }

  const removePlaylistTx = db.transaction((id) => {
    const pid = String(id);
    db.prepare('DELETE FROM playlists WHERE id = ?').run(pid);
    db.prepare(
      "UPDATE jobs SET retry_allowed = 0 WHERE source_kind = 'playlist' AND source_id = ?",
    ).run(pid);
  });

  function removePlaylist(id) {
    removePlaylistTx(id);
  }

  function replaceItems(jobId, items) {
    db.prepare('DELETE FROM job_items WHERE job_id = ?').run(jobId);
    const stmt = db.prepare(`
      INSERT INTO job_items (job_id, ordinal, video_id, title, stage, outcome, error_code, error_detail, dest_path, bytes, total_bytes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    (Array.isArray(items) ? items : []).forEach((it, idx) => {
      stmt.run(
        jobId,
        idx,
        String(it.videoId),
        String(it.title || 'YouTube Video'),
        it.stage || 'scan',
        it.outcome || 'pending',
        it.errorCode || null,
        it.errorDetail ? String(it.errorDetail).slice(0, 2000) : null,
        it.destPath || null,
        Number(it.bytes) || 0,
        it.totalBytes == null ? null : Number(it.totalBytes),
      );
    });
  }

  const enqueueTx = db.transaction((job) => {
    const sourceKind = String(job.source?.kind);
    const sourceId = String(job.source?.id);
    const chatId = String(job.config?.chatId ?? '');
    const folder = String(job.config?.folder ?? '');

    const dup = db.prepare(`
      SELECT id, status FROM jobs
      WHERE source_kind = ? AND source_id = ? AND chat_id = ? AND folder = ?
      ORDER BY seq DESC
    `).all(sourceKind, sourceId, chatId, folder)
      .find((row) => NON_TERMINAL_STATUSES.has(row.status));

    if (dup) {
      const err = createStoreError('DUPLICATE_JOB', 'A job for this source and destination is already active or queued');
      err.jobId = dup.id;
      throw err;
    }

    const createdAt = job.createdAt || new Date().toISOString();
    db.prepare(`
      INSERT INTO jobs (id, source_kind, source_id, title, chat_id, folder, config_json, status, total, failed_ids_json, retry_allowed, error_code, created_at, ended_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(job.id),
      sourceKind,
      sourceId,
      job.title ? String(job.title) : null,
      chatId,
      folder,
      JSON.stringify(job.config),
      job.status || 'queued',
      job.total == null ? null : Number(job.total),
      JSON.stringify(Array.isArray(job.failedIds) ? job.failedIds : []),
      job.retryAllowed === false ? 0 : 1,
      job.errorCode || null,
      createdAt,
      job.endedAt || null,
    );

    if (Array.isArray(job.items) && job.items.length > 0) {
      replaceItems(String(job.id), job.items);
    }
  });

  function enqueue(job) {
    enqueueTx(job);
    return job;
  }

  const updateJobTx = db.transaction((job) => {
    const existing = db.prepare('SELECT id FROM jobs WHERE id = ?').get(String(job.id));
    if (!existing) return null;
    // Note: config_json, source_kind, source_id, chat_id, folder are intentionally immutable after creation.
    db.prepare(`
      UPDATE jobs
      SET title = ?, status = ?, total = ?, failed_ids_json = ?, error_code = ?, ended_at = ?
      WHERE id = ?
    `).run(
      job.title ? String(job.title) : null,
      String(job.status),
      job.total == null ? null : Number(job.total),
      JSON.stringify(Array.isArray(job.failedIds) ? job.failedIds : []),
      job.errorCode || null,
      job.endedAt || null,
      String(job.id),
    );
    if (Array.isArray(job.items)) {
      replaceItems(String(job.id), job.items);
    }
    return true;
  });

  function updateJob(job) {
    updateJobTx(job);
    return job;
  }

  function read() {
    const prefs = getPrefs();
    const playlists = db.prepare('SELECT * FROM playlists ORDER BY title COLLATE NOCASE ASC').all().map(rowToPlaylist);
    const jobRows = db.prepare('SELECT * FROM jobs ORDER BY seq ASC').all();
    const itemsStmt = db.prepare('SELECT * FROM job_items WHERE job_id = ? ORDER BY ordinal ASC');
    const jobs = jobRows.map((row) => rowToJob(row, itemsStmt.all(row.id).map(rowToItem)));
    return { prefs, playlists, jobs };
  }

  function recover() {
    const placeholders = RECOVERABLE_RUNNING_STATUSES.map(() => '?').join(',');
    const res = db.prepare(
      `UPDATE jobs SET status = 'interrupted' WHERE status IN (${placeholders})`,
    ).run(...RECOVERABLE_RUNNING_STATUSES);
    return { interruptedCount: res.changes };
  }

  const deleteJobsTx = db.transaction((jobIds) => {
    const cleanIds = Array.from(
      new Set((Array.isArray(jobIds) ? jobIds : []).map((id) => String(id ?? '').trim()).filter(Boolean)),
    );
    if (cleanIds.length === 0) return { deletedCount: 0 };
    const stmt = db.prepare(
      "DELETE FROM jobs WHERE id = ? AND status IN ('completed', 'partial', 'failed', 'cancelled')",
    );
    let deletedCount = 0;
    for (const id of cleanIds) {
      const res = stmt.run(id);
      deletedCount += res.changes;
    }
    return { deletedCount };
  });

  function deleteJobs(jobIds) {
    return deleteJobsTx(jobIds);
  }

  const deleteJobItemsTx = db.transaction((entries) => {
    const list = Array.isArray(entries) ? entries : [];
    if (list.length === 0) return { deletedCount: 0 };
    const terminalCheck = db.prepare(
      "SELECT id FROM jobs WHERE id = ? AND status IN ('completed', 'partial', 'failed', 'cancelled')",
    );
    const deleteItemStmt = db.prepare('DELETE FROM job_items WHERE job_id = ? AND video_id = ?');
    const countItemsStmt = db.prepare('SELECT COUNT(*) AS cnt FROM job_items WHERE job_id = ?');
    const deleteJobStmt = db.prepare(
      "DELETE FROM jobs WHERE id = ? AND status IN ('completed', 'partial', 'failed', 'cancelled')",
    );

    let deletedCount = 0;
    const touchedJobIds = new Set();

    for (const entry of list) {
      const jobId = String(entry?.jobId ?? '').trim();
      const videoId = entry?.videoId != null && String(entry.videoId).trim() !== ''
        ? String(entry.videoId).trim()
        : null;
      if (!jobId) continue;
      if (!terminalCheck.get(jobId)) continue;

      if (videoId) {
        const res = deleteItemStmt.run(jobId, videoId);
        deletedCount += res.changes;
        touchedJobIds.add(jobId);
      } else {
        const res = deleteJobStmt.run(jobId);
        deletedCount += res.changes;
      }
    }

    for (const jobId of touchedJobIds) {
      const row = countItemsStmt.get(jobId);
      if (!row || Number(row.cnt) === 0) {
        deleteJobStmt.run(jobId);
      }
    }

    return { deletedCount };
  });

  function deleteJobItems(entries) {
    return deleteJobItemsTx(entries);
  }

  const clearRecentJobsTx = db.transaction((scope) => {
    let deletedCount = 0;
    if (scope === 'errors') {
      const delItems = db.prepare(`
        DELETE FROM job_items
        WHERE outcome = 'failed'
          AND job_id IN (SELECT id FROM jobs WHERE status IN ('completed', 'partial', 'failed', 'cancelled'))
      `).run();
      deletedCount += delItems.changes;
      const delJobs = db.prepare(`
        DELETE FROM jobs
        WHERE status = 'failed'
           OR (status IN ('completed', 'partial', 'cancelled') AND NOT EXISTS (SELECT 1 FROM job_items WHERE job_items.job_id = jobs.id))
      `).run();
      deletedCount += delJobs.changes;
    } else if (scope === 'history') {
      const delItems = db.prepare(`
        DELETE FROM job_items
        WHERE outcome IN ('saved', 'skipped')
          AND job_id IN (SELECT id FROM jobs WHERE status IN ('completed', 'partial', 'failed', 'cancelled'))
      `).run();
      deletedCount += delItems.changes;
      const delJobs = db.prepare(`
        DELETE FROM jobs
        WHERE status IN ('completed', 'cancelled')
           OR (status = 'partial' AND NOT EXISTS (SELECT 1 FROM job_items WHERE job_items.job_id = jobs.id))
      `).run();
      deletedCount += delJobs.changes;
    } else {
      const delAll = db.prepare(
        "DELETE FROM jobs WHERE status IN ('completed', 'partial', 'failed', 'cancelled')",
      ).run();
      deletedCount += delAll.changes;
    }
    return { deletedCount };
  });

  function clearRecentJobs(scope = 'all') {
    return clearRecentJobsTx(scope);
  }

  const clearFailedVideoTx = db.transaction((videoId, chatId, folder) => {
    const vid = String(videoId ?? '').trim();
    const cid = String(chatId ?? '').trim();
    const fld = String(folder ?? '').trim();
    if (!vid || !cid || !fld) return { deletedCount: 0 };

    const affected = db.prepare(`
      SELECT DISTINCT ji.job_id AS jobId
      FROM job_items ji
      INNER JOIN jobs j ON j.id = ji.job_id
      WHERE ji.video_id = ?
        AND ji.outcome = 'failed'
        AND j.chat_id = ?
        AND j.folder = ?
        AND j.status IN ('completed', 'partial', 'failed', 'cancelled')
    `).all(vid, cid, fld);

    if (affected.length === 0) return { deletedCount: 0 };

    const deleteItemStmt = db.prepare(
      "DELETE FROM job_items WHERE job_id = ? AND video_id = ? AND outcome = 'failed'",
    );
    const countItemsStmt = db.prepare('SELECT COUNT(*) AS cnt FROM job_items WHERE job_id = ?');
    const getFailedIdsStmt = db.prepare("SELECT video_id FROM job_items WHERE job_id = ? AND outcome = 'failed'");
    const updateFailedIdsStmt = db.prepare('UPDATE jobs SET failed_ids_json = ? WHERE id = ?');
    const deleteJobStmt = db.prepare(
      "DELETE FROM jobs WHERE id = ? AND status IN ('completed', 'partial', 'failed', 'cancelled')",
    );

    let deletedCount = 0;
    for (const row of affected) {
      const res = deleteItemStmt.run(row.jobId, vid);
      deletedCount += res.changes;
      const countRow = countItemsStmt.get(row.jobId);
      if (!countRow || Number(countRow.cnt) === 0) {
        deleteJobStmt.run(row.jobId);
      } else {
        const remainingFailed = getFailedIdsStmt.all(row.jobId).map((r) => r.video_id);
        updateFailedIdsStmt.run(JSON.stringify(remainingFailed), row.jobId);
      }
    }

    return { deletedCount };
  });

  function clearFailedVideo(videoId, chatId, folder) {
    return clearFailedVideoTx(videoId, chatId, folder);
  }

  function close() {
    db.close();
  }

  return {
    getPrefs,
    savePrefs,
    savePlaylist,
    removePlaylist,
    enqueue,
    updateJob,
    deleteJobs,
    deleteJobItems,
    clearFailedVideo,
    clearRecentJobs,
    read,
    recover,
    close,
  };
}

module.exports = { openStore };
