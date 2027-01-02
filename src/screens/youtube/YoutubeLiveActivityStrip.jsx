import { useI18n } from '../../context/I18nContext';
import { formatEta, formatSpeed } from '../../utils/format';
import { computeLiveActivityPercent, resolveYoutubePipelineState } from './model.js';

/**
 * Compact live activity strip displayed below WorkspaceSubHeader when a YouTube job
 * is active, paused, interrupted, or blocked (matching GDriveLiveActivityStrip).
 */
export function YoutubeLiveActivityStrip({
  job,
  activeJobs = null,
  progress,
  progressByVideoId = null,
  isPaused = false,
  onCancel,
}) {
  const { t } = useI18n();
  if (!job) return null;

  const jobsForPercent = Array.isArray(activeJobs) && activeJobs.length > 0 ? activeJobs : [job];
  const livePercent = computeLiveActivityPercent(jobsForPercent, progressByVideoId);
  const pct = livePercent ?? (job.status === 'scanning' ? 12 : 0);
  const activeProgressList = progressByVideoId && typeof progressByVideoId === 'object'
    ? Object.values(progressByVideoId).filter(Boolean)
    : (progress ? [progress] : []);
  const isMultiActive = activeProgressList.length > 1;
  const primaryProgress = progress || activeProgressList[0] || null;
  const isUploadPhase = primaryProgress?.stage === 'upload' || primaryProgress?.stage === 'encrypt' || primaryProgress?.stage === 'verify';
  const totalDownloadSpeedBps = activeProgressList.reduce((sum, p) => (
    p.stage === 'download' ? sum + (Number(p.speedBps) || 0) : sum
  ), 0);
  const totalUploadSpeedBps = activeProgressList.reduce((sum, p) => (
    p.stage === 'upload' ? sum + (Number(p.speedBps) || 0) : sum
  ), 0);
  const speedText = primaryProgress?.speedBps > 0 ? formatSpeed(primaryProgress.speedBps) : '';
  const etaText = primaryProgress?.etaSec != null && primaryProgress.etaSec > 0 ? formatEta(primaryProgress.etaSec) : '';
  const currentItem = job.items?.find((it) => it.videoId === primaryProgress?.videoId);
  const displayTitle = currentItem?.title || job.title || job.source?.id || '';
  const showPaused = Boolean(isPaused || ['paused', 'interrupted', 'blocked'].includes(job.status));
  const pipeline = showPaused || isMultiActive
    ? null
    : resolveYoutubePipelineState({
        stage: primaryProgress?.stage || (job.status === 'scanning' ? 'scan' : 'download'),
        encrypt: Boolean(job.config?.encrypt),
        bytes: primaryProgress?.bytes,
        totalBytes: primaryProgress?.totalBytes,
        isScanning: job.status === 'scanning',
      });
  const stageBadgeClass = pipeline?.tone === 'warning'
    ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
    : pipeline?.tone === 'success'
      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : 'border-[var(--gd-primary)]/35 bg-[var(--gd-primary-light)]/50 text-[var(--gd-primary)]';
  const stageTextClass = pipeline?.tone === 'warning'
    ? 'text-amber-600 dark:text-amber-400'
    : pipeline?.tone === 'success'
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-[var(--gd-primary)]';

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--gd-border)] bg-[var(--gd-surface)]/80 px-4 py-2 text-xs">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {showPaused ? (
          <svg className="h-4 w-4 shrink-0 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 9v6m4-6v6" />
          </svg>
        ) : (
          <span
            className={`h-2 w-2 shrink-0 animate-pulse rounded-full ${
              pipeline?.tone === 'warning'
                ? 'bg-amber-500'
                : pipeline?.tone === 'success'
                  ? 'bg-emerald-500'
                  : 'bg-[var(--gd-primary)]'
            }`}
          />
        )}

        <span className="shrink-0 font-semibold text-[var(--gd-text)]">
          {t(showPaused ? 'ytLivePausedLabel' : 'ytLiveSyncingLabel')}
        </span>

        {!showPaused && isMultiActive && (
          <span className="shrink-0 rounded-full border border-[var(--gd-primary)]/35 bg-[var(--gd-primary-light)]/50 px-2 py-0.5 text-[11px] font-medium leading-none text-[var(--gd-primary)]">
            {t('ytLiveActiveCount', { n: activeProgressList.length })}
          </span>
        )}

        {pipeline && (
          <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none ${stageBadgeClass}`}>
            {t(pipeline.labelKey)}
          </span>
        )}

        {!isMultiActive && displayTitle && (
          <span className="hidden max-w-md truncate text-[var(--gd-text-secondary)] sm:inline" title={displayTitle}>
            · {displayTitle}
          </span>
        )}

        {!showPaused && isMultiActive ? (
          <>
            {totalDownloadSpeedBps > 0 && (
              <span className="hidden shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums text-[var(--gd-primary)] md:inline-flex">
                <span aria-hidden="true" className="text-[var(--gd-text-secondary)]">·</span>
                <span>↓ {formatSpeed(totalDownloadSpeedBps)}</span>
              </span>
            )}
            {totalUploadSpeedBps > 0 && (
              <span className="hidden shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums text-emerald-600 dark:text-emerald-400 md:inline-flex">
                <span aria-hidden="true" className="text-[var(--gd-text-secondary)]">·</span>
                <span>↑ {formatSpeed(totalUploadSpeedBps)}</span>
              </span>
            )}
          </>
        ) : !showPaused && speedText ? (
          <span className="hidden shrink-0 items-center gap-2 font-mono text-xs tabular-nums md:inline-flex">
            <span aria-hidden="true" className="text-[var(--gd-text-secondary)]">·</span>
            <span className={isUploadPhase ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--gd-primary)]'}>
              {isUploadPhase ? `↑ ${speedText}` : `↓ ${speedText}`}
              {etaText ? ` · ${etaText}` : ''}
            </span>
          </span>
        ) : (!showPaused && pipeline?.badgeText && (
          <span className="hidden shrink-0 items-center gap-2 font-mono text-xs tabular-nums md:inline-flex">
            <span aria-hidden="true" className="text-[var(--gd-text-secondary)]">·</span>
            <span className={stageTextClass}>{pipeline.badgeText}</span>
          </span>
        ))}

        {!isMultiActive && isUploadPhase && !showPaused && primaryProgress?.uploaderLabel && (
          <span
            className={`hidden max-w-[140px] shrink-0 truncate rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none lg:inline-flex ${
              primaryProgress.uploaderType === 'bot'
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
            }`}
          >
            {primaryProgress.uploaderLabel}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <div className="hidden items-center gap-2 sm:flex">
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--gd-border)]">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                showPaused ? 'bg-amber-500' : isUploadPhase ? 'bg-emerald-500' : 'bg-[var(--gd-primary)]'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <span
            className={`whitespace-nowrap font-semibold tabular-nums ${
              showPaused ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--gd-primary)]'
            }`}
          >
            {livePercent == null ? t('ytScanningUnknownTotal') : `${pct}%`}
          </span>
        </div>

        {typeof onCancel === 'function' && (
          <button
            type="button"
            onClick={() => onCancel(job)}
            className="h-7 cursor-pointer rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] px-2.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 hover:border-red-500/30 dark:text-red-400"
          >
            {t('cancel')}
          </button>
        )}
      </div>
    </div>
  );
}
