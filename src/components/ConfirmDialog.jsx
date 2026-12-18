import { createPortal } from 'react-dom';
import { useId } from 'react';
import { useI18n } from '../context/I18nContext';

export function ConfirmDialog({ title, message, onConfirm, onCancel }) {
  const { t } = useI18n();
  const titleId = useId();
  const messageId = useId();

  return createPortal(
    <div className="gd-dialog-backdrop" role="presentation" onMouseDown={onCancel || onConfirm}>
      <div
        className="gd-dialog"
        role={onCancel ? 'dialog' : 'alertdialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (onCancel || onConfirm)();
        }}
      >
        <div className="gd-dialog-icon gd-dialog-icon--warning">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
        </div>
        <h3 id={titleId} className="gd-dialog-title">{title || t('confirmTitle')}</h3>
        <p id={messageId} className="gd-dialog-message whitespace-pre-wrap wrap-anywhere">{message}</p>
        <div className="gd-dialog-actions">
          {onCancel && (
            <button type="button" className="gd-dialog-btn" onClick={onCancel}>
              {t('cancel')}
            </button>
          )}
          <button
            type="button"
            className={`gd-dialog-btn ${onCancel ? 'gd-dialog-btn--danger' : 'gd-dialog-btn--primary'}`}
            onClick={onConfirm}
            autoFocus={!onCancel}
          >
            {t(onCancel ? 'confirmAction' : 'close')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
