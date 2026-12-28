import React, { useMemo, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useTransfers } from '../hooks/useTransfers';
import { TransferProgressRing } from '../components/TransferProgressRing';
import { IconClose, IconFolder } from '../components/DriveIcons';
import { TooltipButton } from '../components/TooltipButton';
import { WorkspaceSubHeader } from '../components/WorkspaceSubHeader';
import { formatEta, formatSpeed } from '../utils/format';
import { summarizeTransferTasks } from '../utils/transferViewState';
import { getSubTabButtonClass, getActionButtonClass } from '../utils/workspaceUi';

function renderStatusPill(status, t) {
  switch (status) {
    case 'running':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border border-[var(--gd-primary)]/25">
          {t('transfersStatusRunningBadge')}
        </span>
      );
    case 'queued':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)] border border-[var(--gd-border)]/70">
          {t('transfersStatusQueuedBadge')}
        </span>
      );
    case 'paused':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25">
          {t('transfersStatusPausedBadge')}
        </span>
      );
    case 'done':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
          {t('transfersStatusDoneBadge')}
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/25">
          {t('transfersStatusFailedBadge')}
        </span>
      );
    default:
      return null;
  }
}

export function TransferScreen() {
  const { t } = useI18n();
  const transfers = useTransfers({ enabled: true });
  const [activeTab, setActiveTab] = useState('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [retryingAll, setRetryingAll] = useState(false);

  const summary = useMemo(
    () => summarizeTransferTasks(transfers.tasks, searchQuery),
    [transfers.tasks, searchQuery],
  );

  const {
    active,
    finished,
    filteredActive,
    filteredFinished,
    runningCount,
    failedCount,
    totalSpeedBps,
    averageProgressPct,
  } = summary;

  const currentList = activeTab === 'active' ? filteredActive : filteredFinished;
  const rawTabCount = activeTab === 'active' ? active.length : finished.length;

  const handleRetryAllFailed = async () => {
    const failed = finished.filter((task) => task.status === 'failed');
    if (failed.length === 0 || retryingAll) return;
    setRetryingAll(true);
    try {
      for (const task of failed) {
        await transfers.retry(task.id);
      }
      setActiveTab('active');
    } finally {
      setRetryingAll(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--gd-bg)]">
      {/* Unified h-9 Header matching Workspace Canvas standard */}
      <WorkspaceSubHeader>
        {/* Left: 2 Soft Primary Tabs */}
        <div className="flex items-center gap-1.5 text-xs shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('active')}
            className={getSubTabButtonClass(activeTab === 'active')}
          >
            <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
            </svg>
            <span>{t('transfersTabActiveLabel')}</span>
            {active.length > 0 && (
              <span
                className={`text-xs px-1.5 py-0.5 rounded-full font-semibold tabular-nums ${
                  activeTab === 'active'
                    ? 'bg-[var(--gd-primary)]/15 text-[var(--gd-primary)]'
                    : 'bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
                }`}
              >
                {active.length.toLocaleString()}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('finished')}
            className={getSubTabButtonClass(activeTab === 'finished')}
          >
            <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{t('transfersTabFinishedLabel')}</span>
            {finished.length > 0 && (
              <span
                className={`text-xs px-1.5 py-0.5 rounded-full font-semibold tabular-nums ${
                  failedCount > 0
                    ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                    : activeTab === 'finished'
                      ? 'bg-[var(--gd-primary)]/15 text-[var(--gd-primary)]'
                      : 'bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
                }`}
              >
                {finished.length.toLocaleString()}
              </span>
            )}
          </button>
        </div>

        {/* Right: Search + Contextual Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="tv-focus-ring relative flex h-9 items-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)]">
            <svg
              className="h-4 w-4 text-[var(--gd-text-secondary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 100-15 7.5 7.5 0 000 15z" />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('transfersSearchPlaceholder')}
              className="h-full pl-9 pr-3 bg-transparent text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)]/70 w-44 sm:w-56"
            />
          </div>

          {activeTab === 'finished' && failedCount > 0 && (
            <button
              type="button"
              disabled={retryingAll}
              onClick={handleRetryAllFailed}
              className={getActionButtonClass('soft-primary')}
            >
              {t('transfersRetryAllFailed')}
            </button>
          )}

          {activeTab === 'finished' && finished.length > 0 && (
            <button
              type="button"
              onClick={() => transfers.clearFinished()}
              className={getActionButtonClass('danger')}
            >
              {t('transfersClear')}
            </button>
          )}
        </div>
      </WorkspaceSubHeader>

      {/* Slim Live Speed & Progress Strip */}
      {runningCount > 0 && (
        <div className="mx-3 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg bg-[var(--gd-surface-elevated)] px-3 py-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <svg className="animate-spin h-4 w-4 text-[var(--gd-primary)] shrink-0" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
              <path className="opacity-80" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            <span className="font-semibold text-[var(--gd-text)]">
              {t('transfersActiveCount', { n: runningCount })}
            </span>
            {totalSpeedBps > 0 && (
              <span className="font-mono text-[var(--gd-text-secondary)]">
                · {formatSpeed(totalSpeedBps)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-28 h-1.5 rounded-full bg-[var(--gd-border)] overflow-hidden">
              <div
                className="h-full bg-[var(--gd-primary)] rounded-full transition-all duration-300"
                style={{ width: `${averageProgressPct}%` }}
              />
            </div>
            <span className="font-mono font-semibold text-[var(--gd-primary)] tabular-nums">
              {averageProgressPct}%
            </span>
          </div>
        </div>
      )}

      {/* Full-height Transfer Table */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-3">
        <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden">
          {currentList.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-[var(--gd-text-secondary)] p-8">
              <svg className="h-8 w-8 opacity-40" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
              </svg>
              <span>
                {rawTabCount > 0 && searchQuery.trim()
                  ? t('transfersNoSearchMatches')
                  : activeTab === 'active'
                    ? t('transfersEmptyActive')
                    : t('transfersEmptyFinished')}
              </span>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[var(--gd-surface-elevated)] text-left text-[var(--gd-text-secondary)]">
                  <tr>
                    <th className="w-12 px-3 py-2.5" aria-hidden />
                    <th className="px-3 py-2.5 font-medium">{t('transfersColFile')}</th>
                    <th className="hidden px-3 py-2.5 sm:table-cell w-48 font-medium">{t('transfersColProgress')}</th>
                    <th className="px-3 py-2.5 w-32 text-center font-medium">{t('transfersColStatus')}</th>
                    <th className="px-3 py-2.5 w-24 text-right font-medium">{t('transfersColActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--gd-border)]">
                  {currentList.map((task) => {
                    const pct = Math.min(100, Math.max(0, Math.round((task.progress || 0) * 100)));
                    const speedText = formatSpeed(task.speedBps);
                    const etaText = formatEta(task.etaSeconds);
                    const metaText = [speedText, etaText ? `ETA ${etaText}` : null].filter(Boolean).join(' · ');

                    return (
                      <tr key={task.id} className="hover:bg-[var(--gd-surface-hover)] transition-colors">
                        <td className="px-3 py-2.5 text-center">
                          <TransferProgressRing progress={task.progress} status={task.status} />
                        </td>
                        <td className="px-3 py-2.5 min-w-0">
                          <div className="font-medium text-[var(--gd-text)] break-all whitespace-normal">
                            {task.label}
                          </div>
                          {task.metadata?.vaultPath && (
                            <div className="text-xs text-[var(--gd-text-secondary)] truncate mt-0.5">
                              {task.metadata.vaultPath}
                            </div>
                          )}
                          {task.error && (
                            <div className="text-xs text-[var(--gd-danger)] mt-0.5">
                              {task.error}
                            </div>
                          )}
                        </td>
                        <td className="hidden px-3 py-2.5 sm:table-cell">
                          {task.status === 'running' ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2 font-mono">
                                <span className="text-[var(--gd-primary)] font-semibold tabular-nums">{pct}%</span>
                                {metaText && (
                                  <span className="text-xs text-[var(--gd-text-secondary)] truncate">{metaText}</span>
                                )}
                              </div>
                              <div className="h-1.5 rounded-full bg-[var(--gd-border)] overflow-hidden">
                                <div
                                  className="h-full bg-[var(--gd-primary)] rounded-full transition-all duration-300"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          ) : task.status === 'done' ? (
                            <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">100%</span>
                          ) : task.status === 'paused' ? (
                            <span className="font-mono text-[var(--gd-text-secondary)] tabular-nums">{pct}%</span>
                          ) : (
                            <span className="text-[var(--gd-text-secondary)]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {renderStatusPill(task.status, t)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {task.status === 'failed' && (
                              <TooltipButton
                                type="button"
                                tooltip={t('transferRetry')}
                                aria-label={t('transferRetry')}
                                onClick={() => transfers.retry(task.id)}
                                className="h-8 px-2.5 rounded-lg bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border border-[var(--gd-primary)]/30 font-semibold hover:bg-[var(--gd-primary)]/20 transition-colors"
                              >
                                {t('transferRetry')}
                              </TooltipButton>
                            )}

                            {task.status === 'paused' && (
                              <TooltipButton
                                type="button"
                                tooltip={t('transferResume')}
                                aria-label={t('transferResume')}
                                onClick={() => transfers.resume(task.id)}
                                className="h-8 px-2.5 rounded-lg bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border border-[var(--gd-primary)]/30 font-semibold hover:bg-[var(--gd-primary)]/20 transition-colors"
                              >
                                {t('transferResume')}
                              </TooltipButton>
                            )}

                            {(task.status === 'queued' || task.status === 'running') && (
                              <TooltipButton
                                type="button"
                                tooltip={t('transfersActionCancel')}
                                aria-label={t('transfersActionCancel')}
                                onClick={() => transfers.cancel(task.id)}
                                className="h-8 w-8 rounded-lg hover:bg-red-500/10 text-[var(--gd-text-secondary)] hover:text-red-500 inline-flex items-center justify-center transition-colors"
                              >
                                <IconClose className="h-4 w-4" />
                              </TooltipButton>
                            )}

                            {task.status === 'done' && task.metadata?.vaultPath && (
                              <TooltipButton
                                type="button"
                                tooltip={t('openFolder')}
                                aria-label={t('openFolder')}
                                onClick={() => {
                                  const vaultDir = task.metadata.vaultPath.substring(
                                    0,
                                    task.metadata.vaultPath.lastIndexOf('/'),
                                  );
                                  window.dispatchEvent(new CustomEvent('gd-navigate', { detail: `${vaultDir}/` }));
                                }}
                                className="h-8 w-8 rounded-lg hover:bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] inline-flex items-center justify-center transition-colors"
                              >
                                <IconFolder className="h-4 w-4" />
                              </TooltipButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
