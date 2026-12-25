import React, { useMemo, useCallback, useRef } from 'react';
import { GDriveQueueRow } from '../components/GDriveQueueRow';
import { getSelectionSummary, toggleSelectAll } from '../../../utils/gdriveSelection';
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
  visibleQueueCount,
  setVisibleQueueCount,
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

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleQueueCount),
    [filteredEntries, visibleQueueCount],
  );
  const orderedKeysRef = useRef([]);
  orderedKeysRef.current = useMemo(
    () => visibleEntries.map((e) => e.item.driveFileId),
    [visibleEntries],
  );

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
        <div className={`flex-1 overflow-y-auto overflow-x-auto ${selectionSummary.selectedCount > 0 ? 'gd-list-has-selection' : ''}`}>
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
          {visibleQueueCount < filteredEntries.length && (
            <div className="p-3 flex justify-center">
              <button
                type="button"
                className="px-4 py-2 text-xs font-medium text-[var(--gd-primary)] border border-[var(--gd-primary)]/40 rounded-lg hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer"
                onClick={() => setVisibleQueueCount((prev) => prev + 50)}
              >
                {t('gdriveShowMore')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
