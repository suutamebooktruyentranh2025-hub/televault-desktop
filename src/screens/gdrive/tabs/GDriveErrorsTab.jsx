import React, { useMemo } from 'react';
import { getSelectionSummary, toggleSelectAll } from '../../../utils/gdriveSelection';
import {
  EXT_BADGE_CLASSES,
  filterActivityItems,
  getFileExtensionBadge,
} from '../../../utils/gdriveActivityView';

export function GDriveErrorsTab({
  t,
  gdriveErrors = [],
  selectedErrorIds,
  setSelectedErrorIds,
  visibleErrorsCount,
  setVisibleErrorsCount,
  lastSelectedErrorRef,
  applyErrorSelection,
  handleSelectionClick,
  handleRetryFile,
  searchQuery = '',
  density = 'comfortable',
}) {
  const isCompact = density === 'compact';
  const padY = isCompact ? 'py-2' : 'py-3';

  const filteredErrors = useMemo(
    () =>
      filterActivityItems(gdriveErrors, {
        query: searchQuery,
        getFileName: (err) => err.fileName,
        getPath: (err) => `${err.drivePath || ''} ${err.errorMessage || ''}`,
      }),
    [gdriveErrors, searchQuery],
  );

  const selectionSummary = useMemo(
    () => getSelectionSummary(selectedErrorIds, filteredErrors, (item) => item.driveFileId),
    [selectedErrorIds, filteredErrors],
  );

  return (
    <div className="h-full flex flex-col">
      {gdriveErrors.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-sm opacity-60">
          {t('gdriveSyncErrorsEmpty')}
        </div>
      ) : filteredErrors.length === 0 ? (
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
                      const next = toggleSelectAll(selectedErrorIds, filteredErrors, (item) => item.driveFileId);
                      setSelectedErrorIds(next);
                      if (next.size === 0 && lastSelectedErrorRef) lastSelectedErrorRef.current = null;
                    }}
                    title={selectionSummary.allSelected ? t('gdriveBtnDeselect') : t('gdriveBtnSelectAll')}
                    aria-label={t('gdriveBtnSelectAll')}
                  />
                </th>
                <th className="w-2/5 px-3 py-2 min-w-0">{t('gdriveSyncErrorColFile')}</th>
                <th className="px-3 py-2 min-w-0">{t('gdriveSyncErrorColError')}</th>
                <th className="w-36 px-3 py-2 whitespace-nowrap">{t('gdriveSyncErrorColTime')}</th>
                <th className="w-24 px-3 py-2 text-right whitespace-nowrap">{t('gdriveActivityColActions')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredErrors.slice(0, visibleErrorsCount).map((err, idx) => {
                const extBadge = getFileExtensionBadge(err.fileName);
                const selected = selectedErrorIds.has(err.driveFileId);
                return (
                  <tr
                    key={err.driveFileId ? `${err.driveFileId}-${idx}` : idx}
                    className={`gd-row border-b border-[var(--gd-border)] cursor-pointer hover:bg-[var(--gd-hover)] transition-colors ${selected ? 'selected' : ''}`}
                    onMouseDown={(e) => {
                      if (e.shiftKey || e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                      }
                    }}
                    onClick={(e) => {
                      const orderedKeys = filteredErrors.slice(0, visibleErrorsCount).map((i) => i.driveFileId);
                      handleSelectionClick(e, err.driveFileId, orderedKeys, applyErrorSelection);
                    }}
                  >
                    <td className={`w-10 px-3 ${padY} align-middle`} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="gd-row-checkbox cursor-pointer accent-[var(--gd-primary)] align-middle"
                        checked={selected}
                        onChange={() => applyErrorSelection(err.driveFileId, { additive: true, range: false })}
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
                          <span className="text-xs font-semibold truncate text-[var(--gd-text)]" title={err.fileName}>
                            {err.fileName}
                          </span>
                          <div className="text-[11px] opacity-80 truncate mt-0.5 text-[var(--gd-text-secondary)]" title={err.drivePath}>
                            {err.drivePath}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className={`px-3 ${padY} align-middle min-w-0`}>
                      <div className="space-y-1 min-w-0">
                        <span className="inline-flex items-center rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-semibold text-red-600 dark:text-red-400">
                          {t('gdriveActivityStatusFailed')}
                        </span>
                        <span className="text-[11px] text-red-600 dark:text-red-400 break-words line-clamp-2 block" title={err.errorMessage}>
                          {err.errorMessage}
                        </span>
                      </div>
                    </td>
                    <td className={`w-36 px-3 ${padY} align-middle text-[var(--gd-text-secondary)] text-[11px] tabular-nums whitespace-nowrap`}>
                      {new Date(err.failedAt).toLocaleString()}
                    </td>
                    <td className={`px-3 ${padY} align-middle text-right`} onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="inline-flex h-8 items-center rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] px-2.5 text-xs font-semibold text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] hover:border-[var(--gd-primary)]/30 transition-colors cursor-pointer"
                        onClick={() => handleRetryFile(err.driveFileId)}
                        title={t('gdriveSyncErrorActionRetry')}
                      >
                        {t('gdriveSyncErrorActionRetry')}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visibleErrorsCount < filteredErrors.length && (
            <div className="p-3 flex justify-center">
              <button
                type="button"
                className="px-4 py-2 text-xs font-medium text-[var(--gd-primary)] border border-[var(--gd-primary)]/40 rounded-lg hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer"
                onClick={() => setVisibleErrorsCount((c) => c + 50)}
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
