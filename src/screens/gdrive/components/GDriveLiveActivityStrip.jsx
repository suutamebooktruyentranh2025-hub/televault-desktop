import React from 'react';

function formatSpeed(bps) {
  if (!bps || bps <= 0) return '';
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bps) / Math.log(1024)));
  return `${(bps / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

function getScanPhaseLabel(t, phase) {
  switch (phase) {
    case 'fetching':
      return t('gdriveScanPhaseFetching');
    case 'materializing':
      return t('gdriveScanPhaseMaterializing');
    case 'saving':
      return t('gdriveScanPhaseSaving');
    case 'indexing':
      return t('gdriveScanPhaseIndexing');
    case 'scanning':
      return t('gdriveScanPhaseScanning');
    default:
      return t('gdriveScanPhasePreparing');
  }
}

function getScanProgressPct(phase) {
  if (phase === 'saving') return 95;
  if (phase === 'materializing') return 80;
  if (phase === 'fetching') return 55;
  return 30;
}

export function GDriveLiveActivityStrip({
  t,
  isScanning,
  isSyncing,
  gdriveIsPaused,
  gdriveScanPhase,
  gdriveScanInfo,
  liveScannedCount = 0,
  showLiveScanFeed,
  onToggleLiveScanFeed,
  onAbortScan,
  gdriveTotalCount = 0,
  gdriveSyncedCount = 0,
  gdriveCurrentSyncFile,
  gdriveCurrentSyncSpeedBps = 0,
  gdriveActiveTasks = [],
  telegramFloodWaitSec = 0,
  showProcessInspector,
  onToggleProcessInspector,
}) {
  const activeCount = Array.isArray(gdriveActiveTasks) ? gdriveActiveTasks.length : 0;
  const hasSyncActivity = isSyncing || gdriveIsPaused || activeCount > 0 || telegramFloodWaitSec > 0;

  if (!isScanning && !hasSyncActivity) return null;

  if (isScanning) {
    const filesFound = (gdriveScanInfo?.filesFound || liveScannedCount || 0).toLocaleString();
    const pct = getScanProgressPct(gdriveScanPhase);
    const currentFolder = gdriveScanInfo?.currentFolder;

    return (
      <div className="shrink-0 px-4 py-2 border-b border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <svg className="animate-spin h-4 w-4 text-[var(--gd-primary)] shrink-0" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
            <path className="opacity-80" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
          </svg>
          <span className="font-semibold text-[var(--gd-text)] truncate">
            {getScanPhaseLabel(t, gdriveScanPhase)}
          </span>
          {currentFolder && currentFolder !== '/' && (
            <span className="text-[var(--gd-text-secondary)] font-mono truncate max-w-xs hidden md:inline">
              {currentFolder}
            </span>
          )}
          <span className="px-2 py-0.5 rounded-full bg-[var(--gd-primary-light)] text-[var(--gd-primary)] font-semibold tabular-nums shrink-0">
            {t('gdriveScanFilesFoundCount', { count: filesFound })}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden sm:block w-24 h-1.5 rounded-full bg-[var(--gd-border)] overflow-hidden">
            <div
              className="h-full bg-[var(--gd-primary)] rounded-full transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
          <button
            type="button"
            onClick={onToggleLiveScanFeed}
            className="text-[var(--gd-primary)] font-semibold hover:opacity-80 transition-opacity inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{showLiveScanFeed ? t('gdriveLiveScanDetailsHide') : t('gdriveLiveScanDetailsShow')}</span>
            <svg
              className={`w-3.5 h-3.5 transition-transform ${showLiveScanFeed ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
            </svg>
          </button>
          <button
            type="button"
            onClick={onAbortScan}
            className="px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/25 font-semibold transition-colors cursor-pointer"
          >
            {t('gdriveScanStop')}
          </button>
        </div>
      </div>
    );
  }

  const pct = gdriveTotalCount > 0 ? Math.min(100, Math.round((gdriveSyncedCount / gdriveTotalCount) * 100)) : 0;
  const speedText = formatSpeed(gdriveCurrentSyncSpeedBps);

  return (
    <div className="shrink-0 px-4 py-2 border-b border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-xs flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        {gdriveIsPaused ? (
          <svg className="h-4 w-4 text-amber-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 9v6m4-6v6" />
          </svg>
        ) : (
          <svg className="animate-spin h-4 w-4 text-[var(--gd-primary)] shrink-0" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
            <path className="opacity-80" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
          </svg>
        )}

        <span className="font-semibold text-[var(--gd-text)] truncate">
          {gdriveIsPaused
            ? t('gdriveLivePausedSummary')
            : gdriveTotalCount > 0
              ? t('gdriveLiveSyncSummary', { synced: gdriveSyncedCount.toLocaleString(), total: gdriveTotalCount.toLocaleString() })
              : t('gdriveStatusSyncing')}
        </span>

        {gdriveCurrentSyncFile && (
          <span className="text-[var(--gd-text-secondary)] truncate max-w-xs hidden sm:inline">
            · {gdriveCurrentSyncFile}
          </span>
        )}

        {speedText && !gdriveIsPaused && (
          <span className="font-mono text-[var(--gd-text-secondary)] hidden md:inline shrink-0">
            · {speedText}
          </span>
        )}

        {telegramFloodWaitSec > 0 && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-semibold shrink-0">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{t('gdriveTelegramFloodBadge', { n: telegramFloodWaitSec })}</span>
          </span>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {gdriveTotalCount > 0 && (
          <div className="hidden sm:flex items-center gap-2">
            <div className="w-24 h-1.5 rounded-full bg-[var(--gd-border)] overflow-hidden">
              <div
                className="h-full bg-[var(--gd-primary)] rounded-full transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="font-mono font-semibold text-[var(--gd-primary)] tabular-nums">{pct}%</span>
          </div>
        )}

        <button
          type="button"
          onClick={onToggleProcessInspector}
          className="text-[var(--gd-primary)] font-semibold hover:opacity-80 transition-opacity inline-flex items-center gap-1 cursor-pointer"
        >
          <span>
            {showProcessInspector
              ? t('gdriveLiveDetailsHide')
              : t('gdriveLiveDetailsShow', { count: activeCount })}
          </span>
          <svg
            className={`w-3.5 h-3.5 transition-transform ${showProcessInspector ? 'rotate-180' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
          </svg>
        </button>
      </div>
    </div>
  );
}
