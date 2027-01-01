import React, { useMemo, useCallback, useRef, useState, useEffect } from 'react';
import { GDriveQueueRow } from '../components/GDriveQueueRow';
import { GDrivePaginationFooter } from '../components/GDrivePaginationFooter';
import { getSelectionSummary, toggleSelectAll } from '../../../utils/gdriveSelection';
import { paginateItems } from '../../../utils/pagination';
import { reorderQueueIds } from '../../../utils/queueOrdering';
import {
  buildActiveTasksMap,
  classifyQueueItemStage,
  filterActivityItems,
} from '../../../utils/gdriveActivityView';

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
  const [sortState, setSortState] = useState({ field: null, direction: 'asc' });
  const [draggedId, setDraggedId] = useState(null);
  const [dropTarget, setDropTarget] = useState(null); // { id, position: 'before' | 'after' }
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

  const handleSort = useCallback((field) => {
    setSortState((prev) => {
      const nextDirection = prev.field === field && prev.direction === 'asc' ? 'desc' : 'asc';
      void window.televault?.gdrive?.sortQueue?.(field, nextDirection);
      return { field, direction: nextDirection };
    });
  }, []);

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

    const allIds = gdriveQueue.map((item) => item.driveFileId);
    const nextIds = reorderQueueIds(allIds, sourceId, targetId, position);
    setSortState({ field: null, direction: 'asc' });
    void window.televault?.gdrive?.reorderQueue?.(nextIds);
  }, [draggedId, dropTarget, gdriveQueue]);

  const handleDragEnd = useCallback(() => {
    setDraggedId(null);
    setDropTarget(null);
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

  const getSortTitle = (field) => {
    const base = field === 'size' ? t('queueSortBySize') : t('queueSortByName');
    if (sortState.field !== field) return base;
    return `${base} (${sortState.direction === 'asc' ? t('queueSortAsc') : t('queueSortDesc')})`;
  };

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
                <th className="w-14 px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-center pl-5">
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
                <th className="w-[290px] px-4 py-2 whitespace-nowrap">{t('gdriveActivityColPipeline')}</th>
                <th className="w-24 px-3 py-2 text-right whitespace-nowrap">{t('gdriveActivityColActions')}</th>
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map(({ item, state }, idx) => {
                const canDrag = !state.isCurrentSync && item.status !== 'running';
                return (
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
                    canDrag={canDrag}
                    isDragging={draggedId === item.driveFileId}
                    dropPosition={dropTarget?.id === item.driveFileId ? dropTarget.position : null}
                    onDragStart={handleDragStart}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onDragEnd={handleDragEnd}
                  />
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
