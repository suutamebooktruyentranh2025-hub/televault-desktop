const STATUS_ORDER = { running: 0, queued: 1, paused: 2, failed: 3, done: 4 };

export const TRANSFER_MONITOR_SECTIONS = Object.freeze(['transfers', 'youtube', 'gdrive']);
const TRANSFER_MONITOR_SECTION_SET = new Set(TRANSFER_MONITOR_SECTIONS);

/**
 * Determine whether the floating UploadActivityPanel should be shown for the active section.
 * Hidden on sections that already provide dedicated transfer/pipeline monitoring unless an
 * active Vault folder download banner (folderProgress) is in progress.
 *
 * @param {{ section?: string | null, folderProgress?: object | null }} [options]
 * @returns {boolean}
 */
export function shouldShowUploadActivityPanel({ section, folderProgress = null } = {}) {
  if (folderProgress) return true;
  return !TRANSFER_MONITOR_SECTION_SET.has(section);
}

/**
 * Filter out cancelled tasks and sort by status priority.
 *
 * @param {Array<object>} tasks
 * @returns {Array<object>}
 */
export function sortTransferTasks(tasks) {
  return [...(Array.isArray(tasks) ? tasks : [])]
    .filter((task) => task && task.status !== 'cancelled')
    .sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9));
}

function matchesFilter(task, normalizedQuery, kindFilter) {
  if (kindFilter && kindFilter !== 'all' && task.kind !== kindFilter) {
    return false;
  }
  if (!normalizedQuery) return true;
  const label = String(task.label || '').toLowerCase();
  const vaultPath = String(task.metadata?.vaultPath || '').toLowerCase();
  return label.includes(normalizedQuery) || vaultPath.includes(normalizedQuery);
}

/**
 * Compute sorted/filtered active, failed, history & finished transfer lists
 * and aggregate separated download/upload speeds and progress.
 *
 * @param {Array<object>} tasks
 * @param {string} [query='']
 * @param {'all' | 'upload' | 'download'} [kindFilter='all']
 */
export function summarizeTransferTasks(tasks, query = '', kindFilter = 'all') {
  const sorted = sortTransferTasks(tasks);
  const active = sorted.filter(
    (task) => task.status === 'running' || task.status === 'queued' || task.status === 'paused',
  );
  const failed = sorted.filter((task) => task.status === 'failed');
  const history = sorted.filter((task) => task.status === 'done');
  const finished = sorted.filter((task) => task.status === 'done' || task.status === 'failed');

  const normalizedQuery = String(query || '').trim().toLowerCase();
  const filteredActive = active.filter((task) => matchesFilter(task, normalizedQuery, kindFilter));
  const filteredFailed = failed.filter((task) => matchesFilter(task, normalizedQuery, kindFilter));
  const filteredHistory = history.filter((task) => matchesFilter(task, normalizedQuery, kindFilter));
  const filteredFinished = finished.filter((task) => matchesFilter(task, normalizedQuery, kindFilter));

  const running = active.filter((task) => task.status === 'running');
  const runningCount = running.length;
  const failedCount = failed.length;
  const doneCount = history.length;

  let totalSpeedBps = 0;
  let downloadSpeedBps = 0;
  let uploadSpeedBps = 0;

  for (const task of running) {
    const speed = Number(task.speedBps) || 0;
    totalSpeedBps += speed;
    if (task.kind === 'download') {
      downloadSpeedBps += speed;
    } else if (task.kind === 'upload') {
      uploadSpeedBps += speed;
    }
  }

  const averageProgressPct =
    runningCount > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round(
              (running.reduce((sum, task) => sum + (Number(task.progress) || 0), 0) / runningCount) * 100,
            ),
          ),
        )
      : 0;

  return {
    active,
    failed,
    history,
    finished,
    filteredActive,
    filteredFailed,
    filteredHistory,
    filteredFinished,
    runningCount,
    failedCount,
    doneCount,
    totalSpeedBps,
    downloadSpeedBps,
    uploadSpeedBps,
    averageProgressPct,
  };
}
