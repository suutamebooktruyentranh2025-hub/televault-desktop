import React from 'react';
import { SettingsSelect } from '../../../components/SettingsSelect';

const DEFAULT_PAGE_SIZE_OPTIONS = [
  { value: 25, label: '25' },
  { value: 50, label: '50' },
  { value: 100, label: '100' },
  { value: 200, label: '200' },
];

export function GDrivePaginationFooter({
  t,
  page,
  totalPages,
  pageSize,
  totalItems,
  startRow,
  endRow,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
}) {
  if (!totalItems || totalItems <= 0) return null;

  return (
    <div className="p-3 border-t border-[var(--gd-border)] flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--gd-text-secondary)] bg-[var(--gd-surface-elevated)] shrink-0">
      <div className="flex items-center gap-2">
        <span className="tabular-nums">
          {t('gdrivePaginationRange', {
            start: startRow.toLocaleString(),
            end: endRow.toLocaleString(),
            total: totalItems.toLocaleString(),
          })}
        </span>
        <span className="opacity-40">|</span>
        <div className="flex items-center gap-1">
          <span>{t('gdrivePaginationDisplay')}</span>
          <SettingsSelect
            value={pageSize}
            onChange={(val) => {
              onPageSizeChange(Number(val));
            }}
            options={pageSizeOptions}
            className="w-18"
            size="xs"
            menuPlacement="top"
          />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="tabular-nums">
          {t('gdrivePaginationPage', {
            page: page.toLocaleString(),
            totalPages: totalPages.toLocaleString(),
          })}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            className="px-2 py-1 rounded border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            {t('gdrivePaginationPrevious')}
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            className="px-2 py-1 rounded border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            {t('gdrivePaginationNext')}
          </button>
        </div>
      </div>
    </div>
  );
}
