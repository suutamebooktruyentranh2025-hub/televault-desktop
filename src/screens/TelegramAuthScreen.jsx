import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { SettingsSelect } from '../components/SettingsSelect';
import { TooltipButton } from '../components/TooltipButton';
import { IconClose, IconDriveLogo } from '../components/DriveIcons';
import { PhoneCountryInput } from '../components/PhoneCountryInput';
import { DEFAULT_PHONE_COUNTRY_ISO, formatInternationalPhone, getPhoneCountry } from '../utils/phoneCountries';
import { isPhoneAuthStep, shouldResetPhoneFields, shouldResetTextInput } from '../utils/telegramAuthSteps';
import { useDialog } from '../context/DialogContext';

/**
 * @param {{
 *   authState?: string,
 *   phase?: string,
 *   authDetail?: { otherDeviceLink?: string, passwordHint?: string },
 *   error?: string | null,
 *   syncError?: string | null,
 *   onSubmitApiAndPhone?: (apiId: string, apiHash: string) => Promise<void>,
 *   onSubmitPhone?: (phone: string) => Promise<void>,
 *   onSubmitEmail?: (email: string) => Promise<void>,
 *   onSubmitEmailCode?: (code: string) => Promise<void>,
 *   onSubmitRegistration?: (firstName: string, lastName: string) => Promise<void>,
 *   onSubmitCode?: (code: string) => Promise<void>,
 *   onSubmitPassword?: (password: string) => Promise<void>,
 *   restartRecommended?: boolean,
 * }} props
 */
export function TelegramAuthScreen({
  phase,
  authState,
  authDetail = {},
  error,
  syncError,
  restartRecommended = false,
  overlay = false,
  onReturn,
  switchTargets = [],
  onSwitchAccount,
  onSubmitApiAndPhone,
  onSubmitPhone,
  onSubmitEmail,
  onSubmitEmailCode,
  onSubmitRegistration,
  onSubmitCode,
  onSubmitPassword,
  onResetApi,
}) {
  const { t, locale } = useI18n();
  const { confirm } = useDialog();
  const [value, setValue] = useState('');
  const [countryIso, setCountryIso] = useState(DEFAULT_PHONE_COUNTRY_ISO);
  const [nationalNumber, setNationalNumber] = useState('');
  const [lastName, setLastName] = useState('');
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [pendingPhone, setPendingPhone] = useState(null);
  const [busy, setBusy] = useState(false);
  const waitingForTelegram = phase === 'telegramBooting' ||
    (phase === 'auth' && (authState === 'starting' || authState === 'loggedOut'));
  const [localError, setLocalError] = useState('');
  const prevAuthStateRef = useRef(authState);

  useEffect(() => {
    if (phase === 'auth' && authState === 'waitPhone' && pendingPhone) {
      onSubmitPhone?.(pendingPhone);
      setPendingPhone(null);
    }
  }, [phase, authState, pendingPhone, onSubmitPhone]);

  useEffect(() => {
    const prev = prevAuthStateRef.current;
    prevAuthStateRef.current = authState;
    setLocalError('');

    if (shouldResetPhoneFields(prev, authState)) {
      setCountryIso(DEFAULT_PHONE_COUNTRY_ISO);
      setNationalNumber('');
      setValue('');
    } else if (authState === 'waitRegistration' && prev !== 'waitRegistration') {
      setValue('');
      setLastName('');
    } else if (shouldResetTextInput(prev, authState)) {
      setValue('');
    }
  }, [authState]);

  useEffect(() => {
    if (!onReturn || busy) return;
    function handleEscape(event) {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('[role="listbox"], [role="dialog"]:not([data-add-account]), [role="alertdialog"]')) return;
      event.preventDefault();
      void onReturn();
    }
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [onReturn, busy]);

  const labels = {
    waitPhone: [t('authPhoneLabel'), t('authPhoneHint'), false],
    waitEmail: [t('authEmailLabel'), t('authEmailHint'), false],
    waitEmailCode: [t('authEmailCodeLabel'), t('authEmailCodeHint'), false],
    waitCode: [t('authCodeLabel'), t('authCodeHint'), false],
    waitPassword: [t('authPasswordLabel'), t('authPasswordHint'), true],
    waitRegistration: [t('authFirstNameLabel'), t('authFirstNameHint'), false],
  };
  const [label, hint, obscure] = labels[authState] || labels.waitPhone;
  const passwordHint = authDetail.passwordHint;
  const otherDeviceLink = authDetail.otherDeviceLink;

  async function handleSubmit(e) {
    e.preventDefault();
    if (busy || waitingForTelegram || authState === 'waitOtherDevice') return;
    setLocalError('');

    if (phase === 'telegramApiSetup' || isPhoneAuthStep(authState)) {
      const phone = formatInternationalPhone(getPhoneCountry(countryIso).dial, nationalNumber);
      if (!phone) {
        setLocalError(t('authPhoneRequired'));
        return;
      }
    } else if (
      authState === 'waitCode' ||
      authState === 'waitEmail' ||
      authState === 'waitEmailCode'
    ) {
      if (!value.trim()) {
        setLocalError(t('authCodeRequired'));
        return;
      }
    } else if (authState === 'waitPassword' && !value.trim()) {
      setLocalError(t('authPasswordRequired'));
      return;
    } else if (authState === 'waitRegistration' && !value.trim()) {
      setLocalError(t('authFirstNameRequired'));
      return;
    }

    setBusy(true);
    try {
      const text = value.trim();
      if (authState === 'waitCode') await onSubmitCode?.(text);
      else if (authState === 'waitPassword') await onSubmitPassword?.(text);
      else if (authState === 'waitEmail') await onSubmitEmail?.(text);
      else if (authState === 'waitEmailCode') await onSubmitEmailCode?.(text);
      else if (authState === 'waitRegistration') await onSubmitRegistration?.(text, lastName.trim());
      else if (phase === 'telegramApiSetup' || isPhoneAuthStep(authState)) {
        const phone = formatInternationalPhone(getPhoneCountry(countryIso).dial, nationalNumber);
        if (phase === 'telegramApiSetup') {
          if (!apiId.trim() || !apiHash.trim()) {
            setLocalError(t('authApiErrorRequired'));
            return;
          }
          setPendingPhone(phone);
          await onSubmitApiAndPhone?.(apiId.trim(), apiHash.trim());
        } else {
          await onSubmitPhone?.(phone);
        }
      }
    } catch (e) {
      setLocalError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role={overlay ? 'dialog' : undefined}
      aria-modal={overlay || undefined}
      aria-label={overlay ? t('authTitle') : undefined}
      data-add-account={overlay || undefined}
      onClick={event => {
        if (overlay && !busy && event.target === event.currentTarget) onReturn();
      }}
      className={`flex flex-col h-full overflow-y-auto items-center justify-center-safe px-4 py-3 ${
        overlay ? 'fixed inset-0 z-50 bg-black/45 backdrop-blur-xs' : 'bg-[var(--gd-bg)]'
      }`}
    >
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-md shrink-0 rounded-lg bg-[var(--gd-surface)] px-6 py-5 shadow-[var(--gd-shadow-md)]"
      >
        {onReturn && (
          <TooltipButton
            tooltip={t('close')}
            disabled={busy}
            onClick={onReturn}
            className="absolute right-3 top-3 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)]"
          >
            <IconClose className="h-4 w-4" />
          </TooltipButton>
        )}
        <div className="mb-3 flex items-center justify-center gap-3">
          <IconDriveLogo className="h-8 w-8" />
          <span className="text-2xl text-[var(--gd-text)]">{t('appName')}</span>
        </div>
        <h1 className="text-xl font-normal text-[var(--gd-text)]">{t('authTitle')}</h1>
        <p className="mt-2 text-sm text-[var(--gd-text-secondary)]">{t('authSubtitle')}</p>

        {restartRecommended ? (
          <div
            role="note"
            className="mt-4 rounded-md border border-amber-300/80 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-600/50 dark:bg-amber-950/40 dark:text-amber-100"
          >
            {t('authRestartAfterLogoutHint')}
          </div>
        ) : null}

        {authState === 'waitOtherDevice' ? (
          <div className="mt-6 space-y-3 rounded-md border border-[var(--gd-border)] bg-[var(--gd-hover)] px-4 py-4 text-sm text-[var(--gd-text)]">
            <p>{t('authOtherDeviceBody')}</p>
            {otherDeviceLink ? (
              <a
                href={otherDeviceLink}
                target="_blank"
                rel="noreferrer"
                className="break-all font-medium text-[var(--gd-primary)] underline"
              >
                {otherDeviceLink}
              </a>
            ) : null}
          </div>
        ) : phase === 'telegramApiSetup' || authState === 'waitPhone' || authState === 'starting' || authState === 'loggedOut' ? (
          <div className="mt-4 space-y-4">
            <PhoneCountryInput
              countryIso={countryIso}
              onCountryIsoChange={setCountryIso}
              nationalNumber={nationalNumber}
              onNationalNumberChange={setNationalNumber}
              locale={locale}
              label={t('authPhoneLabelWithCode', { label: t('authPhoneLabel') })}
              hint={t('authPhoneHint')}
              autoFocus
              disabled={busy}
            />
            
            <div className="rounded-xl border border-[var(--gd-border)] bg-gray-50/50 shadow-sm dark:bg-zinc-800/20">
              <div className="px-4 py-2 text-sm font-medium text-[var(--gd-text)] border-b border-[var(--gd-border)]">
                <span>{t('authApiConfigTitle')}</span>
              </div>
              <div className="px-4 py-3 space-y-3">
                <p className="text-xs text-[var(--gd-text-secondary)]">
                  {t('authApiConfigDesc')}
                </p>
                <label className="block text-sm font-medium text-[var(--gd-text-secondary)]">
                  {t('apiId')}
                  <input
                    className="mt-2 w-full rounded-md border border-[var(--gd-border)] px-3 py-2 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)] focus:ring-1 focus:ring-[var(--gd-primary)] bg-[var(--gd-surface)]"
                    value={apiId}
                    onChange={(e) => setApiId(e.target.value)}
                    placeholder={t('authApiIdPlaceholder')}
                    disabled={busy}
                  />
                </label>
                <label className="block text-sm font-medium text-[var(--gd-text-secondary)]">
                  {t('apiHash')}
                  <input
                    className="mt-2 w-full rounded-md border border-[var(--gd-border)] px-3 py-2 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)] focus:ring-1 focus:ring-[var(--gd-primary)] bg-[var(--gd-surface)]"
                    value={apiHash}
                    onChange={(e) => setApiHash(e.target.value)}
                    placeholder={t('authApiHashPlaceholder')}
                    disabled={busy}
                  />
                </label>
              </div>
            </div>
          </div>
        ) : (
          <>
            <label className="mt-6 block text-sm font-medium text-[var(--gd-text-secondary)]">
              {label}
              <input
                className="mt-2 w-full rounded-md border border-[var(--gd-border)] px-3 py-2.5 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)] focus:ring-1 focus:ring-[var(--gd-primary)]"
                value={value}
                onChange={(e) => {
                  setLocalError('');
                  setValue(e.target.value);
                }}
                placeholder={hint}
                type={obscure ? 'password' : 'text'}
                inputMode={
                  authState === 'waitCode' || authState === 'waitEmailCode' ? 'numeric' : undefined
                }
                autoComplete={
                  authState === 'waitCode' || authState === 'waitEmailCode'
                    ? 'one-time-code'
                    : authState === 'waitEmail'
                      ? 'email'
                      : undefined
                }
                autoFocus

              />
            </label>
            {authState === 'waitRegistration' ? (
              <label className="mt-4 block text-sm font-medium text-[var(--gd-text-secondary)]">
                {t('authLastNameLabel')}
                <input
                  className="mt-2 w-full rounded-md border border-[var(--gd-border)] px-3 py-2.5 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)] focus:ring-1 focus:ring-[var(--gd-primary)]"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder={t('authLastNameHint')}
                  type="text"
                />
              </label>
            ) : null}
            {authState === 'waitPassword' && passwordHint ? (
              <p className="mt-2 text-xs text-[var(--gd-text-secondary)]">
                {t('authPasswordHintLabel')}: {passwordHint}
              </p>
            ) : null}
          </>
        )}

        {(localError || error || syncError) && (
          <p className="mt-4 whitespace-pre-wrap text-sm text-[var(--gd-danger)]">
            {localError || error || syncError}
          </p>
        )}

        {authState !== 'waitOtherDevice' ? (
          <button
            type="submit"
            disabled={busy || waitingForTelegram}
            className="gd-btn-primary mt-4 w-full rounded-md px-4 py-3 text-sm font-medium disabled:opacity-60"
          >
            {waitingForTelegram ? t('telegramBooting') : busy ? t('signingIn') : t('continue')}
          </button>
        ) : null}
        {onReturn && (
          <button
            type="button"
            disabled={busy}
            onClick={onReturn}
            className="mt-2 w-full cursor-pointer truncate rounded-md px-3 py-2 text-sm font-medium text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary-light)] disabled:opacity-60"
          >
            {t('cancelAddAccount')}
          </button>
        )}
        {switchTargets.length > 0 && (
          <SettingsSelect
            className="mt-2 w-full"
            menuPlacement="top"
            disabled={busy}
            value={t('switchAccount')}
            ariaLabel={t('switchAccount')}
            options={switchTargets.map(account => ({
              value: account.id,
              label: account.name || t('defaultUserName'),
            }))}
            onChange={id => {
              const target = switchTargets.find(account => account.id === id);
              if (!target) return;
              setPendingPhone(null);
              setValue('');
              setNationalNumber('');
              setLastName('');
              setApiId('');
              setApiHash('');
              setLocalError('');
              void onSwitchAccount(target.id, target.name);
            }}
          />
        )}
      </form>

      {!overlay && (
        <div className="mt-4 flex shrink-0 flex-col items-center gap-2 text-center">
          {phase === 'auth' && authState === 'waitPhone' && onResetApi && (
            <button
              type="button"
              onClick={onResetApi}
              className="text-sm font-medium text-[var(--gd-primary)] hover:underline"
            >
              {t('authChangeApiConfig')}
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              await confirm(t('settingsBackupImportConfirm'), {
                title: t('settingsBackupImport'),
                confirmLabel: t('settingsBackupImport'),
                busyLabel: t('processing'),
                variant: 'danger',
                onConfirm: async () => {
                  const result = await window.televault?.backup?.import();
                  if (result && !result.ok && !result.cancelled) {
                    // Keep auth screen usable if import fails before relaunch.
                    console.error('[backup:import]', result.error);
                  }
                },
              });
            }}
            className="text-xs text-[var(--gd-text-secondary)] hover:text-[var(--gd-primary)] hover:underline"
          >
            {t('settingsBackupImport')}
          </button>
        </div>
      )}
    </div>
  );
}
