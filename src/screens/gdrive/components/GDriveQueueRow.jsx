import React, { memo } from 'react';
import { useI18n } from '../../../context/I18nContext';
import { formatSize, formatSpeed } from '../../../utils/format';
import { EXT_BADGE_CLASSES, getFileExtensionBadge } from '../../../utils/gdriveActivityView';
import { IconClose } from '../../../components/DriveIcons';

function IconFolderAction({ className = 'h-4 w-4 shrink-0' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
    </svg>
  );
}

function IconDragGrip({ className = 'h-4 w-4 shrink-0' }) {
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

export const GDriveQueueRow = memo(({
  item,
  isSelected,
  onToggle,
  onSelectRow,
  isCurrentSync = false,
  syncPhase = null,
  downloadProgress = 0,
  uploadProgress = 0,
  speedBps = 0,
  uploaderLabel = null,
  uploaderType = null,
  density = 'comfortable',
  canDrag = false,
  isDragging = false,
  dropPosition = null,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}) => {
  const { t } = useI18n();
  const isCompact = density === 'compact';
  const padY = isCompact ? 'py-2' : 'py-3';
  const barH = isCompact ? 'h-1.5' : 'h-2';

  const speedText = formatSpeed(speedBps);
  const downloadPct = Math.round(Math.min(1, Math.max(0, downloadProgress || 0)) * 100);
  const uploadPct = Math.round(Math.min(1, Math.max(0, uploadProgress || 0)) * 100);
  const extBadge = getFileExtensionBadge(item.fileName);

  const rowTint = isSelected
    ? 'selected'
    : isCurrentSync
    ? 'bg-[var(--gd-surface-elevated)]/40'
    : '';

  const dropIndicatorClass = dropPosition === 'before'
    ? 'border-t-2 border-t-[var(--gd-primary)]'
    : dropPosition === 'after'
    ? 'border-b-2 border-b-[var(--gd-primary)]'
    : '';

  return (
    <tr
      draggable={canDrag}
      onDragStart={canDrag ? (e) => onDragStart?.(e, item.driveFileId) : undefined}
      onDragOver={canDrag ? (e) => onDragOver?.(e, item.driveFileId) : undefined}
      onDragLeave={canDrag ? (e) => onDragLeave?.(e, item.driveFileId) : undefined}
      onDrop={canDrag ? (e) => onDrop?.(e, item.driveFileId) : undefined}
      onDragEnd={canDrag ? (e) => onDragEnd?.(e) : undefined}
      className={`gd-row cursor-pointer border-b border-[var(--gd-border)] transition-colors ${rowTint} ${dropIndicatorClass} ${isDragging ? 'opacity-45' : ''}`}
      onMouseDown={(e) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          e.preventDefault();
        }
      }}
      onClick={(e) => onSelectRow?.(e, item.driveFileId)}
    >
      <td className={`w-14 px-2 ${padY} align-middle`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-center gap-1">
          <span
            className={`inline-flex h-5 w-4 items-center justify-center rounded text-[var(--gd-text-secondary)] ${
              canDrag ? 'cursor-grab active:cursor-grabbing opacity-60 hover:opacity-100 hover:bg-[var(--gd-hover)]' : 'opacity-20 cursor-not-allowed'
            }`}
            title={canDrag ? t('queueDragToReorder') : t('queueCannotDragRunning')}
            aria-hidden="true"
          >
            <IconDragGrip className="h-3.5 w-3.5" />
          </span>
          <input
            type="checkbox"
            className="gd-row-checkbox cursor-pointer accent-[var(--gd-primary)] align-middle"
            checked={isSelected}
            onChange={() => onToggle(item.driveFileId, { additive: true, range: false })}
          />
        </div>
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
            <span
              className={`text-xs font-semibold truncate ${
                isSelected ? 'text-[var(--gd-primary)]' : 'text-[var(--gd-text)]'
              }`}
              title={item.fileName}
            >
              {item.fileName}
            </span>
            {item.drivePath && (
              <span
                className="text-[11px] text-[var(--gd-text-secondary)] truncate mt-0.5 opacity-80"
                title={item.drivePath}
              >
                {item.drivePath}
              </span>
            )}
          </div>
        </div>
      </td>
      <td className={`w-28 px-3 ${padY} align-middle text-right text-xs font-medium text-[var(--gd-text-secondary)] tabular-nums whitespace-nowrap`}>
        {item.size > 0 ? formatSize(item.size) : '—'}
      </td>
      <td className={`w-[290px] px-4 ${padY} align-middle text-xs`}>
        {!isCurrentSync ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/70 px-3 py-1 text-xs text-[var(--gd-text-secondary)]">
            <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
            <span className="truncate">{t('gdriveActivityWaitingQueue')}</span>
          </div>
        ) : syncPhase === 'upload' ? (
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                <span aria-hidden="true">✓</span>
                <span>{t('gdriveActivityDriveDone')}</span>
              </span>
              {uploaderLabel && (
                <span
                  className={`truncate max-w-[140px] rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none ${
                    uploaderType === 'bot'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
                  }`}
                  onMouseEnter={(e) => {
                    const el = e.currentTarget;
                    el.title = el.scrollWidth > el.clientWidth ? uploaderLabel : '';
                  }}
                >
                  {uploaderLabel}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className={`${barH} flex-1 rounded-full bg-zinc-200 dark:bg-zinc-700/60 overflow-hidden`}>
                <div
                  className="h-full rounded-full bg-emerald-500 transition-[width] duration-300"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
              <span className="shrink-0 text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {speedText ? `${uploadPct}% · ${speedText}` : `${uploadPct}%`}
              </span>
            </div>
          </div>
        ) : syncPhase === 'hash' ? (
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                <span aria-hidden="true">✓</span>
                <span>{t('gdriveActivityDriveDone')}</span>
              </span>
              <span className="font-medium text-amber-600 dark:text-amber-400">{t('gdriveSyncHashing')}</span>
            </div>
            <div className={`${barH} w-full rounded-full bg-zinc-200 dark:bg-zinc-700/60 overflow-hidden`}>
              <div className="h-full w-full rounded-full bg-amber-400 animate-pulse" />
            </div>
          </div>
        ) : (
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gd-text)]">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                <span>{t('gdriveSyncDriveLabel')}</span>
              </span>
              <span className="font-semibold tabular-nums text-blue-600 dark:text-blue-400 shrink-0">
                {speedText ? `${downloadPct}% · ${speedText}` : `${downloadPct}%`}
              </span>
            </div>
            <div className={`${barH} w-full rounded-full bg-zinc-200 dark:bg-zinc-700/60 overflow-hidden`}>
              <div
                className="h-full rounded-full bg-blue-500 transition-[width] duration-300"
                style={{ width: `${downloadPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--gd-text-secondary)]">
              <span>{t('gdriveSyncTelegramLabel')}</span>
              <span>{t('gdriveActivityWaitingDriveFinish')}</span>
            </div>
          </div>
        )}
      </td>
      <td className={`w-24 px-3 ${padY} align-middle text-right`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] hover:text-[var(--gd-primary)] hover:bg-[var(--gd-primary)]/10 transition-colors cursor-pointer"
            onClick={() => {
              window.televault?.gdrive?.openDownloadFolder?.({
                driveFileId: item.driveFileId,
                fileName: item.fileName,
              });
            }}
            title={t('gdriveOpenDownloadFolder')}
            aria-label={t('gdriveOpenDownloadFolder')}
          >
            <IconFolderAction className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
            onClick={() => {
              window.televault?.gdrive?.removeQueueItem(item.driveFileId);
            }}
            title={t('transfersActionCancel')}
            aria-label={t('transfersActionCancel')}
          >
            <IconClose className="h-4 w-4" />
          </button>
        </div>
      </td>
    </tr>
  );
}, (prevProps, nextProps) => {
  return prevProps.item.driveFileId === nextProps.item.driveFileId &&
         prevProps.item.size === nextProps.item.size &&
         prevProps.item.fileName === nextProps.item.fileName &&
         prevProps.isSelected === nextProps.isSelected &&
         prevProps.onSelectRow === nextProps.onSelectRow &&
         prevProps.isCurrentSync === nextProps.isCurrentSync &&
         prevProps.syncPhase === nextProps.syncPhase &&
         prevProps.downloadProgress === nextProps.downloadProgress &&
         prevProps.uploadProgress === nextProps.uploadProgress &&
         prevProps.speedBps === nextProps.speedBps &&
         prevProps.uploaderLabel === nextProps.uploaderLabel &&
         prevProps.uploaderType === nextProps.uploaderType &&
         prevProps.density === nextProps.density &&
         prevProps.canDrag === nextProps.canDrag &&
         prevProps.isDragging === nextProps.isDragging &&
         prevProps.dropPosition === nextProps.dropPosition &&
         prevProps.onDragStart === nextProps.onDragStart &&
         prevProps.onDragOver === nextProps.onDragOver &&
         prevProps.onDragLeave === nextProps.onDragLeave &&
         prevProps.onDrop === nextProps.onDrop &&
         prevProps.onDragEnd === nextProps.onDragEnd;
});
