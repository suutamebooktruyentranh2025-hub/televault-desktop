const STATUS_ORDER = { running: 0, queued: 1, paused: 2, failed: 3, done: 4 };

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

function matchesQuery(task, normalizedQuery) {
  if (!normalizedQuery) return true;
  const label = String(task.label || '').toLowerCase();
  const vaultPath = String(task.metadata?.vaultPath || '').toLowerCase();
  return label.includes(normalizedQuery) || vaultPath.includes(normalizedQuery);
}

/**
 * Compute sorted/filtered active & finished transfer lists and aggregate speed/progress.
 *
 * @param {Array<object>} tasks
 * @param {string} query
 */
export function summarizeTransferTasks(tasks, query = '') {
  const sorted = sortTransferTasks(tasks);
  const active = sorted.filter(
    (task) => task.status === 'running' || task.status === 'queued' || task.status === 'paused',
  );
  const finished = sorted.filter((task) => task.status === 'done' || task.status === 'failed');

  const normalizedQuery = String(query || '').trim().toLowerCase();
  const filteredActive = active.filter((task) => matchesQuery(task, normalizedQuery));
  const filteredFinished = finished.filter((task) => matchesQuery(task, normalizedQuery));

  const running = active.filter((task) => task.status === 'running');
  const runningCount = running.length;
  const failedCount = finished.filter((task) => task.status === 'failed').length;
  const doneCount = finished.filter((task) => task.status === 'done').length;

  const totalSpeedBps = running.reduce((sum, task) => sum + (Number(task.speedBps) || 0), 0);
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
    finished,
    filteredActive,
    filteredFinished,
    runningCount,
    failedCount,
    doneCount,
    totalSpeedBps,
    averageProgressPct,
  };
}
