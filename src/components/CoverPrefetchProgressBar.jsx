import React from 'react';
import { TooltipButton } from './TooltipButton';

/**
 * Slim Crawler-PC-style progress bar shown while batch-prefetching folder cover thumbnails.
 */
export function CoverPrefetchProgressBar({ progress, onCancel, t }) {
  if (!progress?.running) return null;

  const total = Number(progress.total) || 0;
  const processed = Number(progress.processed) || 0;
  const downloaded = Number(progress.downloaded) || 0;
  const cached = Number(progress.cached) || 0;
  const currentTitle = progress.currentTitle || '…';
  const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

  return (
    <div className="shrink-0 border-b border-[var(--gd-border)]/70 bg-[var(--gd-primary-light)]/45 px-4 py-2 flex items-center gap-3 text-xs text-[var(--gd-primary)]">
      <svg
        className="h-4 w-4 shrink-0 animate-spin"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
        <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
      </svg>
      <span className="truncate tabular-nums flex-1 min-w-0 font-medium">
        {t('coverPrefetchProgressText', {
          processed,
          total,
          downloaded,
          cached,
          title: currentTitle,
        })}
      </span>
      <div className="hidden sm:flex items-center gap-2 shrink-0">
        <div className="w-28 h-1.5 rounded-full bg-[var(--gd-surface-elevated)] overflow-hidden">
          <div
            className="h-full bg-[var(--gd-primary)] transition-[width] duration-200 rounded-full"
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="w-8 text-right font-semibold tabular-nums">{pct}%</span>
      </div>
      {onCancel && (
        <TooltipButton
          type="button"
          tooltip={t('coverPrefetchCancel')}
          aria-label={t('coverPrefetchCancel')}
          onClick={onCancel}
          className="h-6 px-2.5 rounded-md border border-[var(--gd-primary)]/35 bg-[var(--gd-surface)]/80 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400 hover:border-red-500/30 text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
        >
          {t('coverPrefetchCancel')}
        </TooltipButton>
      )}
    </div>
  );
}
