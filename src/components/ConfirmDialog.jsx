import { createPortal } from 'react-dom';
import { useId } from 'react';
import { useI18n } from '../context/I18nContext';

export function ConfirmDialog({
  title,
  message,
  confirmLabel = null,
  variant = 'danger',
  icon = null,
  busy = false,
  busyLabel = null,
  onConfirm,
  onCancel,
}) {
  const { t } = useI18n();
  const titleId = useId();
  const messageId = useId();
  const isPrimary = !onCancel || variant === 'primary';

  return createPortal(
    <div
      className="gd-dialog-backdrop"
      role="presentation"
      onMouseDown={busy ? undefined : (onCancel || onConfirm)}
    >
      <div
        className="gd-dialog"
        role={onCancel ? 'dialog' : 'alertdialog'}
        aria-modal="true"
        aria-busy={busy || undefined}
        aria-labelledby={titleId}
        aria-describedby={messageId}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) (onCancel || onConfirm)();
        }}
      >
        <div className={`gd-dialog-icon ${variant === 'primary' ? 'gd-dialog-icon--primary' : 'gd-dialog-icon--warning'}`}>
          {variant === 'primary' ? (
            icon === 'restore' ? (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            ) : (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
            )
          ) : (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          )}
        </div>
        <h3 id={titleId} className="gd-dialog-title">{title || t('confirmTitle')}</h3>
        <p id={messageId} className="gd-dialog-message whitespace-pre-wrap wrap-anywhere">{message}</p>
        <div className="gd-dialog-actions">
          {onCancel && (
            <button type="button" className="gd-dialog-btn" onClick={onCancel} disabled={busy}>
              {t('cancel')}
            </button>
          )}
          <button
            type="button"
            className={`gd-dialog-btn inline-flex items-center justify-center gap-2 whitespace-nowrap ${isPrimary ? 'gd-dialog-btn--primary' : 'gd-dialog-btn--danger'}`}
            onClick={onConfirm}
            disabled={busy}
            autoFocus={!onCancel}
          >
            {busy && (
              <svg className="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
              </svg>
            )}
            <span>{busy ? (busyLabel || t('loading')) : (confirmLabel || t(onCancel ? 'confirmAction' : 'close'))}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
