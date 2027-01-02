function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/**
 * Filters and sorts playlist rows for the Playlist tab.
 */
export function selectPlaylists(rows, { query = '', status = 'all', sort = 'recent', locale = 'vi' } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const needle = normalizeSearchText(query);

  const filtered = list.filter((row) => {
    if (status && status !== 'all' && row?.status !== status) return false;
    if (needle && !normalizeSearchText(row?.title).includes(needle)) return false;
    return true;
  });

  const sorted = [...filtered];
  if (sort === 'name') {
    sorted.sort((a, b) => String(a?.title || '').localeCompare(String(b?.title || ''), locale || 'vi'));
  } else {
    sorted.sort((a, b) => {
      const ta = a?.lastSyncAt ? Date.parse(a.lastSyncAt) : 0;
      const tb = b?.lastSyncAt ? Date.parse(b.lastSyncAt) : 0;
      if (tb !== ta) return tb - ta;
      return String(a?.title || '').localeCompare(String(b?.title || ''), locale || 'vi');
    });
  }
  return sorted;
}

/**
 * Determines lock state, linked jobId, and retry eligibility for a playlist row.
 */
export function actionsFor(row, snapshot) {
  const pid = row?.id;
  if (!pid || !snapshot) return { locked: false, jobId: null, canRetry: false };

  const active = snapshot.active;
  if (active && active.source?.kind === 'playlist' && active.source?.id === pid) {
    return { locked: true, jobId: active.id, canRetry: false };
  }

  const queued = Array.isArray(snapshot.queued)
    ? snapshot.queued.find((j) => j?.source?.kind === 'playlist' && j?.source?.id === pid)
    : null;
  if (queued) {
    return { locked: true, jobId: queued.id, canRetry: false };
  }

  const latestRecent = Array.isArray(snapshot.recent)
    ? snapshot.recent.find((j) => j?.source?.kind === 'playlist' && j?.source?.id === pid)
    : null;

  const canRetry = Boolean(
    latestRecent &&
    latestRecent.retryAllowed !== false &&
    Array.isArray(latestRecent.failedIds) &&
    latestRecent.failedIds.length > 0,
  );

  return {
    locked: false,
    jobId: canRetry ? latestRecent.id : null,
    canRetry,
  };
}
