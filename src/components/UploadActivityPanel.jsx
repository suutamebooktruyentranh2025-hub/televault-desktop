import { useMemo, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { IconChevronDown, IconChevronUp } from './DriveIcons';
import { TransferProgressRing } from './TransferProgressRing';
import { formatEta, formatSpeed } from '../utils/format';

const STATUS_ORDER = { running: 0, queued: 1, paused: 2, failed: 3, done: 4 };

function sortTasks(tasks) {
  return [...tasks]
    .filter((task) => task.status !== 'cancelled')
    .sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9));
}

function phaseLabel(task, t) {
  if (task.status === 'done') return t('transferStatusDone');
  if (task.status === 'queued') return t('transferStatusQueued');
  if (task.status === 'paused') return t('transferStatusPaused');
  if (task.status === 'failed') return t('transferStatusFailed');
  if (task.phase === 'hashing') return t('transferPhaseHashing');
  if (task.phase === 'verifying') return t('transferPhaseVerifying');
  if (task.phase === 'uploading') return t('transferPhaseUploading');
  if (task.phase === 'downloading') return t('transferPhaseDownloading');
  return null;
}

function metricsLabel(task) {
  if (task.status !== 'running') return null;
  const parts = [];
  const speedText = formatSpeed(task.speedBps);
  const etaText = formatEta(task.etaSeconds);
  if (speedText) parts.push(speedText);
  if (etaText) parts.push(`ETA ${etaText}`);
  if (parts.length === 0 && task.progress != null) {
    parts.push(`${Math.round((task.progress || 0) * 100)}%`);
  }
  return parts.join(' · ') || null;
}

export function UploadActivityPanel({
  tasks,
  onClearFinished,
  onCancel,
  onRetry,
  onResume,
  onPauseAll,
  onResumeAll,
  folderProgress = null,
  embedded = false,
}) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState(false);
  const displayed = useMemo(() => sortTasks(tasks), [tasks]);
  const active = displayed.filter(
    (task) => task.status === 'queued' || task.status === 'running' || task.status === 'paused',
  );
  const finished = displayed.filter((task) => task.status === 'done' || task.status === 'failed');

  const folderTotal = Number(folderProgress?.total) || 0;
  const folderCurrent = Number(folderProgress?.current) || 0;
  const hasFolderProgress = Boolean(folderProgress);

  const runningDownloadFractionSum = useMemo(() => {
    let sum = 0;
    for (const task of displayed) {
      if (task.kind === 'download' && task.status === 'running') {
        sum += Math.min(1, Math.max(0, Number(task.progress) || 0));
      }
    }
    return sum;
  }, [displayed]);

  const folderOverallProgress = useMemo(() => {
    if (!hasFolderProgress || folderTotal <= 0) return 0;
    const raw = (folderCurrent + runningDownloadFractionSum) / folderTotal;
    return Math.min(1, Math.max(0, raw));
  }, [hasFolderProgress, folderTotal, folderCurrent, runningDownloadFractionSum]);

  const activeProgress = useMemo(() => {
    if (hasFolderProgress && folderTotal > 0) {
      return folderOverallProgress;
    }
    const running = displayed.filter((task) => task.status === 'running');
    if (running.length === 0) return 0;
    const total = running.reduce((sum, task) => sum + (task.progress || 0), 0);
    return total / running.length;
  }, [displayed, hasFolderProgress, folderTotal, folderOverallProgress]);

  if (displayed.length === 0 && !hasFolderProgress) return null;

  const uploads = active.filter((task) => task.kind === 'upload').length;
  const downloads = active.filter((task) => task.kind === 'download').length;
  const numDone = finished.filter((task) => task.status === 'done').length;
  const hasRunning = active.some((task) => task.status === 'running');
  const hasQueued = active.some((task) => task.status === 'queued');
  const allPaused = active.length > 0 && !hasRunning && !hasQueued;

  let summaryText = '';
  if (allPaused) {
    summaryText = `${t('transfersActionPause')} (${active.length})`;
  } else if (hasFolderProgress) {
    summaryText = t('saveFolderProgressTitle');
  } else if (uploads > 0 && downloads > 0) {
    summaryText = t('transfersSummaryUploadingAndDownloading', { uploads, downloads });
  } else if (uploads > 0) {
    summaryText = t('transfersSummaryUploading', { n: uploads });
  } else if (downloads > 0) {
    summaryText = t('transfersSummaryDownloading', { n: downloads });
  } else if (numDone > 0) {
    summaryText = t('transfersSummaryDone', { n: numDone });
  } else {
    summaryText = t('transfersSummaryProgress');
  }

  const folderPct = Math.min(100, Math.round(folderOverallProgress * 100));

  const wrapperPositionClass = embedded
    ? 'w-full pointer-events-auto'
    : 'fixed bottom-5 right-5 md:right-6 z-40 w-[340px] sm:w-[370px]';

  if (collapsed) {
    return (
      <div className={`${wrapperPositionClass} bg-[var(--gd-surface)] border border-[var(--gd-border)] text-[var(--gd-text)] rounded-2xl shadow-xl overflow-hidden`}>
        <button
          type="button"
          className="flex w-full items-center justify-between px-3.5 py-2.5 hover:bg-[var(--gd-surface-hover)] transition-colors cursor-pointer"
          onClick={() => setCollapsed(false)}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold truncate">{summaryText}</span>
            {hasFolderProgress && folderTotal > 0 && (
              <span className="shrink-0 text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] border border-[var(--gd-border)]">
                {folderCurrent}/{folderTotal}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            {allPaused ? (
              <svg className="h-4 w-4 text-amber-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10 9v6m4-6v6" />
              </svg>
            ) : (
              <TransferProgressRing
                progress={activeProgress}
                status={
                  hasRunning || (hasFolderProgress && folderCurrent < folderTotal && !allPaused)
                    ? 'running'
                    : hasQueued
                      ? 'queued'
                      : 'done'
                }
                size={18}
              />
            )}
            <IconChevronUp className="h-4 w-4 text-[var(--gd-text-secondary)]" />
          </div>
        </button>
      </div>
    );
  }

  return (
    <div className={`${wrapperPositionClass} bg-[var(--gd-surface)] rounded-2xl shadow-xl border border-[var(--gd-border)] text-[var(--gd-text)] overflow-hidden flex flex-col max-h-[52vh]`}>
      <div
        className="flex items-center justify-between px-3.5 py-2.5 bg-[var(--gd-surface-elevated)] border-b border-[var(--gd-border)] shrink-0 cursor-pointer hover:bg-[var(--gd-surface-hover)] transition-colors"
        onClick={() => setCollapsed(true)}
      >
        <div className="min-w-0 flex-1 flex items-center gap-2">
          <div className="truncate text-xs font-semibold">{summaryText}</div>
          {hasFolderProgress && folderTotal > 0 && (
            <span className="shrink-0 text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] border border-[var(--gd-border)]">
              {folderCurrent}/{folderTotal}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {hasFolderProgress && folderTotal > 0 && (
            <span className="text-xs font-mono font-semibold text-[var(--gd-primary)] tabular-nums">
              {folderPct}%
            </span>
          )}
          {(hasRunning || hasQueued) && onPauseAll && (
            <button
              type="button"
              className="h-7 px-2 rounded-lg text-[11px] font-semibold bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] hover:bg-[var(--gd-primary)]/20 transition-colors cursor-pointer whitespace-nowrap"
              title={t('transfersPauseAll')}
              onClick={(e) => {
                e.stopPropagation();
                onPauseAll();
              }}
            >
              {t('transfersActionPause')}
            </button>
          )}
          {allPaused && onResumeAll && (
            <button
              type="button"
              className="h-7 px-2 rounded-lg text-[11px] font-semibold bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] hover:bg-[var(--gd-primary)]/20 transition-colors cursor-pointer whitespace-nowrap"
              title={t('transfersResumeAll')}
              onClick={(e) => {
                e.stopPropagation();
                onResumeAll();
              }}
            >
              {t('transferResume')}
            </button>
          )}
          {finished.length > 0 && !hasFolderProgress && (
            <button
              type="button"
              className="text-xs px-2 py-1 text-[var(--gd-primary)] hover:bg-[var(--gd-primary-soft)] rounded-lg font-semibold transition-colors cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                onClearFinished();
              }}
            >
              {t('transfersClear')}
            </button>
          )}
          <button
            type="button"
            className="h-7 w-7 inline-flex items-center justify-center hover:bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] rounded-lg transition-colors cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed(true);
            }}
            aria-label={t('transfersMinimize')}
          >
            <IconChevronDown className="h-4 w-4" />
          </button>
        </div>
      </div>

      {hasFolderProgress && folderTotal > 0 && (
        <div className="h-1 w-full bg-[var(--gd-border)]/70 shrink-0 overflow-hidden">
          <div
            className="h-full bg-[var(--gd-primary)] transition-[width] duration-300"
            style={{ width: `${folderPct}%` }}
          />
        </div>
      )}

      {displayed.length === 0 && hasFolderProgress ? (
        <div className="px-3.5 py-3 text-xs text-[var(--gd-text-secondary)] truncate" title={folderProgress.name || '…'}>
          {folderProgress.name || '…'}
        </div>
      ) : (
      <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[var(--gd-border)]/60">
        {displayed.map((task) => {
          const isDone = task.status === 'done';
          const statusText = phaseLabel(task, t);
          const metricText = metricsLabel(task);
          return (
            <div
              key={task.id}
              className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-[var(--gd-surface-hover)]/60 transition-colors group"
            >
              <div className="shrink-0 flex items-center justify-center text-[var(--gd-text-secondary)]">
                {task.kind === 'download' ? (
                  <svg className="w-4 h-4 text-[var(--gd-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                ) : (
                  <svg className="w-4 h-4 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                )}
              </div>

              <div className="min-w-0 flex-1 flex flex-col justify-center">
                <span className="truncate text-xs font-medium text-[var(--gd-text)]" title={task.label}>
                  {task.label}
                </span>
                {(statusText || metricText) && !task.error && (
                  <span className="truncate text-[11px] text-gray-500 dark:text-zinc-400 mt-0.5">
                    {[statusText, metricText].filter(Boolean).join(' · ')}
                  </span>
                )}
                {task.error && (
                  <span className="truncate text-[11px] text-red-500 mt-0.5" title={task.error}>
                    {task.error}
                  </span>
                )}
              </div>

              <div className="shrink-0 flex items-center justify-end gap-1 min-w-[2rem]">
                {task.status === 'failed' && onRetry ? (
                  <button
                    type="button"
                    className="text-[11px] font-medium text-[var(--gd-primary)] hover:underline px-1"
                    onClick={() => onRetry(task.id)}
                  >
                    {t('transferRetry')}
                  </button>
                ) : task.status === 'paused' && onResume ? (
                  <button
                    type="button"
                    className="text-[11px] font-medium text-[var(--gd-primary)] hover:underline px-1"
                    onClick={() => onResume(task.id)}
                  >
                    {t('transferResume')}
                  </button>
                ) : isDone ? (
                  <div className="w-5 h-5 rounded-full bg-green-500 flex items-center justify-center shadow-sm">
                    <span className="text-white text-[10px] font-bold leading-none">✓</span>
                  </div>
                ) : task.error ? (
                  <div className="w-5 h-5 rounded-full bg-red-500 flex items-center justify-center shadow-sm" title={task.error}>
                    <span className="text-white text-[10px] font-bold leading-none">!</span>
                  </div>
                ) : (
                  <div className="relative flex items-center justify-center">
                    <div className="group-hover:opacity-0 transition-opacity">
                      <TransferProgressRing progress={task.progress} status={task.status} size={22} />
                    </div>
                    <button
                      type="button"
                      className="absolute inset-0 opacity-0 group-hover:opacity-100 flex items-center justify-center text-gray-500 hover:text-red-500 transition-colors"
                      onClick={() => onCancel(task.id)}
                      title={t('cancel')}
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
}
