const STAGE_KEYS = {
  preparing: 'settingsBackupProgressPreparing',
  copying_db: 'settingsBackupProgressCopyingDb',
  copying_vaults: 'settingsBackupProgressCopyingVaults',
  copying_sessions: 'settingsBackupProgressCopyingSessions',
  packing: 'settingsBackupProgressPacking',
  done: 'settingsBackupProgressDone',
};

/**
 * Format an IPC backup export progress event into UI-ready label and clamped percentage.
 * @param {{ stage?: string, percent?: number, completed?: number, total?: number } | null | undefined} progress
 * @param {(key: string, params?: Record<string, unknown>) => string} t
 * @returns {{ stage: string, percent: number, label: string } | null}
 */
export function formatBackupExportProgress(progress, t) {
  if (!progress || !progress.stage || progress.stage === 'idle') return null;
  const key = STAGE_KEYS[progress.stage];
  if (!key) return null;

  const rawPercent = Number(progress.percent);
  const percent = Number.isFinite(rawPercent)
    ? Math.max(0, Math.min(100, Math.round(rawPercent)))
    : 0;

  const hasCounter = Number(progress.total) > 0;
  const label = hasCounter
    ? t(key, { completed: Number(progress.completed) || 0, total: Number(progress.total) })
    : t(key);

  return { stage: progress.stage, percent, label };
}
