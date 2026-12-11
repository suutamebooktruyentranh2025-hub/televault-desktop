import React, { useEffect } from 'react';
import { GDriveSettingsTab } from '../tabs/GDriveSettingsTab';

export function GDriveSettingsDrawer({
  isOpen,
  onClose,
  t,
  gdriveEmail,
  ...settingsProps
}) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t('gdriveConfigureTitle')}
    >
      <div className="w-full max-w-2xl h-full bg-[var(--gd-surface)] border-l border-[var(--gd-border)] shadow-2xl flex flex-col overflow-hidden">
        <div className="shrink-0 px-5 py-3.5 border-b border-[var(--gd-border)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[var(--gd-text)] truncate">
              {t('gdriveConfigureTitle')}
            </h2>
            {gdriveEmail && (
              <div className="flex items-center gap-1.5 text-xs text-[var(--gd-text-secondary)] mt-0.5 truncate">
                <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                <span className="truncate">{gdriveEmail}</span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('gdriveCloseSettingsDrawer')}
            className="h-8 w-8 rounded-lg hover:bg-[var(--gd-surface-hover)] flex items-center justify-center text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] transition-colors cursor-pointer shrink-0"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden">
          <GDriveSettingsTab t={t} {...settingsProps} />
        </div>
      </div>
    </div>
  );
}
