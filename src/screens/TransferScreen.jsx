import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../context/I18nContext';
import { useTransfers } from '../hooks/useTransfers';
import { IconClose } from '../components/DriveIcons';
import { TooltipButton } from '../components/TooltipButton';
import { WorkspaceSubHeader } from '../components/WorkspaceSubHeader';
import { PaginationFooter } from '../components/PaginationFooter';
import { ActivityWorkspaceCard } from '../components/ActivityWorkspaceCard';
import { formatEta, formatSize, formatSpeed } from '../utils/format';
import { summarizeTransferTasks } from '../utils/transferViewState';
import { paginateItems } from '../utils/pagination';
import { EXT_BADGE_CLASSES, getFileExtensionBadge } from '../utils/gdriveActivityView';
import { getSelectionSummary, reconcileSelection, toggleSelectAll } from '../utils/gdriveSelection';
import { getGDriveActivityStripContainerClass } from '../utils/gdriveWorkspaceState';
import { getSubTabButtonClass } from '../utils/workspaceUi';
import { sortQueueItems, reorderQueueIds } from '../utils/queueOrdering';

function IconDragGrip({ className = 'h-3.5 w-3.5 shrink-0' }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="5.5" cy="3.5" r="1.25" />
      <circle cx="10.5" cy="3.5" r="1.25" />
      <circle cx="5.5" cy="8" r="1.25" />
      <circle cx="10.5" cy="8" r="1.25" />
      <circle cx="5.5" cy="12.5" r="1.25" />
      <circle cx="10.5" cy="12.5" r="1.25" />
    </svg>
  );
}

function SortChevron({ active, direction }) {
  if (!active) {
    return (
      <svg className="h-3.5 w-3.5 shrink-0 opacity-35" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.7} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 6.5l3-3 3 3M5 9.5l3 3 3-3" />
      </svg>
    );
  }
  return (
    <svg className="h-3.5 w-3.5 shrink-0 text-[var(--gd-primary)]" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      {direction === 'asc' ? (
        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 9.5l3.5-3.5 3.5 3.5" />
      ) : (
        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 6.5l3.5 3.5 3.5-3.5" />
      )}
    </svg>
  );
}

function IconFolderFilled({ className = 'h-4 w-4 shrink-0' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
    </svg>
  );
}

function resolveLiveTransfersHeaderSlot(currentEl) {
  if (typeof document === 'undefined') return null;
  if (currentEl && currentEl.isConnected) return currentEl;
  return document.getElementById('tv-transfers-header-slot');
}

export function TransferScreen({ isActive = true }) {
  const { t } = useI18n();
  const transfers = useTransfers({ enabled: true });
  const [directionTab, setDirectionTab] = useState('upload');
  const [activeTab, setActiveTab] = useState('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [retryingAll, setRetryingAll] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [sortState, setSortState] = useState({ field: null, direction: 'asc' });
  const [draggedId, setDraggedId] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const scrollRef = useRef(null);
  const [headerSlotEl, setHeaderSlotEl] = useState(() =>
    resolveLiveTransfersHeaderSlot(null),
  );

  useEffect(() => {
    if (!isActive) return undefined;
    setHeaderSlotEl((prev) => resolveLiveTransfersHeaderSlot(prev));
    return undefined;
  }, [isActive]);

  const activeHeaderSlotEl = isActive ? resolveLiveTransfersHeaderSlot(headerSlotEl) : null;

  useEffect(() => {
    setPage(1);
  }, [directionTab, activeTab, searchQuery]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [directionTab, activeTab]);

  const uploadActiveCount = useMemo(
    () =>
      transfers.tasks.filter(
        (task) =>
          task?.kind === 'upload' &&
          (task.status === 'running' || task.status === 'queued' || task.status === 'paused'),
      ).length,
    [transfers.tasks],
  );

  const downloadActiveCount = useMemo(
    () =>
      transfers.tasks.filter(
        (task) =>
          task?.kind === 'download' &&
          (task.status === 'running' || task.status === 'queued' || task.status === 'paused'),
      ).length,
    [transfers.tasks],
  );

  const directionTasks = useMemo(
    () => transfers.tasks.filter((task) => task?.kind === directionTab),
    [transfers.tasks, directionTab],
  );

  const summary = useMemo(
    () => summarizeTransferTasks(directionTasks, searchQuery, 'all'),
    [directionTasks, searchQuery],
  );

  const {
    active,
    failed,
    history,
    finished,
    filteredActive,
    filteredFailed,
    filteredHistory,
    runningCount,
    failedCount,
    downloadSpeedBps,
    uploadSpeedBps,
    totalSpeedBps,
  } = summary;

  const baseList =
    activeTab === 'active'
      ? filteredActive
      : activeTab === 'errors'
        ? filteredFailed
        : filteredHistory;

  const currentList = useMemo(() => {
    if (activeTab === 'active' || !sortState.field) return baseList;
    return sortQueueItems(baseList, sortState, {
      getName: (item) => item.label,
      getSize: (item) => Number(item.totalBytes) || 0,
      isActive: (item) => item.status === 'running',
    });
  }, [activeTab, baseList, sortState]);

  const handleSort = useCallback((field) => {
    setSortState((prev) => {
      const nextDirection = prev.field === field && prev.direction === 'asc' ? 'desc' : 'asc';
      if (activeTab === 'active') {
        void transfers.sort?.(field, nextDirection, directionTab);
      }
      return { field, direction: nextDirection };
    });
  }, [activeTab, directionTab, transfers]);

  const handleDragStart = useCallback((e, id) => {
    setDraggedId(id);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(id));
    }
  }, []);

  const handleDragOver = useCallback((e, targetId) => {
    e.preventDefault();
    if (!draggedId || draggedId === targetId) return;
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const position = e.clientY >= rect.top + rect.height / 2 ? 'after' : 'before';
    setDropTarget((prev) => (prev?.id === targetId && prev?.position === position ? prev : { id: targetId, position }));
  }, [draggedId]);

  const handleDragLeave = useCallback((e, targetId) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setDropTarget((prev) => (prev?.id === targetId ? null : prev));
  }, []);

  const handleDrop = useCallback((e, targetId) => {
    e.preventDefault();
    const sourceId = draggedId || e.dataTransfer?.getData('text/plain') || null;
    const position = dropTarget?.id === targetId ? dropTarget.position : 'before';
    setDraggedId(null);
    setDropTarget(null);
    if (!sourceId || !targetId || sourceId === targetId) return;

    const waitingIds = active
      .filter((item) => item.status === 'queued' || item.status === 'paused')
      .map((item) => item.id);
    const nextIds = reorderQueueIds(waitingIds, sourceId, targetId, position);
    setSortState({ field: null, direction: 'asc' });
    void transfers.reorder?.(nextIds, directionTab);
  }, [draggedId, dropTarget, active, transfers, directionTab]);

  const handleDragEnd = useCallback(() => {
    setDraggedId(null);
    setDropTarget(null);
  }, []);

  const getSortTitle = (field) => {
    const base = field === 'size' ? t('queueSortBySize') : t('queueSortByName');
    if (sortState.field !== field) return base;
    return `${base} (${sortState.direction === 'asc' ? t('queueSortAsc') : t('queueSortDesc')})`;
  };

  const rawTabCount =
    activeTab === 'active'
      ? active.length
      : activeTab === 'errors'
        ? failed.length
        : history.length;

  const pagination = useMemo(
    () => paginateItems(currentList, page, pageSize),
    [currentList, page, pageSize],
  );

  useEffect(() => {
    setSelectedIds((prev) => reconcileSelection(prev, currentList, (item) => item.id));
  }, [currentList]);

  const selectionSummary = useMemo(
    () => getSelectionSummary(selectedIds, currentList, (item) => item.id),
    [selectedIds, currentList],
  );

  const toggleRowSelection = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handlePageChange = useCallback((nextPage) => {
    setPage(nextPage);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const handlePageSizeChange = useCallback((nextSize) => {
    setPageSize(nextSize);
    setPage(1);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const handleRetryAllFailed = async () => {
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

  const handleOpenTaskFolder = useCallback((task) => {
    if (task.kind === 'download') {
      const api = window.televault?.vault?.openDownloadFolder;
      if (api) {
        void api(task.metadata?.localPath || null);
      } else {
        void window.televault?.shell?.showItemInFolder?.(task.metadata?.localPath || null);
      }
      return;
    }
    if (task.metadata?.vaultPath) {
      const vaultDir = task.metadata.vaultPath.substring(
        0,
        task.metadata.vaultPath.lastIndexOf('/'),
      );
      window.dispatchEvent(new CustomEvent('gd-navigate', { detail: `${vaultDir}/` }));
    }
  }, []);

  const downloadSpeedText = formatSpeed(downloadSpeedBps);
  const uploadSpeedText = formatSpeed(uploadSpeedBps);
  const fallbackSpeedText =
    !downloadSpeedText && !uploadSpeedText ? formatSpeed(totalSpeedBps) : null;

  const hasRunningOrQueued = active.some(
    (task) => task.status === 'running' || task.status === 'queued',
  );
  const hasPausedOnly = !hasRunningOrQueued && active.some((task) => task.status === 'paused');

  const overallProgressPct = useMemo(() => {
    if (active.length === 0) return 0;
    const total = active.reduce((sum, task) => sum + Math.min(1, Math.max(0, Number(task.progress) || 0)), 0);
    return Math.min(100, Math.max(0, Math.round((total / active.length) * 100)));
  }, [active]);

  const currentTaskLabel = useMemo(() => {
    const runningTask = active.find((task) => task.status === 'running');
    return runningTask?.label || active[0]?.label || '';
  }, [active]);

  const liveActivityPill =
    active.length > 0 ? (
      <div className={getGDriveActivityStripContainerClass(Boolean(activeHeaderSlotEl))}>
        <div className={`flex items-center gap-2 min-w-0 ${activeHeaderSlotEl ? '' : 'flex-1'}`}>
          {hasPausedOnly ? (
            <>
              <svg className="h-4 w-4 text-amber-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10 9v6m4-6v6" />
              </svg>
              <span className="font-semibold text-[var(--gd-text)] truncate">
                {t('transfersActionPause')}
              </span>
            </>
          ) : (
            <>
              {currentTaskLabel && (
                <span className="text-[var(--gd-text-secondary)] truncate max-w-xs hidden sm:inline">
                  {currentTaskLabel}
                </span>
              )}

              {runningCount > 0 && (downloadSpeedText || uploadSpeedText || fallbackSpeedText) && (
                <span className="font-mono text-[var(--gd-text-secondary)] hidden md:inline-flex items-center gap-2 shrink-0 tabular-nums">
                  {currentTaskLabel && <span aria-hidden="true">·</span>}
                  {downloadSpeedText && (
                    <span className="text-[var(--gd-primary)]" title={t('transfersDirectionDownload')}>
                      ↓ {downloadSpeedText}
                    </span>
                  )}
                  {uploadSpeedText && (
                    <span className="text-emerald-600 dark:text-emerald-400" title={t('transfersDirectionUpload')}>
                      ↑ {uploadSpeedText}
                    </span>
                  )}
                  {fallbackSpeedText && <span>{fallbackSpeedText}</span>}
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden sm:flex items-center gap-2">
            <div className={`${activeHeaderSlotEl ? 'w-16' : 'w-24'} h-1.5 rounded-full bg-[var(--gd-border)] overflow-hidden`}>
              <div
                className="h-full bg-[var(--gd-primary)] rounded-full transition-all duration-300"
                style={{ width: `${overallProgressPct}%` }}
              />
            </div>
            <span className="font-semibold text-[var(--gd-primary)] tabular-nums whitespace-nowrap">
              {overallProgressPct}%
            </span>
          </div>
        </div>
      </div>
    ) : null;

  const tabs = useMemo(
    () => [
      { key: 'active', label: t('gdriveTabQueue'), count: active.length, badgeTone: 'amber' },
      { key: 'errors', label: t('transfersTabErrorsLabel'), count: failed.length, badgeTone: 'red' },
      { key: 'history', label: t('transfersTabHistoryLabel'), count: history.length, badgeTone: 'emerald' },
    ],
    [t, active.length, failed.length, history.length],
  );

  const headerRight = (
    <>
      {activeTab === 'active' && active.length > 0 && (
        <button
          type="button"
          onClick={() => transfers.cancelAll(directionTab)}
          className="h-8 px-2.5 rounded-lg border border-[var(--gd-border)] hover:bg-red-500/10 hover:border-red-500/30 text-red-500 font-semibold transition-colors cursor-pointer"
        >
          {t('transfersCancelAll')}
        </button>
      )}

      {activeTab === 'errors' && failedCount > 0 && (
        <button
          type="button"
          disabled={retryingAll}
          onClick={handleRetryAllFailed}
          className="h-8 px-2.5 rounded-lg bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border border-[var(--gd-primary)]/25 font-semibold hover:bg-[var(--gd-primary)]/20 transition-colors cursor-pointer disabled:opacity-50"
        >
          {t('transfersRetryAllFailed')}
        </button>
      )}

      {(activeTab === 'history' || activeTab === 'errors') && finished.length > 0 && (
        <button
          type="button"
          onClick={() => transfers.clearFinished()}
          className="h-8 px-2.5 rounded-lg border border-[var(--gd-border)] hover:bg-red-500/10 hover:border-red-500/30 text-red-500 font-semibold transition-colors cursor-pointer"
        >
          {t('transfersClear')}
        </button>
      )}
    </>
  );

  const selectionBar =
    selectionSummary.selectedCount > 0 ? (
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-[var(--gd-primary-light)]/60 px-3.5 py-2 border-b border-[var(--gd-primary)]/25 text-xs">
        <div className="flex items-center gap-2.5">
          <span className="font-semibold text-[var(--gd-primary)] tabular-nums">
            {t('gdriveSelectedFilesCount', { n: selectionSummary.selectedCount })}
          </span>
          <button
            type="button"
            className="h-7 px-2.5 rounded-lg text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface)] font-medium transition-colors cursor-pointer"
            onClick={() => setSelectedIds(new Set())}
          >
            {t('gdriveBtnDeselect')}
          </button>
        </div>
        <div className="flex items-center gap-2">
          {activeTab === 'errors' && (
            <button
              type="button"
              className="h-8 px-3 rounded-lg bg-[var(--gd-surface)] text-[var(--gd-primary)] border border-[var(--gd-primary)]/30 font-semibold hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer"
              onClick={async () => {
                for (const id of selectionSummary.selectedIds) {
                  await transfers.retry(id);
                }
                setSelectedIds(new Set());
              }}
            >
              {t('gdriveBtnRetrySelectedCount', { count: selectionSummary.selectedCount })}
            </button>
          )}
          {activeTab === 'active' && (
            <button
              type="button"
              className="h-8 px-3 rounded-lg bg-[var(--gd-surface)] hover:bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/30 font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              onClick={async () => {
                for (const id of selectionSummary.selectedIds) {
                  await transfers.cancel(id);
                }
                setSelectedIds(new Set());
              }}
            >
              <IconClose className="h-3.5 w-3.5" />
              <span>
                {t('transfersActionCancel')} ({selectionSummary.selectedCount})
              </span>
            </button>
          )}
        </div>
      </div>
    ) : null;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--gd-bg)]">
      {isActive && liveActivityPill
        ? activeHeaderSlotEl
          ? createPortal(liveActivityPill, activeHeaderSlotEl)
          : liveActivityPill
        : null}

      {/* Top Sub-Header matching Google Drive [Tệp & Thư mục | Hoạt động] + [Tiếp tục / Tạm dừng] */}
      <WorkspaceSubHeader>
        <div className="flex items-center gap-1.5 text-xs shrink-0" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={directionTab === 'upload'}
            onClick={() => setDirectionTab('upload')}
            className={getSubTabButtonClass(directionTab === 'upload')}
          >
            <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
            <span>{t('transfersTabUpload')}</span>
            {uploadActiveCount > 0 && (
              <span className="text-xs px-1.5 py-0.5 rounded-full font-semibold tabular-nums leading-none bg-amber-500/15 text-amber-700 dark:text-amber-300">
                {uploadActiveCount.toLocaleString()}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={directionTab === 'download'}
            onClick={() => setDirectionTab('download')}
            className={getSubTabButtonClass(directionTab === 'download')}
          >
            <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            <span>{t('transfersTabDownload')}</span>
            {downloadActiveCount > 0 && (
              <span className="text-xs px-1.5 py-0.5 rounded-full font-semibold tabular-nums leading-none bg-amber-500/15 text-amber-700 dark:text-amber-300">
                {downloadActiveCount.toLocaleString()}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasRunningOrQueued && (
            <button
              type="button"
              onClick={() => transfers.pauseAll(directionTab)}
              className="h-9 px-3.5 rounded-xl bg-[var(--gd-primary)] hover:bg-[var(--gd-primary-hover)] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10 9v6m4-6v6" />
              </svg>
              <span>{t('transfersActionPause')}</span>
            </button>
          )}

          {hasPausedOnly && (
            <button
              type="button"
              onClick={() => transfers.resumeAll(directionTab)}
              className="h-9 px-3.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/35 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <svg className="h-3.5 w-3.5 shrink-0" fill="currentColor" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" />
              </svg>
              <span>{t('transferResume')}</span>
            </button>
          )}
        </div>
      </WorkspaceSubHeader>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden px-3 pb-2.5 pt-1.5">
        <ActivityWorkspaceCard
          tabs={tabs}
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          headerRight={headerRight}
          selectionBar={selectionBar}
          searchValue={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder={t('gdriveActivitySearchPlaceholder')}
        >
        {currentList.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-[var(--gd-text-secondary)] p-8">
            <span>
              {rawTabCount > 0 && searchQuery.trim()
                ? t('transfersNoSearchMatches')
                : activeTab === 'active'
                  ? t('transfersEmptyActive')
                  : activeTab === 'errors'
                    ? t('transfersEmptyErrors')
                    : t('transfersEmptyHistory')}
            </span>
          </div>
        ) : (
          <>
            <div ref={scrollRef} className={`flex-1 min-h-0 overflow-y-auto overflow-x-auto ${selectionSummary.selectedCount > 0 ? 'gd-list-has-selection' : ''}`}>
              <table className="w-full min-w-[720px] table-fixed border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-[var(--gd-surface)]">
                  <tr className="border-b border-[var(--gd-border)] text-left text-xs font-semibold text-[var(--gd-text-secondary)]">
                    <th className="w-14 px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                      <div className={`flex items-center justify-center ${activeTab === 'active' ? 'pl-5' : ''}`}>
                        <input
                          type="checkbox"
                          className="cursor-pointer accent-[var(--gd-primary)] align-middle"
                          checked={selectionSummary.allSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = selectionSummary.someSelected;
                          }}
                          onChange={() => {
                            setSelectedIds(toggleSelectAll(selectedIds, currentList, (item) => item.id));
                          }}
                          title={selectionSummary.allSelected ? t('gdriveBtnDeselect') : t('gdriveBtnSelectAll')}
                          aria-label={t('gdriveBtnSelectAll')}
                        />
                      </div>
                    </th>
                    <th
                      className="px-3 py-2 min-w-0"
                      aria-sort={sortState.field === 'name' ? (sortState.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('name')}
                        title={getSortTitle('name')}
                        className={`inline-flex items-center gap-1 rounded px-1 -ml-1 py-0.5 hover:bg-[var(--gd-hover)] transition-colors cursor-pointer ${
                          sortState.field === 'name' ? 'text-[var(--gd-primary)]' : 'text-[var(--gd-text-secondary)]'
                        }`}
                      >
                        <span>{t('gdriveColFileName')}</span>
                        <SortChevron active={sortState.field === 'name'} direction={sortState.direction} />
                      </button>
                    </th>
                    <th
                      className="w-28 px-3 py-2 text-right whitespace-nowrap"
                      aria-sort={sortState.field === 'size' ? (sortState.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('size')}
                        title={getSortTitle('size')}
                        className={`inline-flex items-center justify-end gap-1 rounded px-1 -mr-1 py-0.5 hover:bg-[var(--gd-hover)] transition-colors cursor-pointer ${
                          sortState.field === 'size' ? 'text-[var(--gd-primary)]' : 'text-[var(--gd-text-secondary)]'
                        }`}
                      >
                        <span>{t('gdriveColSize')}</span>
                        <SortChevron active={sortState.field === 'size'} direction={sortState.direction} />
                      </button>
                    </th>
                    <th className="w-[290px] px-4 py-2 whitespace-nowrap">{t('transfersColProgress')}</th>
                    <th className="w-24 px-3 py-2 text-right whitespace-nowrap">{t('gdriveActivityColActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((task) => {
                    const pct = Math.min(100, Math.max(0, Math.round((task.progress || 0) * 100)));
                    const speedText = formatSpeed(task.speedBps);
                    const etaText = formatEta(task.etaSeconds);
                    const metaText = [speedText, etaText ? `ETA ${etaText}` : null].filter(Boolean).join(' · ');
                    const extBadge = getFileExtensionBadge(task.label);
                    const isUpload = task.kind === 'upload';
                    const isDownload = task.kind === 'download';
                    const isSelected = selectedIds.has(task.id);
                    const canDrag = activeTab === 'active' && (task.status === 'queued' || task.status === 'paused');
                    const dropPosition = dropTarget?.id === task.id ? dropTarget.position : null;
                    const dropIndicatorClass = dropPosition === 'before'
                      ? 'border-t-2 border-t-[var(--gd-primary)]'
                      : dropPosition === 'after'
                        ? 'border-b-2 border-b-[var(--gd-primary)]'
                        : '';

                    return (
                      <tr
                        key={task.id}
                        draggable={canDrag}
                        onDragStart={canDrag ? (e) => handleDragStart(e, task.id) : undefined}
                        onDragOver={canDrag ? (e) => handleDragOver(e, task.id) : undefined}
                        onDragLeave={canDrag ? (e) => handleDragLeave(e, task.id) : undefined}
                        onDrop={canDrag ? (e) => handleDrop(e, task.id) : undefined}
                        onDragEnd={canDrag ? handleDragEnd : undefined}
                        onClick={() => toggleRowSelection(task.id)}
                        className={`gd-row border-b border-[var(--gd-border)] cursor-pointer hover:bg-[var(--gd-hover)] transition-colors ${isSelected ? 'selected' : ''} ${dropIndicatorClass} ${draggedId === task.id ? 'opacity-45' : ''}`}
                      >
                        <td className="w-14 px-2 py-3 align-middle" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-center gap-1">
                            {activeTab === 'active' && (
                              <span
                                className={`inline-flex h-5 w-4 items-center justify-center rounded text-[var(--gd-text-secondary)] ${
                                  canDrag ? 'cursor-grab active:cursor-grabbing opacity-60 hover:opacity-100 hover:bg-[var(--gd-hover)]' : 'opacity-20 cursor-not-allowed'
                                }`}
                                title={canDrag ? t('queueDragToReorder') : t('queueCannotDragRunning')}
                                aria-hidden="true"
                              >
                                <IconDragGrip className="h-3.5 w-3.5" />
                              </span>
                            )}
                            <input
                              type="checkbox"
                              className="gd-row-checkbox cursor-pointer accent-[var(--gd-primary)] align-middle"
                              checked={isSelected}
                              onChange={() => toggleRowSelection(task.id)}
                            />
                          </div>
                        </td>
                        <td className="px-3 py-3 align-middle min-w-0">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className={`mt-0.5 inline-flex h-6 w-10 shrink-0 items-center justify-center rounded-md border text-[10px] font-bold tracking-tight ${
                                EXT_BADGE_CLASSES[extBadge.tone] || EXT_BADGE_CLASSES.neutral
                              }`}
                            >
                              {extBadge.label}
                            </span>
                            <div className="min-w-0 flex-1 flex flex-col justify-center">
                              <span
                                className={`text-xs font-semibold truncate ${
                                  isSelected ? 'text-[var(--gd-primary)]' : 'text-[var(--gd-text)]'
                                }`}
                                title={task.label}
                              >
                                {task.label}
                              </span>
                              <div className="text-[11px] text-[var(--gd-text-secondary)] truncate flex items-center gap-1.5 mt-0.5 opacity-80">
                                {isUpload && (
                                  <span className="text-emerald-600 dark:text-emerald-400 font-medium shrink-0">
                                    ↑ {t('transfersDirectionUpload')}
                                  </span>
                                )}
                                {isDownload && (
                                  <span className="text-[var(--gd-primary)] font-medium shrink-0">
                                    ↓ {t('transfersDirectionDownload')}
                                  </span>
                                )}
                                {(isUpload || isDownload) && task.metadata?.vaultPath && (
                                  <span aria-hidden="true">·</span>
                                )}
                                {task.metadata?.vaultPath && (
                                  <span className="truncate" title={task.metadata.vaultPath}>
                                    {task.metadata.vaultPath}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="w-28 px-3 py-3 align-middle text-right text-xs font-medium text-[var(--gd-text-secondary)] tabular-nums whitespace-nowrap">
                          {task.totalBytes > 0 ? formatSize(task.totalBytes) : '—'}
                        </td>

                        <td className="w-[290px] px-4 py-3 align-middle text-xs">
                          {task.status === 'running' ? (
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gd-text)]">
                                  <span className={`h-1.5 w-1.5 rounded-full ${isUpload ? 'bg-emerald-500' : 'bg-blue-500'}`} />
                                  <span>{isUpload ? t('transfersDirectionUpload') : t('transfersDirectionDownload')}</span>
                                </span>
                                <span className={`font-semibold tabular-nums shrink-0 ${isUpload ? 'text-emerald-600 dark:text-emerald-400' : 'text-blue-600 dark:text-blue-400'}`}>
                                  {metaText ? `${pct}% · ${metaText}` : `${pct}%`}
                                </span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-700/60 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-[width] duration-300 ${isUpload ? 'bg-emerald-500' : 'bg-blue-500'}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          ) : task.status === 'queued' ? (
                            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/70 px-3 py-1 text-xs text-[var(--gd-text-secondary)]">
                              <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                              <span className="truncate">{t('transfersWaitingLabel')}</span>
                            </div>
                          ) : task.status === 'paused' ? (
                            <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs text-amber-700 dark:text-amber-300">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                              <span className="truncate">{t('transfersActionPause')}{pct > 0 ? ` · ${pct}%` : ''}</span>
                            </div>
                          ) : task.status === 'done' ? (
                            <span className="inline-flex items-center whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              {t('transfersStatusDoneBadge')}
                            </span>
                          ) : (
                            <div className="space-y-1 min-w-0">
                              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-semibold text-red-600 dark:text-red-400">
                                {t('gdriveActivityStatusFailed')}
                              </span>
                              {task.error && (
                                <span className="text-[11px] text-red-600 dark:text-red-400 break-words line-clamp-2 block" title={task.error}>
                                  {task.error}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="w-24 px-3 py-3 align-middle text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1">
                            {task.status === 'failed' && (
                              <TooltipButton
                                type="button"
                                tooltip={t('transferRetry')}
                                aria-label={t('transferRetry')}
                                onClick={() => transfers.retry(task.id)}
                                className="inline-flex h-8 whitespace-nowrap items-center rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] px-2.5 text-xs font-semibold text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] hover:border-[var(--gd-primary)]/30 transition-colors cursor-pointer"
                              >
                                {t('transferRetry')}
                              </TooltipButton>
                            )}

                            {(task.status === 'queued' || task.status === 'running' || task.status === 'paused') && (
                              <>
                                {(task.kind === 'download' || task.metadata?.vaultPath) && (
                                  <TooltipButton
                                    type="button"
                                    tooltip={task.kind === 'download' ? t('transfersOpenDownloadFolder') : t('openFolder')}
                                    aria-label={task.kind === 'download' ? t('transfersOpenDownloadFolder') : t('openFolder')}
                                    onClick={() => handleOpenTaskFolder(task)}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] hover:text-[var(--gd-primary)] hover:bg-[var(--gd-primary)]/10 transition-colors cursor-pointer"
                                  >
                                    <IconFolderFilled className="h-4 w-4" />
                                  </TooltipButton>
                                )}
                                <TooltipButton
                                  type="button"
                                  tooltip={t('transfersActionCancel')}
                                  aria-label={t('transfersActionCancel')}
                                  onClick={() => transfers.cancel(task.id)}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                                >
                                  <IconClose className="h-4 w-4" />
                                </TooltipButton>
                              </>
                            )}

                            {task.status === 'done' && (task.kind === 'download' || task.metadata?.vaultPath) && (
                              <TooltipButton
                                type="button"
                                tooltip={task.kind === 'download' ? t('transfersOpenDownloadFolder') : t('openFolder')}
                                aria-label={task.kind === 'download' ? t('transfersOpenDownloadFolder') : t('openFolder')}
                                onClick={() => handleOpenTaskFolder(task)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] hover:text-[var(--gd-primary)] hover:bg-[var(--gd-primary)]/10 transition-colors cursor-pointer"
                              >
                                <IconFolderFilled className="h-4 w-4" />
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

            <PaginationFooter
              t={t}
              page={pagination.page}
              totalPages={pagination.totalPages}
              pageSize={pagination.pageSize}
              totalItems={pagination.totalItems}
              startRow={pagination.startRow}
              endRow={pagination.endRow}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
            />
          </>
        )}
        </ActivityWorkspaceCard>
      </div>
    </div>
  );
}
