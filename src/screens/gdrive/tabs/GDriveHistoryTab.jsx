import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { IconFolder } from '../../../components/DriveIcons';
import { GDrivePaginationFooter } from '../components/GDrivePaginationFooter';
import { formatSize } from '../../../utils/format';
import { getSelectionSummary, toggleSelectAll } from '../../../utils/gdriveSelection';
import { paginateItems } from '../../../utils/pagination';
import {
  EXT_BADGE_CLASSES,
  filterActivityItems,
  getFileExtensionBadge,
} from '../../../utils/gdriveActivityView';

export function GDriveHistoryTab({
  t,
  gdriveRecentSynced = [],
  selectedHistoryIds,
  setSelectedHistoryIds,
  lastSelectedHistoryRef,
  applyHistorySelection,
  handleSelectionClick,
  searchQuery = '',
  density = 'comfortable',
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const scrollRef = useRef(null);

  useEffect(() => {
    setPage(1);
  }, [searchQuery]);

  const isCompact = density === 'compact';
  const padY = isCompact ? 'py-2' : 'py-3';

  const filteredHistory = useMemo(
    () =>
      filterActivityItems(gdriveRecentSynced, {
        query: searchQuery,
        getFileName: (item) => item.drivePath?.split('/').at(-1) || item.drivePath || '',
        getPath: (item) => `${item.drivePath || ''} ${item.vaultPath || ''}`,
      }),
    [gdriveRecentSynced, searchQuery],
  );

  const pagination = useMemo(
    () => paginateItems(filteredHistory, page, pageSize),
    [filteredHistory, page, pageSize],
  );
  const visibleHistory = pagination.pageItems;

  const handlePageChange = useCallback((nextPage) => {
    setPage(nextPage);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const handlePageSizeChange = useCallback((nextSize) => {
    setPageSize(nextSize);
    setPage(1);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const selectionSummary = useMemo(
    () => getSelectionSummary(selectedHistoryIds, filteredHistory, (item) => item.driveFileId),
    [selectedHistoryIds, filteredHistory],
  );

  return (
    <div className="h-full flex flex-col">
      {gdriveRecentSynced.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-sm opacity-60">
          {t('gdriveRecentSyncedEmpty')}
        </div>
      ) : filteredHistory.length === 0 ? (
        <div className="flex-1 flex items-center justify-center px-4 text-xs text-[var(--gd-text-secondary)]">
          {t('gdriveActivityNoMatches')}
        </div>
      ) : (
        <>
        <div ref={scrollRef} className={`flex-1 min-h-0 overflow-y-auto overflow-x-auto ${selectionSummary.selectedCount > 0 ? 'gd-list-has-selection' : ''}`}>
          <table className="w-full min-w-[720px] table-fixed border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-[var(--gd-surface)]">
              <tr className="border-b border-[var(--gd-border)] text-left text-xs font-semibold text-[var(--gd-text-secondary)]">
                <th className="w-10 px-3 py-2" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    className="cursor-pointer accent-[var(--gd-primary)] align-middle"
                    checked={selectionSummary.allSelected}
                    ref={(el) => {
                      if (el) {
                        el.indeterminate = selectionSummary.someSelected;
                      }
                    }}
                    onChange={() => {
                      const next = toggleSelectAll(selectedHistoryIds, filteredHistory, (item) => item.driveFileId);
                      setSelectedHistoryIds(next);
                      if (next.size === 0 && lastSelectedHistoryRef) lastSelectedHistoryRef.current = null;
                    }}
                    title={selectionSummary.allSelected ? t('gdriveBtnDeselect') : t('gdriveBtnSelectAll')}
                    aria-label={t('gdriveBtnSelectAll')}
                  />
                </th>
                <th className="px-3 py-2 min-w-0">{t('gdriveColFileName')}</th>
                <th className="w-28 px-3 py-2 text-right whitespace-nowrap">{t('gdriveColSize')}</th>
                <th className="w-36 px-3 py-2 whitespace-nowrap">{t('gdriveSyncErrorColTime')}</th>
                <th className="w-28 px-3 py-2 text-center whitespace-nowrap">{t('gdriveColStatus')}</th>
                <th className="w-20 px-3 py-2 text-right whitespace-nowrap">{t('gdriveActivityColActions')}</th>
              </tr>
            </thead>
            <tbody>
              {visibleHistory.map((item, idx) => {
                const fileName = item.drivePath.split('/').at(-1) || item.drivePath;
                const extBadge = getFileExtensionBadge(fileName);
                const selected = selectedHistoryIds.has(item.driveFileId);
                return (
                  <tr
                    key={item.driveFileId ? `${item.driveFileId}-${idx}` : idx}
                    className={`gd-row border-b border-[var(--gd-border)] cursor-pointer hover:bg-[var(--gd-hover)] transition-colors ${selected ? 'selected' : ''}`}
                    onMouseDown={(e) => {
                      if (e.shiftKey || e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                      }
                    }}
                    onClick={(e) => {
                      const orderedKeys = visibleHistory.map((i) => i.driveFileId);
                      handleSelectionClick(e, item.driveFileId, orderedKeys, applyHistorySelection);
                    }}
                  >
                    <td className={`w-10 px-3 ${padY} align-middle`} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="gd-row-checkbox cursor-pointer accent-[var(--gd-primary)] align-middle"
                        checked={selected}
                        onChange={() => applyHistorySelection(item.driveFileId, { additive: true, range: false })}
                      />
                    </td>
                    <td className={`px-3 ${padY} align-middle min-w-0`}>
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`mt-0.5 inline-flex h-6 w-10 shrink-0 items-center justify-center rounded-md border text-[10px] font-bold tracking-tight ${
                            EXT_BADGE_CLASSES[extBadge.tone] || EXT_BADGE_CLASSES.neutral
                          }`}
                        >
                          {extBadge.label}
                        </span>
                        <div className="min-w-0 flex-1 flex flex-col justify-center">
                          <span className="text-xs font-semibold truncate text-[var(--gd-text)]" title={fileName}>
                            {fileName}
                          </span>
                          <div
                            className="text-[11px] opacity-80 truncate mt-0.5 text-[var(--gd-text-secondary)]"
                            title={`Drive: ${item.drivePath} → Vault: ${item.vaultPath}`}
                          >
                            Drive: {item.drivePath} → Vault: {item.vaultPath}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className={`w-28 px-3 ${padY} align-middle text-[var(--gd-text-secondary)] text-right text-xs font-medium tabular-nums whitespace-nowrap`}>
                      {item.size > 0 ? formatSize(item.size) : '—'}
                    </td>
                    <td className={`w-36 px-3 ${padY} align-middle text-[var(--gd-text-secondary)] text-[11px] tabular-nums whitespace-nowrap`}>
                      {new Date(item.syncedAt).toLocaleString()}
                    </td>
                    <td className={`w-28 px-3 ${padY} align-middle text-center`}>
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <span aria-hidden="true">✓</span>
                        <span>{t('gdriveActivityStatusDone')}</span>
                      </span>
                    </td>
                    <td className={`w-20 px-3 ${padY} align-middle text-right`} onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] hover:text-[var(--gd-primary)] hover:bg-[var(--gd-primary)]/10 transition-colors cursor-pointer"
                        onClick={() => {
                          const vaultDir = item.vaultPath.substring(0, item.vaultPath.lastIndexOf('/'));
                          window.dispatchEvent(new CustomEvent('gd-navigate', { detail: vaultDir + '/' }));
                        }}
                        title={t('gdriveOpenFolder')}
                        aria-label={t('gdriveOpenFolder')}
                      >
                        <IconFolder className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <GDrivePaginationFooter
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
    </div>
  );
}
