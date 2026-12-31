import React, { useState, useMemo, useRef } from 'react';
import { useI18n } from '../../../context/I18nContext';
import {
  IconFolder,
  IconFile,
  IconPdf,
  IconImage,
  IconVideo,
} from '../../../components/DriveIcons';
import {
  getLiveScanPage,
  getScanPhaseProgress,
} from '../../../utils/gdriveWorkspaceState';

function formatSize(bytes) {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function getItemIcon(isFolder, name = '') {
  if (isFolder) {
    return <IconFolder className="h-4 w-4 shrink-0 text-amber-500" />;
  }
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.pdf') || lower.endsWith('.epub') || lower.endsWith('.mobi')) {
    return <IconPdf className="h-4 w-4 shrink-0" />;
  }
  if (/\.(jpg|jpeg|png|webp|gif|bmp|svg)$/.test(lower)) {
    return <IconImage className="h-4 w-4 shrink-0" />;
  }
  if (/\.(mp4|mkv|avi|mov|webm)$/.test(lower)) {
    return <IconVideo className="h-4 w-4 shrink-0" />;
  }
  return <IconFile className="h-4 w-4 shrink-0 text-[var(--gd-text-secondary)]" />;
}

function getFileExtension(name = '') {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toUpperCase().slice(0, 6);
}

function formatDate(isoStr, formatter) {
  if (!isoStr) return '—';
  const date = new Date(isoStr);
  return Number.isNaN(date.getTime()) ? '—' : formatter.format(date);
}

export function GDriveLiveScanFeed({
  t: propT,
  items = [],
  filesFound = 0,
  scanPhase = null,
  scanInfo,
  onClose,
}) {
  const { t: contextT, locale } = useI18n();
  const t = propT || contextT;
  const [filterQuery, setFilterQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');

  const scrollRef = useRef(null);
  // Incoming batches replace the array. Hold its reference while the user reads.
  const [reading, setReading] = useState(null);
  const sample = reading?.items ?? items;
  const page = reading?.page ?? 1;
  const result = useMemo(
    () => getLiveScanPage(sample, { query: filterQuery, typeFilter, page }),
    [sample, filterQuery, typeFilter, page],
  );
  const formatter = useMemo(() => new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }), [locale]);

  function navigate(nextPage = null) {
    scrollRef.current.scrollTop = 0;
    setReading(nextPage === null ? null : { items: sample, page: nextPage });
  }

  function changeQuery(value) {
    setFilterQuery(value);
    navigate();
  }

  const rows = useMemo(() => result.rows.map((item, idx) => {
    const ext = item.isFolder ? '' : getFileExtension(item.name);
    return (
      <tr
        key={item.id || idx}
        className="hover:bg-[var(--gd-surface-hover)]/70 transition-colors"
      >
        <td className="py-1.5 px-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {getItemIcon(item.isFolder, item.name)}
            <span
              className={`truncate ${
                item.isFolder
                  ? 'font-medium text-[var(--gd-text)]'
                  : 'text-[var(--gd-text)]'
              }`}
              onMouseEnter={(e) => {
                const el = e.currentTarget;
                el.title = el.scrollWidth > el.clientWidth ? (item.name || '') : '';
              }}
            >
              {item.name}
            </span>
            {item.isFolder ? (
              <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400">
                {t('gdriveLiveFeedTypeFolder')}
              </span>
            ) : ext ? (
              <span className="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-500/10 text-[var(--gd-text-secondary)]">
                {ext}
              </span>
            ) : null}
          </div>
        </td>
        <td className="py-1.5 px-3 w-24 text-right font-mono text-[11px] text-[var(--gd-text-secondary)] whitespace-nowrap">
          {item.isFolder ? '—' : formatSize(item.size)}
        </td>
        <td className="py-1.5 px-3 w-36 text-right text-[11px] text-[var(--gd-text-secondary)] tabular-nums whitespace-nowrap">
          {formatDate(item.modifiedTime, formatter)}
        </td>
      </tr>
    );
  }), [result.rows, formatter, t]);

  const navClass = 'h-6 px-2 rounded-md border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';
  const progressPct = getScanPhaseProgress(scanPhase, scanInfo);

  const typeTabs = [
    { key: 'all', label: t('gdriveLiveFeedFilterAll') },
    { key: 'files', label: t('gdriveCacheTypeFiles') },
    { key: 'folders', label: t('gdriveCacheTypeFolders') },
  ];

  return (
    <div className="mx-3 mt-1.5 shrink-0 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden flex flex-col max-h-64 animate-fadeIn">
      {/* Subtle top progress bar */}
      <div className="h-0.5 w-full bg-[var(--gd-border)]/50 shrink-0 overflow-hidden">
        <div
          className="h-full bg-[var(--gd-primary)] transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Compact Header Toolbar */}
      <div className="px-3 py-1.5 bg-[var(--gd-surface-elevated)] border-b border-[var(--gd-border)]/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
          </span>
          <span className="text-xs font-semibold text-[var(--gd-text)] whitespace-nowrap">
            {t('gdriveLiveFeedTitle')}
          </span>
          <span className="px-1.5 py-0.5 rounded-full bg-[var(--gd-surface)] border border-[var(--gd-border)]/70 text-[11px] font-semibold text-[var(--gd-text-secondary)] tabular-nums whitespace-nowrap">
            {result.count.toLocaleString()}/{sample.length.toLocaleString()}
            {filesFound > sample.length ? ` · ${filesFound.toLocaleString()}` : ''}
          </span>

          {/* Soft Primary Type Filter Chips */}
          <div className="flex items-center gap-1 ml-1">
            {typeTabs.map((tab) => {
              const active = typeFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setTypeFilter(tab.key); navigate(); }}
                  className={`h-6 px-2 rounded-md border text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30 font-semibold'
                      : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Search Input with smooth focus ring */}
          <div className="relative flex items-center">
            <svg
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--gd-text-secondary)] opacity-70"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder={t('gdriveLiveFeedFilterPlaceholder')}
              value={filterQuery}
              onChange={(e) => changeQuery(e.target.value)}
              className="h-7 w-44 rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] pl-7 pr-6 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)]/60 focus:border-[var(--gd-primary)] focus:ring-[3px] focus:ring-[var(--gd-primary-light)] transition-colors"
            />
            {filterQuery && (
              <button
                type="button"
                onClick={() => changeQuery('')}
                aria-label={t('gdriveClearSearch')}
                className="absolute right-1 h-5 w-5 rounded-md flex items-center justify-center text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] cursor-pointer transition-colors"
              >
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('gdriveLiveFeedHideTooltip')}
              className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] cursor-pointer transition-colors"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
              </svg>
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={(event) => {
          if (!reading && event.currentTarget.scrollTop > 0) setReading({ items, page: 1 });
        }}
        className="flex-1 overflow-y-auto min-h-0 text-xs"
      >
        {result.count === 0 ? (
          <div className="py-6 px-4 text-center text-[var(--gd-text-secondary)] flex flex-col items-center justify-center gap-1.5">
            {sample.length === 0 ? (
              <>
                <svg className="animate-spin h-4 w-4 text-[var(--gd-primary)] opacity-80" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3.5" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                <span className="text-xs mt-0.5">{t('gdriveLiveFeedLoading')}</span>
              </>
            ) : filterQuery.trim() ? (
              <span>{t('gdriveLiveFeedEmptyFilter', { query: filterQuery.trim() })}</span>
            ) : (
              <span>{t('gdriveLiveFeedEmptyType')}</span>
            )}
          </div>
        ) : (
          <table className="w-full table-fixed text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[var(--gd-surface)] border-b border-[var(--gd-border)] text-[11px] font-medium text-[var(--gd-text-secondary)]">
              <tr>
                <th className="py-1.5 px-3 min-w-0">{t('gdriveLiveFeedColItem')}</th>
                <th className="py-1.5 px-3 w-24 text-right whitespace-nowrap">{t('gdriveLiveFeedColSize')}</th>
                <th className="py-1.5 px-3 w-36 text-right whitespace-nowrap">{t('gdriveLiveFeedColMtime')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--gd-border)]/50">
              {rows}
            </tbody>
          </table>
        )}
      </div>
      {result.count > 0 && (
        <div className="flex flex-wrap shrink-0 items-center gap-2 border-t border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] px-3 py-1 text-[11px] text-[var(--gd-text-secondary)] tabular-nums">
          <span>{t('gdrivePaginationRange', { start: result.start, end: result.end, total: result.count })}</span>
          {reading && (
            <button type="button" onClick={() => navigate()}
              className="h-6 px-2 rounded-md bg-[var(--gd-primary-light)] text-[var(--gd-primary)] font-semibold cursor-pointer">
              {t('gdriveLiveFeedLatest')}
            </button>
          )}
          {result.totalPages > 1 && (
            <>
              <span className="ml-auto">{t('gdrivePaginationPage', { page: result.page, totalPages: result.totalPages })}</span>
              <button type="button" className={navClass} disabled={result.page === 1} onClick={() => navigate(result.page - 1)}>
                {t('gdrivePaginationPrevious')}
              </button>
              <button type="button" className={navClass} disabled={result.page === result.totalPages} onClick={() => navigate(result.page + 1)}>
                {t('gdrivePaginationNext')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
