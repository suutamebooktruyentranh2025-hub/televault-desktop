import React, { useMemo, useCallback, useRef, useState, useEffect } from 'react';
import { GDriveQueueRow } from '../components/GDriveQueueRow';
import { GDrivePaginationFooter } from '../components/GDrivePaginationFooter';
import { getSelectionSummary, toggleSelectAll } from '../../../utils/gdriveSelection';
import { paginateItems } from '../../../utils/pagination';
import {
  buildActiveTasksMap,
  classifyQueueItemStage,
  filterActivityItems,
} from '../../../utils/gdriveActivityView';

export function GDriveQueueTab({
  t,
  gdriveQueue = [],
  selectedQueueIds,
  setSelectedQueueIds,
  lastSelectedRef,
  applyQueueSelection,
  handleSelectionClick,
  gdriveActiveTasks = [],
  gdriveCurrentSyncFile,
  gdriveCurrentSyncSpeedBps,
  gdriveSyncPhase,
  gdriveDownloadProgress,
  gdriveUploadProgress,
  handleScanNow,
  isScanning,
  searchQuery = '',
  stageFilter = 'all',
  density = 'comfortable',
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const scrollRef = useRef(null);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, stageFilter]);
  const activeTasksMap = useMemo(
    () => buildActiveTasksMap(gdriveActiveTasks),
    [gdriveActiveTasks],
  );
  const allowFallback = !gdriveActiveTasks || gdriveActiveTasks.length === 0;
  const fallbackSync = useMemo(
    () => ({
      fileName: gdriveCurrentSyncFile,
      phase: gdriveSyncPhase,
      downloadProgress: gdriveDownloadProgress,
      uploadProgress: gdriveUploadProgress,
      speedBps: gdriveCurrentSyncSpeedBps,
    }),
    [gdriveCurrentSyncFile, gdriveSyncPhase, gdriveDownloadProgress, gdriveUploadProgress, gdriveCurrentSyncSpeedBps],
  );

  const enrichedQueue = useMemo(() => {
    return gdriveQueue.map((item) => ({
      item,
      state: classifyQueueItemStage(item, activeTasksMap, fallbackSync, allowFallback),
    }));
  }, [gdriveQueue, activeTasksMap, fallbackSync, allowFallback]);

  const filteredEntries = useMemo(
    () =>
      filterActivityItems(enrichedQueue, {
        query: searchQuery,
        stageFilter,
        getFileName: (e) => e.item.fileName,
        getPath: (e) => e.item.drivePath,
        getStage: (e) => e.state.stage,
      }),
    [enrichedQueue, searchQuery, stageFilter],
  );

  const pagination = useMemo(
    () => paginateItems(filteredEntries, page, pageSize),
    [filteredEntries, page, pageSize],
  );
  const visibleEntries = pagination.pageItems;
  const orderedKeysRef = useRef([]);
  orderedKeysRef.current = useMemo(
    () => visibleEntries.map((e) => e.item.driveFileId),
    [visibleEntries],
  );

  const handlePageChange = useCallback((nextPage) => {
    setPage(nextPage);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const handlePageSizeChange = useCallback((nextSize) => {
    setPageSize(nextSize);
    setPage(1);
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  const filteredItems = useMemo(
    () => filteredEntries.map((e) => e.item),
    [filteredEntries],
  );

  const selectionSummary = useMemo(
    () => getSelectionSummary(selectedQueueIds, filteredItems, (item) => item.driveFileId),
    [selectedQueueIds, filteredItems],
  );

  const handleSelectRow = useCallback(
    (e, driveFileId) => {
      handleSelectionClick(e, driveFileId, orderedKeysRef.current, applyQueueSelection);
    },
    [handleSelectionClick, applyQueueSelection],
  );

  return (
    <div className="h-full flex flex-col">
      {gdriveQueue.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm opacity-60">
          <span>{t('gdriveSyncQueueEmpty')}</span>
          {handleScanNow && (
            <button
              type="button"
              className="px-3 py-1.5 text-xs font-medium bg-[var(--gd-primary)] text-white rounded-lg hover:opacity-90 transition-opacity flex items-center gap-1.5 cursor-pointer"
              onClick={handleScanNow}
              disabled={isScanning}
            >
              {isScanning ? (
                <>
                  <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  <span>{t('gdriveSyncQueueScanning')}</span>
                </>
              ) : (
                <span>{t('gdriveSyncQueueScanNow')}</span>
              )}
            </button>
          )}
        </div>
      ) : filteredEntries.length === 0 ? (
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
                      const next = toggleSelectAll(selectedQueueIds, filteredItems, (item) => item.driveFileId);
                      setSelectedQueueIds(next);
                      if (next.size === 0 && lastSelectedRef) lastSelectedRef.current = null;
                    }}
                    title={selectionSummary.allSelected ? t('gdriveBtnClearSelection') : t('gdriveBtnSelectAll')}
                    aria-label={t('gdriveBtnSelectAll')}
                  />
                </th>
                <th className="px-3 py-2 min-w-0">{t('gdriveColFileName')}</th>
                <th className="w-28 px-3 py-2 text-right whitespace-nowrap">{t('gdriveColSize')}</th>
                <th className="w-[290px] px-4 py-2 whitespace-nowrap">{t('gdriveActivityColPipeline')}</th>
                <th className="w-24 px-3 py-2 text-right whitespace-nowrap">{t('gdriveActivityColActions')}</th>
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map(({ item, state }, idx) => (
                <GDriveQueueRow
                  key={item.driveFileId ? `${item.driveFileId}-${idx}` : idx}
                  item={item}
                  isSelected={selectedQueueIds.has(item.driveFileId)}
                  onToggle={applyQueueSelection}
                  onSelectRow={handleSelectRow}
                  isCurrentSync={state.isCurrentSync}
                  syncPhase={state.syncPhase}
                  downloadProgress={state.downloadProgress}
                  uploadProgress={state.uploadProgress}
                  speedBps={state.speedBps}
                  uploaderLabel={state.uploaderLabel}
                  uploaderType={state.uploaderType}
                  density={density}
                />
              ))}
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
