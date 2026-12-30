import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { formatSize } from '../utils/format';

const RANDOM_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function makeSampleRandomName(originalName) {
  const name = String(originalName || 'file.bin');
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && dot < name.length - 1 ? name.slice(dot) : '';
  let stem = '';
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 12; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < 12; i += 1) {
    stem += RANDOM_ALPHABET[bytes[i] % RANDOM_ALPHABET.length];
  }
  return `${stem}${ext}`;
}

function OptionToggleCard({ selected, onToggle, icon, title, subtitle }) {
  return (
    <button
      type="button"
      onClick={() => onToggle(!selected)}
      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
        selected
          ? 'border-[var(--primary-soft-border)] bg-[var(--primary-soft)]'
          : 'border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)]'
      }`}
    >
      <div
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
          selected ? 'bg-[var(--gd-primary)]/15 text-[var(--gd-primary)]' : 'bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
        }`}
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div
          className={`text-sm font-semibold ${
            selected ? 'text-[var(--gd-primary)]' : 'text-[var(--gd-text)]'
          }`}
        >
          {title}
        </div>
        <div className="mt-0.5 text-xs leading-snug text-[var(--gd-text-secondary)]">
          {subtitle}
        </div>
      </div>
      <span
        role="switch"
        aria-checked={selected}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          selected ? 'bg-[var(--gd-primary)]' : 'bg-zinc-300 dark:bg-zinc-600'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
            selected ? 'translate-x-[18px]' : 'translate-x-[2px]'
          }`}
        />
      </span>
    </button>
  );
}

export function UploadOptionsDialog({
  summary,
  destFolder = '/',
  onConfirm,
  onCancel,
}) {
  const { t } = useI18n();
  const hasUnencrypted = (summary?.unencryptedCount || 0) > 0;
  const hasVideos = (summary?.videoCount || 0) > 0;
  const [encrypt, setEncrypt] = useState(() => hasVideos);
  const [randomizeNames, setRandomizeNames] = useState(false);

  const sampleRandomName = useMemo(
    () => makeSampleRandomName(summary?.sampleNames?.[0] || 'file.bin'),
    [summary?.sampleNames],
  );

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const sampleNames = summary?.sampleNames || [];
  const totalFiles = summary?.totalFiles || 0;
  const remaining = Math.max(0, totalFiles - sampleNames.length);
  const title = hasVideos ? t('tvencUploadTitle') : t('uploadOptionsTitle');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex h-auto max-h-[67vh] w-full max-w-[440px] flex-col overflow-hidden rounded-2xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--gd-border)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--gd-primary)]">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
              </svg>
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-[var(--gd-text)]">{title}</h2>
              <p className="text-xs text-[var(--gd-text-secondary)]">
                {t('uploadOptionsCountSummary', {
                  count: totalFiles,
                  size: formatSize(summary?.totalBytes || 0),
                })}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label={t('cancel')}
            onClick={onCancel}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)]"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <div className="rounded-xl bg-[var(--gd-surface-elevated)] px-3 py-2.5 text-xs">
            <div className="space-y-1">
              {sampleNames.map((name, idx) => (
                <div key={`${name}-${idx}`} className="flex items-center gap-2 font-medium text-[var(--gd-text)]">
                  <svg className="h-3.5 w-3.5 shrink-0 text-[var(--gd-text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                  </svg>
                  <span className="truncate">{name}</span>
                </div>
              ))}
              {remaining > 0 && (
                <div className="text-[var(--gd-text-secondary)]">
                  {t('tvencUploadMoreFiles', { count: remaining })}
                </div>
              )}
            </div>
            <div className="mt-1.5 truncate text-[var(--gd-text-secondary)]">
              {t('tvencUploadDest', { folder: destFolder || '/' })}
            </div>
          </div>

          {hasUnencrypted && (
            <OptionToggleCard
              selected={encrypt}
              onToggle={setEncrypt}
              icon={
                encrypt ? (
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                ) : (
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                  </svg>
                )
              }
              title={t('tvencUploadEncryptTitle')}
              subtitle={encrypt ? t('tvencUploadEncryptSubtitle') : t('tvencUploadStandardHint')}
            />
          )}

          <OptionToggleCard
            selected={randomizeNames}
            onToggle={setRandomizeNames}
            icon={
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                <path strokeLinecap="round" strokeLinejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
              </svg>
            }
            title={t('uploadRandomNameTitle')}
            subtitle={
              randomizeNames
                ? t('uploadRandomNamePreview', { example: sampleRandomName })
                : t('uploadRandomNameSubtitle')
            }
          />
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--gd-border)] px-5 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-9 items-center justify-center rounded-xl px-3.5 text-sm font-medium text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)]"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            onClick={() => onConfirm?.({ encrypt: hasUnencrypted && encrypt, randomizeNames })}
            className="inline-flex h-9 items-center justify-center rounded-xl bg-[var(--gd-primary)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--gd-primary-hover)]"
          >
            {t('uploadActionStart')}
          </button>
        </div>
      </div>
    </div>
  );
}
