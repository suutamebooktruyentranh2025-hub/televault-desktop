import React from 'react';
import {
  getGDriveActivityStripContainerClass,
  getScanPhaseProgress,
  getDriveChangeWait,
  computeSyncProgressPercent,
} from '../../../utils/gdriveWorkspaceState';
import { summarizeQueueTelemetry } from '../../../utils/gdriveActivityView';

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
    case 'reconciling':
      return t('gdriveScanPhaseReconciling');
    case 'stopping':
      return t('gdriveScanStopping');
    case 'applying':
      return t('gdriveScanPhaseApplying');
    case 'vault-index':
      return t('gdriveScanPhaseVaultIndex');
    case 'comparing':
      return t('gdriveScanPhaseComparing');
    case 'finalizing':
      return t('gdriveScanPhaseFinalizing');
    case 'scanning':
      return t('gdriveScanPhaseScanning');
    default:
      return t('gdriveScanPhasePreparing');
  }
}

const operationLabels = {
  drive: 'gdriveVerifyTrash',
  archive: 'gdriveArchiveTelegram',
  move: 'gdriveMoveTelegram',
};

function DriveChangeActivity({ t, info, stopping }) {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const { seconds, slow, remaining } = getDriveChangeWait(info, now);
  return (
    <>
      <span className="min-w-0 truncate font-semibold text-[var(--gd-text)]">
        {t(stopping ? 'gdriveScanStopping' : operationLabels[info.operation])} · {info.fileName}
      </span>
      <span className={`shrink-0 tabular-nums font-semibold ${slow ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--gd-primary)]'}`}>
        {t(slow ? 'gdriveChangeSlow' : 'gdriveChangeWait', { seconds, checked: info.checked.toLocaleString(), total: info.total.toLocaleString(), remaining: remaining.toLocaleString() })}
      </span>
    </>
  );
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
  gdriveTotalCount = 0,
  gdriveSyncedCount = 0,
  gdrivePendingCount = 0,
  gdriveCurrentSyncFile,
  gdriveCurrentSyncSpeedBps = 0,
  gdriveSyncPhase = null,
  gdriveActiveTasks = [],
  telegramFloodWaitSec = 0,
  inlineHeader = false,
}) {
  const activeCount = Array.isArray(gdriveActiveTasks) ? gdriveActiveTasks.length : 0;
  const hasSyncActivity = isSyncing || gdriveIsPaused || activeCount > 0 || telegramFloodWaitSec > 0;

  if (!isScanning && !hasSyncActivity) return null;

  if (isScanning) {
    const filesFound = (gdriveScanInfo?.filesFound || liveScannedCount || 0).toLocaleString();
    const pct = getScanPhaseProgress(gdriveScanPhase, gdriveScanInfo);
    const currentFolder = gdriveScanInfo?.currentFolder;

    return (
      <div className={getGDriveActivityStripContainerClass(inlineHeader)}>
        <div className={`flex items-center gap-2 min-w-0 ${inlineHeader ? '' : 'flex-1'}`}>
          <svg className="animate-spin h-4 w-4 text-[var(--gd-primary)] shrink-0" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
            <path className="opacity-80" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
          </svg>
          {gdriveScanInfo?.operation && operationLabels[gdriveScanInfo.operation] ? (
            <DriveChangeActivity t={t} info={gdriveScanInfo} stopping={gdriveScanPhase === 'stopping'} />
          ) : (
            <>
              <span className="font-semibold text-[var(--gd-text)] truncate">
                {telegramFloodWaitSec > 0 ? t('gdriveTelegramFloodBadge', { n: telegramFloodWaitSec }) : getScanPhaseLabel(t, gdriveScanPhase)}
              </span>
              {currentFolder && currentFolder !== '/' && (
                <span className="text-[var(--gd-text-secondary)] font-mono truncate max-w-xs hidden md:inline">
                  {currentFolder}
                </span>
              )}
              <span className="px-2 py-0.5 rounded-full bg-[var(--gd-primary-light)] text-[var(--gd-primary)] font-semibold tabular-nums shrink-0">
                {gdriveScanInfo?.total > 0
                  ? t('gdriveScanChecked', { current: gdriveScanInfo.checked.toLocaleString(), total: gdriveScanInfo.total.toLocaleString() })
                  : t('gdriveScanFilesFoundCount', { count: filesFound })}
              </span>
            </>
          )}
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
            className="text-[var(--gd-primary)] font-semibold hover:bg-[var(--gd-primary-light)] px-2 py-1 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <span>{showLiveScanFeed ? t('gdriveLiveScanDetailsHide') : t('gdriveLiveScanDetailsShow')}</span>
            <svg
              className={`w-3.5 h-3.5 transition-transform duration-200 ${showLiveScanFeed ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  if (isSyncing && !activeCount && !gdriveCurrentSyncFile && !gdriveIsPaused && !telegramFloodWaitSec) {
    return (
      <div role="status" className={getGDriveActivityStripContainerClass(inlineHeader)}>
        <span className="font-semibold text-[var(--gd-text)] truncate">
          {t(gdriveSyncPhase === 'polling' ? 'gdriveCheckingChanges' : 'gdrivePreparingSync')}
        </span>
        <progress className="w-24 h-1.5 accent-[var(--gd-primary)]" />
      </div>
    );
  }

  const remainingCount = Math.max(gdrivePendingCount, Math.max(0, gdriveTotalCount - gdriveSyncedCount));
  const pct = computeSyncProgressPercent({
    syncedCount: gdriveSyncedCount,
    totalCount: gdriveTotalCount,
    pendingCount: remainingCount,
    activeCount,
  });
  const telemetry = summarizeQueueTelemetry(gdriveActiveTasks, {
    fileName: gdriveCurrentSyncFile,
    phase: gdriveSyncPhase,
    speedBps: gdriveCurrentSyncSpeedBps,
  });
  const downloadSpeedText = formatSpeed(telemetry.downloadSpeedBps);
  const uploadSpeedText = formatSpeed(telemetry.uploadSpeedBps);
  const fallbackSpeedText = !downloadSpeedText && !uploadSpeedText ? formatSpeed(gdriveCurrentSyncSpeedBps) : '';

  return (
    <div className={getGDriveActivityStripContainerClass(inlineHeader)}>
      <div className={`flex items-center gap-2 min-w-0 ${inlineHeader ? '' : 'flex-1'}`}>
        {gdriveIsPaused && (
          <svg className="h-4 w-4 text-amber-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 9v6m4-6v6" />
          </svg>
        )}

        {gdriveIsPaused && (
          <span className="font-semibold text-[var(--gd-text)] truncate">
            {t('gdriveLivePausedSummary')}
          </span>
        )}

        {gdriveCurrentSyncFile && (
          <span className="text-[var(--gd-text-secondary)] truncate max-w-xs hidden sm:inline">
            {gdriveIsPaused ? `· ${gdriveCurrentSyncFile}` : gdriveCurrentSyncFile}
          </span>
        )}

        {(downloadSpeedText || uploadSpeedText || fallbackSpeedText) && !gdriveIsPaused && (
          <span className="font-mono text-[var(--gd-text-secondary)] hidden md:inline-flex items-center gap-2 shrink-0 tabular-nums">
            <span aria-hidden="true">·</span>
            {downloadSpeedText && (
              <span className="text-[var(--gd-primary)]" title={t('gdriveSpeedDownloadTooltip')}>
                ↓ {downloadSpeedText}
              </span>
            )}
            {uploadSpeedText && (
              <span className="text-emerald-600 dark:text-emerald-400" title={t('gdriveSpeedUploadTooltip')}>
                ↑ {uploadSpeedText}
              </span>
            )}
            {fallbackSpeedText && <span>{fallbackSpeedText}</span>}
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
            <div className={`${inlineHeader ? 'w-16' : 'w-24'} h-1.5 rounded-full bg-[var(--gd-border)] overflow-hidden`}>
              <div
                className="h-full bg-[var(--gd-primary)] rounded-full transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="font-semibold text-[var(--gd-primary)] tabular-nums whitespace-nowrap">
              {t('gdriveLiveSyncPercent', { percent: pct })}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
