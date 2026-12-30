import { useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { SettingsSelect } from './SettingsSelect';

function PasswordInput({ label, placeholder, value, onChange, disabled, autoFocus = false, onEnter }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold text-[var(--gd-text)]">{label}</label>
      <div className="flex h-10 items-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 transition-colors focus-within:border-[var(--gd-primary)] focus-within:ring-[3px] focus-within:ring-[var(--primary-soft)]">
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          autoFocus={autoFocus}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnter) {
              e.preventDefault();
              onEnter();
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm text-[var(--gd-text)] outline-none placeholder:text-[var(--gd-text-muted)]"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={visible ? t('tvencHidePassphrase') : t('tvencShowPassphrase')}
          onClick={() => setVisible((v) => !v)}
          className="ml-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)]"
        >
          {visible ? (
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
            </svg>
          ) : (
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
            </svg>
          )}
        </button>
      </div>
    </div>
  );
}

export function VaultPassphraseDialog({
  mode = 'setup', // 'setup' | 'update' | 'unlock' | 'unlockSession'
  chatId = null,
  messageId = null,
  initialPolicy = 'after_5m',
  onSuccess,
  onCancel,
}) {
  const { t } = useI18n();
  const isUnlockFile = mode === 'unlock';
  const isUnlockSession = mode === 'unlockSession';
  const isSingleInput = isUnlockFile || isUnlockSession;
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [remember, setRemember] = useState(true);
  const [policy, setPolicy] = useState(initialPolicy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        onCancel?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onCancel]);

  const policyOptions = [
    { value: 'immediate', label: t('tvencAutoLockImmediate') },
    { value: 'after_1m', label: t('tvencAutoLock1m') },
    { value: 'after_5m', label: t('tvencAutoLock5m') },
    { value: 'after_15m', label: t('tvencAutoLock15m') },
    { value: 'after_30m', label: t('tvencAutoLock30m') },
    { value: 'never', label: t('tvencAutoLockNever') },
  ];

  const handleSubmit = async () => {
    if (busy) return;
    if (!passphrase) {
      setError(t('tvencErrorEmpty'));
      return;
    }
    if (!isSingleInput && passphrase !== confirmPassphrase) {
      setError(t('tvencErrorMismatch'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (isUnlockFile) {
        const res = await window.televault?.tvenc?.unlockFile({
          messageId,
          chatId,
          passphrase,
          rememberInKeychain: remember,
          policyOverride: remember ? policy : null,
        });
        if (!res?.ok) {
          setBusy(false);
          setError(
            res?.error === 'wrong_passphrase'
              ? t('tvencErrorWrongPassphrase')
              : t('tvencErrorGeneric'),
          );
          return;
        }
        onSuccess?.(res);
      } else {
        const res = await window.televault?.tvenc?.savePassphrase(passphrase, chatId);
        if (!res?.ok) {
          setBusy(false);
          setError(t('tvencErrorGeneric'));
          return;
        }
        onSuccess?.(res);
      }
    } catch {
      setBusy(false);
      setError(t('tvencErrorGeneric'));
    }
  };

  const title = isUnlockFile
    ? t('tvencUnlockTitle')
    : isUnlockSession
      ? t('tvencUnlockSessionTitle')
      : mode === 'update'
        ? t('tvencUpdateTitle')
        : t('tvencSetupTitle');
  const subtitle = isUnlockFile
    ? t('tvencUnlockSubtitle')
    : isUnlockSession
      ? t('tvencUnlockSessionSubtitle')
      : t('tvencSetupSubtitle');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex h-auto max-h-[67vh] w-full max-w-[440px] flex-col overflow-hidden rounded-2xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--gd-border)] px-5 py-3.5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--gd-primary)]">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[var(--gd-text)]">{title}</h2>
              <p className="mt-0.5 text-xs leading-snug text-[var(--gd-text-secondary)]">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label={t('cancel')}
            onClick={onCancel}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)] disabled:opacity-50"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <PasswordInput
            label={t('tvencPassphraseLabel')}
            placeholder={t('tvencPassphraseHint')}
            value={passphrase}
            onChange={(v) => {
              setPassphrase(v);
              if (error) setError('');
            }}
            disabled={busy}
            autoFocus
            onEnter={isSingleInput ? handleSubmit : undefined}
          />

          {!isSingleInput && (
            <PasswordInput
              label={t('tvencConfirmLabel')}
              placeholder={t('tvencConfirmHint')}
              value={confirmPassphrase}
              onChange={(v) => {
                setConfirmPassphrase(v);
                if (error) setError('');
              }}
              disabled={busy}
              onEnter={handleSubmit}
            />
          )}

          {isUnlockFile && (
            <div className="space-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--gd-text)]">
                <input
                  type="checkbox"
                  checked={remember}
                  disabled={busy}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--gd-border)] accent-[var(--gd-primary)]"
                />
                <span>{t('tvencRememberPassphrase')}</span>
              </label>
              {remember && (
                <div className="space-y-1">
                  <SettingsSelect
                    value={policy}
                    onChange={setPolicy}
                    options={policyOptions}
                  />
                  <p className="text-[11px] leading-snug text-[var(--gd-text-secondary)]">
                    {policy === 'never' ? t('tvencAutoLockHintKeychain') : t('tvencAutoLockHintRam')}
                  </p>
                </div>
              )}
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-[var(--gd-danger)]">{error}</p>
          )}

          <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-50 px-3 py-2.5 text-xs leading-snug text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <svg className="mt-0.5 h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>{t('tvencZeroKnowledgeWarning')}</span>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--gd-border)] px-5 py-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="inline-flex h-9 items-center justify-center rounded-xl px-3.5 text-sm font-medium text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)] disabled:opacity-50"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleSubmit}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-xl bg-[var(--gd-primary)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--gd-primary-hover)] disabled:opacity-60"
          >
            {busy && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            )}
            <span>{isSingleInput ? t('tvencActionUnlock') : t('tvencActionSavePassphrase')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
