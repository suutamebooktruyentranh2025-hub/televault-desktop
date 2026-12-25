import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFolderHistory } from '../../../hooks/useFolderHistory';
import {
  IconFolder,
  IconFolderGrid,
  IconFile,
  IconPdf,
  IconImage,
  IconVideo,
  IconListView,
  IconGridView,
} from '../../../components/DriveIcons';
import { TooltipButton } from '../../../components/TooltipButton';
import { SettingsSelect } from '../../../components/SettingsSelect';
import { CoverPrefetchProgressBar } from '../../../components/CoverPrefetchProgressBar';
import { useToast } from '../../../context/ToastContext';
import { useDialog } from '../../../context/DialogContext';
import { getRelativeSubfolder } from '../../../utils/gdrivePathUtils';
import { useCoverThumbnail } from '../../../hooks/useCoverThumbnail';
import {
  applyConditionalTruncationTitle,
  formatCoverFormatsBadge,
  isPreviewableImageName,
} from '../../../utils/coverUrl';

function formatSize(bytes) {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    return d.toLocaleString('vi-VN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return dateStr;
  }
}

function getFileIcon(item) {
  if (item.isFolder) {
    return <IconFolder className="h-4 w-4 shrink-0 text-amber-500" />;
  }
  const name = String(item.name || '').toLowerCase();
  if (name.endsWith('.pdf')) return <IconPdf className="h-4 w-4 shrink-0" />;
  if (name.endsWith('.jpg') || name.endsWith('.png') || name.endsWith('.webp') || name.endsWith('.gif')) {
    return <IconImage className="h-4 w-4 shrink-0" />;
  }
  if (name.endsWith('.mp4') || name.endsWith('.mkv') || name.endsWith('.webm') || name.endsWith('.avi')) {
    return <IconVideo className="h-4 w-4 shrink-0" />;
  }
  return <IconFile className="h-4 w-4 shrink-0 text-zinc-400" />;
}

function renderStatusBadge(status, errorMessage, t, item = null) {
  if (item?.isFolder) {
    const total = item.folderTotalFiles || 0;
    const synced = item.folderSyncedCount || 0;
    const isSynced = item.isSynced || (total > 0 && synced >= total);

    if (isSynced) {
      return (
        <span
          title={total > 0 ? `${synced}/${total} ${t('gdriveUnitFiles')}` : undefined}
          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          {t('gdriveCacheStatusSynced')}
        </span>
      );
    }

    if (synced > 0) {
      return (
        <span
          title={`${synced}/${total} ${t('gdriveUnitFiles')}`}
          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          📁 {synced}/{total}
        </span>
      );
    }

    if (total > 0) {
      return (
        <span
          title={`0/${total} ${t('gdriveUnitFiles')}`}
          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-dashed border-sky-500/30"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
          {t('gdriveCacheStatusPending')}
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-zinc-500/10 text-zinc-500 border border-zinc-500/20">
        📁 {t('gdriveCacheStatusFolder')}
      </span>
    );
  }

  switch (status) {
    case 'synced':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          {t('gdriveCacheStatusSynced')}
        </span>
      );
    case 'queued':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 animate-pulse">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          {t('gdriveCacheStatusQueued')}
        </span>
      );
    case 'error':
      return (
        <span
          title={errorMessage || t('gdriveSyncErrorGeneric')}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20 cursor-help"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
          {t('gdriveCacheStatusError')}
        </span>
      );
    case 'skipped':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-zinc-500/10 text-zinc-500 border border-zinc-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
          {t('gdriveCacheStatusSkipped')}
        </span>
      );
    case 'trashed':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/10 text-rose-500 border border-rose-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
          {t('gdriveCacheStatusTrashed')}
        </span>
      );
    case 'pending':
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-dashed border-sky-500/30">
          <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
          {t('gdriveCacheStatusPending')}
        </span>
      );
  }
}

/**
 * Detail panel: breadcrumb + toolbar + file table for the selected folder.
 */
export function GDriveFolderDetail({
  historyActive,
  folderHistory,
  selectFolder,
  t,
  items,
  total,
  page,
  setPage,
  limit,
  setLimit,
  search,
  handleSearchChange,
  status,
  handleStatusChange,
  sortBy,
  sortOrder,
  handleSort,
  loading,
  actionBusyId,
  syncFolderBusy,
  handleSyncFile,
  handleSyncFolder,
  handleOpenInVault,
  navigateToFolder,
  selectedFolderId,
  selectedFolderPath,
  navigateToBreadcrumb,
  includeSubfolders,
  handleToggleIncludeSubfolders,
  onRefresh,
}) {
  const { showToast } = useToast();
  const { confirm } = useDialog();
  const [coverPrefetch, setCoverPrefetch] = useState(null);

  useEffect(() => {
    window.televault?.gdrive?.getCoverPrefetchStatus?.().then((res) => {
      if (res?.ok && res.running) setCoverPrefetch(res);
    }).catch(() => {});
    const unsub = window.televault?.gdrive?.onCoverPrefetchProgress?.((payload) => {
      setCoverPrefetch(payload?.running ? payload : null);
    });
    return () => unsub?.();
  }, []);

  const handlePrefetchDriveCovers = useCallback(async () => {
    if (coverPrefetch?.running) return;
    const confirmed = await confirm(t('coverPrefetchConfirm'));
    if (!confirmed) return;
    try {
      const targetParent = selectedFolderId && selectedFolderId !== 'root' ? selectedFolderId : null;
      const res = await window.televault?.gdrive?.prefetchCovers?.(targetParent);
      if (!res?.ok) {
        if (res?.error === 'already_running') return;
        showToast(t('coverPrefetchError', { error: res?.error || t('unknownError') }), { variant: 'error' });
        return;
      }
      if (res.total === 0) {
        showToast(t('coverPrefetchEmpty'), { variant: 'info' });
      } else if (res.cancelled) {
        showToast(t('coverPrefetchCancelled', { processed: res.processed, total: res.total }), { variant: 'info' });
      } else {
        showToast(t('coverPrefetchDone', {
          downloaded: res.downloaded,
          cached: res.cached,
          failed: res.failed,
        }));
      }
      onRefresh?.();
    } catch (err) {
      showToast(t('coverPrefetchError', { error: String(err?.message || err) }), { variant: 'error' });
    }
  }, [confirm, coverPrefetch?.running, selectedFolderId, onRefresh, showToast, t]);

  const handleCancelDriveCoverPrefetch = useCallback(() => {
    void window.televault?.gdrive?.cancelCoverPrefetch?.();
  }, []);

  const [viewMode, setViewMode] = useState(() => {
    try {
      const saved = localStorage.getItem('televault_gdrive_view_mode');
      if (saved === 'grid' || saved === 'list') return saved;
    } catch {}
    return 'grid';
  });

  const handleChangeViewMode = (nextMode) => {
    setViewMode(nextMode);
    try {
      localStorage.setItem('televault_gdrive_view_mode', nextMode);
    } catch {}
  };

  const scrollRef = useRef(null);
  const pendingScroll = useRef(null);
  const rememberScroll = useFolderHistory({
    history: folderHistory,
    active: historyActive,
    entry: { id: selectedFolderId, path: selectedFolderPath, page, limit, search, sortBy, sortOrder, viewMode },
    restore(entry) {
      pendingScroll.current = entry;
      handleChangeViewMode(entry.viewMode);
      selectFolder(entry.id, entry.path, entry);
    },
  });
  useLayoutEffect(() => {
    const saved = pendingScroll.current;
    if (!saved) return;
    if (saved.id !== selectedFolderId) pendingScroll.current = null;
    else if (!loading && scrollRef.current) {
      scrollRef.current.scrollTop = saved.top ?? 0;
      pendingScroll.current = null;
    }
  }, [loading, selectedFolderId, items]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const startRow = total > 0 ? (page - 1) * limit + 1 : 0;
  const endRow = Math.min(page * limit, total);

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden bg-[var(--gd-surface)]">
      {/* Unified Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 bg-[var(--gd-surface)] px-3 py-1.5 border-b border-[var(--gd-border)]/60">
        {/* Left: Back (if not root) + Status Filter */}
        <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
          {selectedFolderId !== 'root' && selectedFolderPath?.length > 1 && (
            <button
              type="button"
              onClick={() => navigateToBreadcrumb(selectedFolderPath.length - 2)}
              title={selectedFolderPath[selectedFolderPath.length - 2]?.name}
              className="p-1.5 rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] text-[var(--gd-text)] cursor-pointer transition-colors shadow-2xs shrink-0 flex items-center justify-center"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
            </button>
          )}

          {/* Status Filter */}
          <SettingsSelect
            value={status}
            onChange={(val) => handleStatusChange(val)}
            options={[
              { value: 'all', label: t('gdriveCacheStatusAll') },
              { value: 'pending', label: t('gdriveCacheStatusPending') },
              { value: 'synced', label: t('gdriveCacheStatusSynced') },
            ]}
            className="shrink-0"
            style={{ width: '140px' }}
            size="sm"
          />

          {/* Include Subfolders Checkbox */}
          <label
            className="flex items-center gap-1.5 text-xs text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] cursor-pointer select-none px-2.5 py-1.5 transition-colors shrink-0"
            title={t('gdriveCacheIncludeSubfoldersTooltip')}
          >
            <input
              type="checkbox"
              checked={Boolean(includeSubfolders)}
              onChange={(e) => handleToggleIncludeSubfolders?.(e.target.checked)}
              className="rounded border-[var(--gd-border)] text-[var(--gd-primary)] focus:ring-0 cursor-pointer h-3.5 w-3.5"
            />
            <span className="font-medium text-[11px]">{t('gdriveCacheIncludeSubfolders')}</span>
          </label>
        </div>

        {/* Right: Fetch Covers + List / Cover Grid View Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          {coverPrefetch?.running ? (
            <TooltipButton
              type="button"
              disabled
              tooltip={t('coverPrefetchTooltip')}
              aria-label={t('coverPrefetchButton')}
              className="h-8 px-2.5 rounded-lg border border-[var(--gd-primary)]/40 bg-[var(--gd-primary-light)] text-[var(--gd-primary)] text-xs font-medium inline-flex items-center gap-1.5 opacity-90 cursor-default"
            >
              <svg className="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
              </svg>
              <span className="tabular-nums">
                {`${coverPrefetch.processed || 0}/${coverPrefetch.total || 0}`}
              </span>
            </TooltipButton>
          ) : (
            <TooltipButton
              type="button"
              tooltip={t('coverPrefetchTooltip')}
              aria-label={t('coverPrefetchButton')}
              onClick={handlePrefetchDriveCovers}
              className="h-8 w-8 rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:border-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)] text-[var(--gd-text-secondary)] inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="M21 15l-5-5L5 21" />
              </svg>
            </TooltipButton>
          )}
          <div className="h-4 w-[1px] bg-[var(--gd-border)] mx-0.5" />
          <TooltipButton
            type="button"
            tooltip={t('gdriveViewList')}
            aria-label={t('gdriveViewList')}
            onClick={() => handleChangeViewMode('list')}
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              viewMode === 'list'
                ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30'
                : 'border-transparent text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)]'
            }`}
          >
            <IconListView className="h-4 w-4" />
          </TooltipButton>
          <TooltipButton
            type="button"
            tooltip={t('gdriveViewGrid')}
            aria-label={t('gdriveViewGrid')}
            onClick={() => handleChangeViewMode('grid')}
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              viewMode === 'grid'
                ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30'
                : 'border-transparent text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)]'
            }`}
          >
            <IconGridView className="h-4 w-4" />
          </TooltipButton>
        </div>
      </div>

      <CoverPrefetchProgressBar
        progress={coverPrefetch}
        onCancel={handleCancelDriveCoverPrefetch}
        t={t}
      />

      {/* Main Content: Cover Grid or Table */}
      <div
        key={selectedFolderId}
        ref={scrollRef}
        onScroll={event => {
          if (historyActive && !loading) rememberScroll?.({ top: event.currentTarget.scrollTop });
        }}
        className="flex-1 overflow-auto min-h-0"
      >
        {viewMode === 'grid' ? (
          items.length === 0 ? (
            <div className="py-16 text-center">
              <div className="flex flex-col items-center justify-center gap-2">
                <div className="h-10 w-10 rounded-full bg-[var(--gd-surface-elevated)] border border-[var(--gd-border)] flex items-center justify-center text-xl text-[var(--gd-text-secondary)] opacity-60">
                  📁
                </div>
                <span className="text-xs font-medium text-[var(--gd-text-secondary)]">
                  {loading ? t('loading') : t('gdriveFolderEmptyOrUnscanned')}
                </span>
                {!includeSubfolders && !loading && (
                  <button
                    type="button"
                    onClick={() => handleToggleIncludeSubfolders?.(true)}
                    className="mt-2 text-xs px-3 py-1.5 rounded-lg bg-[var(--gd-primary)] text-white hover:opacity-90 font-medium cursor-pointer transition-all shadow-2xs inline-flex items-center gap-1.5"
                  >
                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16m-7 6h7" />
                    </svg>
                    {t('gdriveCacheBtnViewSubfolderFiles')}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="gd-grid p-3">
              {items.map((item, idx) => (
                <GDriveCoverGridCard
                  key={JSON.stringify([item.id || idx, item.coverDriveFileId, item.coverRevision])}
                  item={item}
                  t={t}
                  includeSubfolders={includeSubfolders}
                  selectedFolderPath={selectedFolderPath}
                  actionBusyId={actionBusyId}
                  syncFolderBusy={syncFolderBusy}
                  handleSyncFile={handleSyncFile}
                  handleSyncFolder={handleSyncFolder}
                  handleOpenInVault={handleOpenInVault}
                  navigateToFolder={navigateToFolder}
                />
              ))}
            </div>
          )
        ) : (
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-[var(--gd-surface-elevated)] text-[11px] font-semibold text-[var(--gd-text-secondary)] shadow-2xs">
            <tr>
              <th
                onClick={() => handleSort('name')}
                className="px-3.5 py-1.5 cursor-pointer hover:text-[var(--gd-text)] select-none bg-[var(--gd-surface-elevated)] border-b border-[var(--gd-border)]"
              >
                <div className="flex items-center gap-1.5">
                  <span>{t('gdriveCacheColName')}</span>
                  {sortBy === 'name' && (
                    <span className="text-[var(--gd-primary)] font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort('size')}
                className="px-3 py-1.5 cursor-pointer hover:text-[var(--gd-text)] select-none text-right w-28 bg-[var(--gd-surface-elevated)] border-b border-[var(--gd-border)]"
              >
                <div className="flex items-center justify-end gap-1.5">
                  <span>{t('gdriveCacheColSize')}</span>
                  {sortBy === 'size' && (
                    <span className="text-[var(--gd-primary)] font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort('modified_time')}
                className="px-3 py-1.5 cursor-pointer hover:text-[var(--gd-text)] select-none hidden md:table-cell w-36 bg-[var(--gd-surface-elevated)] border-b border-[var(--gd-border)]"
              >
                <div className="flex items-center gap-1.5">
                  <span>{t('gdriveCacheColMtime')}</span>
                  {sortBy === 'modified_time' && (
                    <span className="text-[var(--gd-primary)] font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                  )}
                </div>
              </th>
              <th
                onClick={() => handleSort('status')}
                className="px-3 py-1.5 cursor-pointer hover:text-[var(--gd-text)] select-none w-32 text-center bg-[var(--gd-surface-elevated)] border-b border-[var(--gd-border)]"
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span>{t('gdriveCacheColStatus')}</span>
                  {sortBy === 'status' && (
                    <span className="text-[var(--gd-primary)] font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                  )}
                </div>
              </th>
              <th className="px-3 py-1.5 text-right select-none whitespace-nowrap w-[80px] bg-[var(--gd-surface-elevated)] border-b border-[var(--gd-border)]">
                {t('gdriveCacheColActions')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--gd-border)]/60">
            {items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-16 text-center">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <div className="h-10 w-10 rounded-full bg-[var(--gd-surface-elevated)] border border-[var(--gd-border)] flex items-center justify-center text-xl text-[var(--gd-text-secondary)] opacity-60">
                      📁
                    </div>
                    <span className="text-xs font-medium text-[var(--gd-text-secondary)]">
                      {loading ? t('loading') : t('gdriveFolderEmptyOrUnscanned')}
                    </span>
                    {!includeSubfolders && !loading && (
                      <button
                        type="button"
                        onClick={() => handleToggleIncludeSubfolders?.(true)}
                        className="mt-2 text-xs px-3 py-1.5 rounded-lg bg-[var(--gd-primary)] text-white hover:opacity-90 font-medium cursor-pointer transition-all shadow-2xs inline-flex items-center gap-1.5"
                      >
                        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16m-7 6h7" />
                        </svg>
                        {t('gdriveCacheBtnViewSubfolderFiles')}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              items.map((item, idx) => {
                const isFolderSynced = item.isFolder && (
                  Boolean(item.isSynced) ||
                  ((item.folderTotalFiles || 0) > 0 && (item.folderSyncedCount || 0) >= (item.folderTotalFiles || 0))
                );
                const isFileSynced = !item.isFolder && (
                  item.status === 'synced' || Boolean(item.isSynced)
                );
                const isAlreadySynced = item.isFolder ? isFolderSynced : isFileSynced;

                const canAddToQueue = !isAlreadySynced && (
                  item.isFolder
                    ? (item.folderTotalFiles === undefined || item.folderTotalFiles > 0)
                    : (item.status === 'pending' || item.status === 'error')
                );

                const canOpenInVault = Boolean(item.vaultPath);
                const isBusy = item.isFolder
                  ? syncFolderBusy === item.id
                  : actionBusyId === item.id;

                return (
                  <tr
                    key={item.id ? `${item.id}-${idx}` : idx}
                    className={`hover:bg-[var(--gd-surface-hover)]/70 transition-colors group ${
                      item.isFolder ? 'cursor-pointer' : ''
                    }`}
                    onClick={item.isFolder ? () => navigateToFolder(item.id, item.name) : undefined}
                  >
                    {/* Name */}
                    <td className="px-3.5 py-2.5 max-w-[340px]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {getFileIcon(item)}
                        <div className="min-w-0 flex-1">
                          <span
                            className={`truncate text-xs block ${
                              item.isFolder
                                ? 'font-semibold text-[var(--gd-text)] group-hover:text-[var(--gd-primary)]'
                                : 'font-normal text-[var(--gd-text)]'
                            }`}
                            title={item.name}
                          >
                            {item.name}
                          </span>
                          {includeSubfolders && !item.isFolder && item.drivePath && (() => {
                            const subfolder = getRelativeSubfolder(item.drivePath, selectedFolderPath, item.name);
                            if (!subfolder) return null;
                            return (
                              <span
                                className="text-[10px] text-[var(--gd-text-secondary)] truncate flex items-center gap-1 opacity-75 mt-0.5"
                                title={item.drivePath}
                              >
                                <span className="opacity-60">📁</span>
                                <span>{subfolder}</span>
                              </span>
                            );
                          })()}
                        </div>
                      </div>
                    </td>

                    {/* Size */}
                    <td className="px-3 py-2.5 text-right text-[var(--gd-text-secondary)] font-mono whitespace-nowrap text-[11px]">
                      {item.isFolder ? `${(item.folderTotalFiles || 0).toLocaleString()} ${t('gdriveUnitFiles')}` : formatSize(item.size)}
                    </td>

                    {/* Modified Time */}
                    <td className="px-3 py-2.5 text-[11px] text-[var(--gd-text-secondary)] hidden md:table-cell whitespace-nowrap">
                      {formatDate(item.modifiedTime)}
                    </td>

                    {/* Status */}
                    <td className="px-3 py-2.5 whitespace-nowrap text-center">
                      {renderStatusBadge(item.status, item.errorMessage, t, item)}
                    </td>

                    {/* Actions */}
                    <td className="px-3 py-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1.5">
                        {canAddToQueue && (
                          <button
                            type="button"
                            onClick={() => (item.isFolder ? handleSyncFolder(item.id, true) : handleSyncFile(item.id))}
                            disabled={isBusy}
                            title={item.isFolder ? t('gdriveBtnSyncFolderTooltip') : t('gdriveCacheBtnAddToQueueTooltip')}
                            className="h-6 w-6 rounded-md bg-[var(--gd-primary)] text-white hover:opacity-90 disabled:opacity-50 cursor-pointer transition-all inline-flex items-center justify-center shadow-2xs active:scale-95 shrink-0"
                          >
                            {isBusy ? (
                              <svg className="animate-spin h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                              </svg>
                            ) : (
                              <svg className="h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                              </svg>
                            )}
                          </button>
                        )}
                        {canOpenInVault && (
                          <button
                            type="button"
                            onClick={() => handleOpenInVault(item)}
                            title={
                              item.isFolder
                                ? t('gdriveCacheBtnOpenFolderInVault')
                                : t('gdriveCacheBtnOpenFileInVault')
                            }
                            className="h-6 w-6 rounded-md bg-[#24A1DE]/10 hover:bg-[#24A1DE]/20 dark:bg-[#24A1DE]/15 dark:hover:bg-[#24A1DE]/25 border border-[#24A1DE]/30 text-[#127fb5] dark:text-[#38bdf8] cursor-pointer transition-all inline-flex items-center justify-center shadow-2xs active:scale-95 shrink-0"
                          >
                            <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none">
                              <circle cx="12" cy="12" r="12" fill="#24A1DE" />
                              <path
                                d="M5.4 11.9l11.6-4.6c.5-.2 1 .1.8.7l-2 9.4c-.1.6-.5.7-1 .4l-2.8-2.1-1.3 1.3c-.2.2-.3.3-.6.3l.2-2.8 5.1-4.6c.2-.2 0-.3-.3-.1l-6.3 4-2.7-.9c-.6-.2-.6-.6.1-.8z"
                                fill="#ffffff"
                              />
                            </svg>
                          </button>
                        )}
                        <a
                          href={item.isFolder ? `https://drive.google.com/drive/folders/${item.id}` : `https://drive.google.com/open?id=${item.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t('gdriveCacheBtnOpenDrive')}
                          className="h-6 w-6 rounded-md bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] border border-[var(--gd-border)] text-[var(--gd-text)] cursor-pointer transition-all inline-flex items-center justify-center shadow-2xs active:scale-95 shrink-0"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const url = item.isFolder
                              ? `https://drive.google.com/drive/folders/${item.id}`
                              : `https://drive.google.com/open?id=${item.id}`;
                            if (window.televault?.shell?.openExternal) {
                              window.televault.shell.openExternal(url);
                            } else {
                              window.open(url, '_blank', 'noopener,noreferrer');
                            }
                          }}
                        >
                          <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 87.3 78" fill="none">
                            <path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5l5.4 9.35z" fill="#0066DA" />
                            <path d="M43.65 25l13.75-23.8C56 0.4 54.45 0 52.9 0H34.4c-1.55 0-3.1.4-4.5 1.2L16.15 25h27.5z" fill="#00AC47" />
                            <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H60l5.7 9.9 7.85 13.9z" fill="#EA4335" />
                            <path d="M43.65 25L30 48.8h27.3L71 25H43.65z" fill="#2684FC" />
                            <path d="M30 48.8L16.25 72.6c1.35.8 2.9 1.2 4.5 1.2h32.9c1.55 0 3.1-.4 4.45-1.2L71 48.8H30z" fill="#FFBA00" />
                            <path d="M73.55 26.2L60 49.7h27.3c0-1.55-.4-3.1-1.2-4.5l-7.65-13.25-4.9-5.75z" fill="#00832D" />
                          </svg>
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        )}
      </div>

      {/* Pagination Footer */}
      <div className="shrink-0 px-3.5 py-2 border-t border-[var(--gd-border)] flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--gd-text-secondary)] bg-[var(--gd-surface-elevated)]/60">
        <div className="flex items-center gap-3">
          <span>
            {t('gdrivePaginationRange', { start: startRow, end: endRow, total: total.toLocaleString() })}
          </span>
          <span className="opacity-40">|</span>
          <div className="flex items-center gap-1.5">
            <span>{t('gdrivePaginationDisplay')}</span>
            <SettingsSelect
              value={limit}
              onChange={(val) => {
                setLimit(Number(val));
                setPage(1);
              }}
              options={[
                { value: 25, label: '25' },
                { value: 50, label: '50' },
                { value: 100, label: '100' },
                { value: 200, label: '200' },
              ]}
              className="w-18"
              size="xs"
              menuPlacement="top"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span>
            {t('gdrivePaginationPage', { page, totalPages })}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2 py-1 rounded-md border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-2xs"
            >
              ←
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2 py-1 rounded-md border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-2xs"
            >
              →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function renderGridOverlayStatusBadge(item, t) {
  if (item?.isFolder) {
    const total = item.folderTotalFiles || 0;
    const synced = item.folderSyncedCount || 0;
    const isSynced = item.isSynced || (total > 0 && synced >= total);

    if (isSynced) {
      return (
        <span className="pointer-events-none inline-flex items-center gap-1 rounded-md bg-emerald-600/85 backdrop-blur-xs px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-2xs">
          <span className="h-1.5 w-1.5 rounded-full bg-white" />
          <span>{t('gdriveCacheStatusSynced')}</span>
        </span>
      );
    }
    if (synced > 0) {
      return (
        <span className="pointer-events-none inline-flex items-center gap-1 rounded-md bg-amber-600/85 backdrop-blur-xs px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-2xs tabular-nums">
          <span>{synced}/{total}</span>
        </span>
      );
    }
    return null;
  }

  if (item?.status === 'synced' || item?.isSynced) {
    return (
      <span className="pointer-events-none inline-flex items-center gap-1 rounded-md bg-emerald-600/85 backdrop-blur-xs px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-2xs">
        <span>{t('gdriveCacheStatusSynced')}</span>
      </span>
    );
  }
  if (item?.status === 'queued') {
    return (
      <span className="pointer-events-none inline-flex items-center gap-1 rounded-md bg-amber-600/85 backdrop-blur-xs px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-2xs">
        <span>{t('gdriveCacheStatusQueued')}</span>
      </span>
    );
  }
  if (item?.status === 'error') {
    return (
      <span
        title={item.errorMessage || t('gdriveSyncErrorGeneric')}
        className="inline-flex items-center gap-1 rounded-md bg-red-600/85 backdrop-blur-xs px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-2xs cursor-help"
      >
        <span>{t('gdriveCacheStatusError')}</span>
      </span>
    );
  }
  return null;
}

const GDriveCoverGridCard = memo(function GDriveCoverGridCard({
  item,
  t,
  includeSubfolders,
  selectedFolderPath,
  actionBusyId,
  syncFolderBusy,
  handleSyncFile,
  handleSyncFolder,
  handleOpenInVault,
  navigateToFolder,
}) {
  const isFolder = Boolean(item.isFolder);
  const coverTargetId = isFolder
    ? item.coverDriveFileId || null
    : isPreviewableImageName(item.name)
      ? item.id
      : null;

  const { coverUrl, loading: coverLoading, onImgError, targetRef } = useCoverThumbnail({
    source: 'gdrive',
    id: coverTargetId,
    revision: item.coverRevision,
    initialLocalPath: item.coverLocalPath || null,
    enabled: Boolean(coverTargetId || item.coverLocalPath),
  });

  const isFolderSynced =
    isFolder &&
    (Boolean(item.isSynced) ||
      ((item.folderTotalFiles || 0) > 0 && (item.folderSyncedCount || 0) >= (item.folderTotalFiles || 0)));
  const isFileSynced = !isFolder && (item.status === 'synced' || Boolean(item.isSynced));
  const isAlreadySynced = isFolder ? isFolderSynced : isFileSynced;
  const canAddToQueue =
    !isAlreadySynced &&
    (isFolder
      ? item.folderTotalFiles === undefined || item.folderTotalFiles > 0
      : item.status === 'pending' || item.status === 'error');
  const canOpenInVault = Boolean(item.vaultPath);
  const isBusy = isFolder ? syncFolderBusy === item.id : actionBusyId === item.id;

  const formatBadge = isFolder ? formatCoverFormatsBadge(item.formats) : '';
  const statusOverlay = renderGridOverlayStatusBadge(item, t);

  const subfolder =
    includeSubfolders && !isFolder && item.drivePath
      ? getRelativeSubfolder(item.drivePath, selectedFolderPath, item.name)
      : '';

  const encodedDriveId = encodeURIComponent(String(item.id || ''));
  const driveUrl = isFolder
    ? `https://drive.google.com/drive/folders/${encodedDriveId}`
    : `https://drive.google.com/open?id=${encodedDriveId}`;

  return (
    <div
      ref={targetRef}
      role={isFolder ? 'button' : undefined}
      tabIndex={isFolder ? 0 : undefined}
      onClick={isFolder ? () => navigateToFolder(item.id, item.name) : undefined}
      onKeyDown={
        isFolder
          ? (e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigateToFolder(item.id, item.name);
              }
            }
          : undefined
      }
      className={`gd-cover-card group/card ${isFolder ? 'cursor-pointer' : 'cursor-default'}`}
    >
      {/* 2:3 Portrait Cover Frame */}
      <div className="gd-cover-card-media">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt=""
            loading="lazy"
            onError={onImgError}
            className="h-full w-full object-cover transition-transform duration-300 group-hover/card:scale-[1.03] pointer-events-none"
          />
        ) : (
          <div
            className={`flex h-full w-full flex-col items-center justify-center gap-2.5 p-4 text-center pointer-events-none ${coverLoading ? 'animate-pulse' : ''}`}
            style={{
              background:
                'linear-gradient(145deg, var(--gd-grid-card) 0%, color-mix(in srgb, var(--gd-primary-light) 55%, var(--gd-grid-card)) 100%)',
            }}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gd-surface)]/80 text-[var(--gd-primary)] shadow-2xs border border-[var(--gd-border)]/50">
              {isFolder ? <IconFolderGrid className="h-5 w-5" /> : getFileIcon(item)}
            </div>
            <span className="line-clamp-3 text-xs font-medium leading-snug text-[var(--gd-text-secondary)] px-1">
              {item.name}
            </span>
          </div>
        )}

        {formatBadge ? (
          <div className="absolute left-2 top-2 z-10 max-w-[65%]">
            <span className="pointer-events-none rounded-md bg-black/68 backdrop-blur-xs px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/95 shadow-2xs truncate block">
              {formatBadge}
            </span>
          </div>
        ) : null}

        {statusOverlay ? (
          <div className="absolute right-2 top-2 z-10">{statusOverlay}</div>
        ) : null}
      </div>

      {/* Metadata & Footer Actions */}
      <div className="flex flex-auto flex-col justify-between gap-1 p-2">
        <div className="min-w-0 space-y-0.5">
          <div
            onMouseEnter={(e) => applyConditionalTruncationTitle(e, item.name)}
            className={`line-clamp-2 text-xs font-semibold leading-snug text-[var(--gd-text)] ${
              isFolder ? 'group-hover/card:text-[var(--gd-primary)]' : ''
            }`}
          >
            {item.name}
          </div>
          {subfolder ? (
            <div
              onMouseEnter={(e) => applyConditionalTruncationTitle(e, item.drivePath)}
              className="truncate text-[10.5px] text-[var(--gd-text-secondary)]/85"
            >
              {subfolder}
            </div>
          ) : null}
          {!isFolder && (
            <div className="truncate text-[10.5px] text-[var(--gd-text-secondary)] tabular-nums">
              {formatSize(item.size)}
            </div>
          )}
          {!isFolder && item.modifiedTime ? (
            <div className="truncate text-[10px] text-[var(--gd-text-secondary)]/80 tabular-nums">
              {formatDate(item.modifiedTime)}
            </div>
          ) : null}
        </div>

        <div
          className="grid w-full auto-cols-fr grid-flow-col gap-1 border-t border-[var(--gd-border)]/60 pt-1"
          onClick={(e) => e.stopPropagation()}
        >
          {canAddToQueue && (
            <TooltipButton
              type="button"
              disabled={isBusy}
              tooltip={isFolder ? t('gdriveBtnSyncFolderTooltip') : t('gdriveCacheBtnAddToQueueTooltip')}
              aria-label={isFolder ? t('gdriveBtnSyncFolderTooltip') : t('gdriveCacheBtnAddToQueueTooltip')}
              onClick={(e) => {
                e.stopPropagation();
                if (isFolder) handleSyncFolder(item.id, true);
                else handleSyncFile(item.id);
              }}
              className="flex h-6 w-full items-center justify-center rounded-md text-[var(--gd-primary)] bg-[var(--gd-primary-light)]/70 hover:bg-[var(--gd-primary-light)] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {isBusy ? (
                <svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
              ) : (
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.3}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                </svg>
              )}
            </TooltipButton>
          )}
          {canOpenInVault && (
            <TooltipButton
              type="button"
              tooltip={isFolder ? t('gdriveCacheBtnOpenFolderInVault') : t('gdriveCacheBtnOpenFileInVault')}
              aria-label={isFolder ? t('gdriveCacheBtnOpenFolderInVault') : t('gdriveCacheBtnOpenFileInVault')}
              onClick={(e) => {
                e.stopPropagation();
                handleOpenInVault(item);
              }}
              className="flex h-6 w-full items-center justify-center rounded-md text-[#127fb5] dark:text-[#38bdf8] hover:bg-[#24A1DE]/15 transition-colors cursor-pointer"
            >
              <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="11" fill="#24A1DE" />
                <path
                  d="M5.4 11.9l11.6-4.6c.5-.2 1 .1.8.7l-2 9.4c-.1.6-.5.7-1 .4l-2.8-2.1-1.3 1.3c-.2.2-.3.3-.6.3l.2-2.8 5.1-4.6c.2-.2 0-.3-.3-.1l-6.3 4-2.7-.9c-.6-.2-.6-.6.1-.8z"
                  fill="#ffffff"
                />
              </svg>
            </TooltipButton>
          )}
          <TooltipButton
            type="button"
            tooltip={t('gdriveCacheBtnOpenDrive')}
            aria-label={t('gdriveCacheBtnOpenDrive')}
            onClick={(e) => {
              e.stopPropagation();
              if (window.televault?.shell?.openExternal) {
                window.televault.shell.openExternal(driveUrl);
              } else {
                window.open(driveUrl, '_blank', 'noopener,noreferrer');
              }
            }}
            className="flex h-6 w-full items-center justify-center rounded-md text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)] transition-colors cursor-pointer"
          >
            <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 87.3 78" fill="none">
              <path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5l5.4 9.35z" fill="#0066DA" />
              <path d="M43.65 25l13.75-23.8C56 0.4 54.45 0 52.9 0H34.4c-1.55 0-3.1.4-4.5 1.2L16.15 25h27.5z" fill="#00AC47" />
              <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H60l5.7 9.9 7.85 13.9z" fill="#EA4335" />
              <path d="M43.65 25L30 48.8h27.3L71 25H43.65z" fill="#2684FC" />
              <path d="M30 48.8L16.25 72.6c1.35.8 2.9 1.2 4.5 1.2h32.9c1.55 0 3.1-.4 4.45-1.2L71 48.8H30z" fill="#FFBA00" />
              <path d="M73.55 26.2L60 49.7h27.3c0-1.55-.4-3.1-1.2-4.5l-7.65-13.25-4.9-5.75z" fill="#00832D" />
            </svg>
          </TooltipButton>
        </div>
      </div>
    </div>
  );
});
