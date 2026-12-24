import React, { useMemo, useCallback, useRef } from 'react';
import { GDriveQueueRow } from '../components/GDriveQueueRow';
import { getSelectionSummary, toggleSelectAll } from '../../../utils/gdriveSelection';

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
}) {
  const activeTasksMap = useMemo(() => {
    const byId = new Map();
    const byName = new Map();
    if (Array.isArray(gdriveActiveTasks)) {
      for (const task of gdriveActiveTasks) {
        if (task.driveFileId) byId.set(task.driveFileId, task);
        if (task.fileName) byName.set(task.fileName, task);
      }
    }
    return { byId, byName };
  }, [gdriveActiveTasks]);

  const visibleItems = useMemo(
    () => gdriveQueue.slice(0, visibleQueueCount),
    [gdriveQueue, visibleQueueCount],
  );
  const orderedKeysRef = useRef([]);
  orderedKeysRef.current = useMemo(
    () => visibleItems.map((i) => i.driveFileId),
    [visibleItems],
  );

  const selectionSummary = useMemo(
    () => getSelectionSummary(selectedQueueIds, gdriveQueue, (item) => item.driveFileId),
    [selectedQueueIds, gdriveQueue],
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
      ) : (
        <div className={`flex-1 overflow-y-auto overflow-x-hidden ${selectionSummary.selectedCount > 0 ? 'gd-list-has-selection' : ''}`}>
          <table className="w-full table-fixed border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-[var(--gd-surface)]">
              <tr className="border-b border-[var(--gd-border)] text-left text-xs font-medium text-[var(--gd-text-secondary)]">
                <th className="w-10 px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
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
                      const next = toggleSelectAll(selectedQueueIds, gdriveQueue, (item) => item.driveFileId);
                      setSelectedQueueIds(next);
                      if (next.size === 0 && lastSelectedRef) lastSelectedRef.current = null;
                    }}
                    title={selectionSummary.allSelected ? t('gdriveBtnClearSelection') : t('gdriveBtnSelectAll')}
                    aria-label={t('gdriveBtnSelectAll')}
                  />
                </th>
                <th className="px-3 py-1.5 min-w-0">{t('gdriveColFileName')}</th>
                <th className="w-24 px-3 py-1.5 text-right whitespace-nowrap">{t('gdriveColSize')}</th>
                <th className="w-64 px-3 py-1.5 whitespace-nowrap">{t('gdriveColStatus')}</th>
                <th className="w-20 px-2 py-1.5" aria-hidden />
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((item, idx) => {
                const task = (item.driveFileId && activeTasksMap.byId.get(item.driveFileId))
                  || (item.fileName && activeTasksMap.byName.get(item.fileName));

                let isCurrentSync = false;
                let syncPhase = null;
                let downloadProgress = 0;
                let uploadProgress = 0;
                let speedBps = 0;
                let uploaderLabel = null;
                let uploaderType = null;

                if (task) {
                  isCurrentSync = true;
                  syncPhase = task.phase || 'download';
                  speedBps = task.speedBps || 0;
                  uploaderLabel = task.uploaderLabel || null;
                  uploaderType = task.uploaderType || null;
                  if (task.downloadProgress !== undefined) {
                    downloadProgress = task.downloadProgress;
                  } else {
                    downloadProgress = task.phase === 'download' ? (task.progress || 0) : 1;
                  }
                  if (task.uploadProgress !== undefined) {
                    uploadProgress = task.uploadProgress;
                  } else {
                    uploadProgress = task.phase === 'upload' ? (task.progress || 0) : 0;
                  }
                } else if (!gdriveActiveTasks || gdriveActiveTasks.length === 0) {
                  if (item.fileName === gdriveCurrentSyncFile) {
                    isCurrentSync = true;
                    syncPhase = gdriveSyncPhase;
                    downloadProgress = gdriveDownloadProgress;
                    uploadProgress = gdriveUploadProgress;
                    speedBps = gdriveCurrentSyncSpeedBps;
                  }
                }

                return (
                  <GDriveQueueRow
                    key={item.driveFileId ? `${item.driveFileId}-${idx}` : idx}
                    item={item}
                    isSelected={selectedQueueIds.has(item.driveFileId)}
                    onToggle={applyQueueSelection}
                    onSelectRow={handleSelectRow}
                    isCurrentSync={isCurrentSync}
                    syncPhase={syncPhase}
                    downloadProgress={downloadProgress}
                    uploadProgress={uploadProgress}
                    speedBps={speedBps}
                    uploaderLabel={uploaderLabel}
                    uploaderType={uploaderType}
                  />
                );
              })}
            </tbody>
          </table>
          {visibleQueueCount < gdriveQueue.length && (
            <div className="p-3 flex justify-center">
              <button
                type="button"
                className="px-4 py-2 text-xs font-medium text-[var(--gd-primary)] border border-[var(--gd-primary)] rounded hover:bg-[var(--gd-primary-light)]/10 transition-colors cursor-pointer"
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
