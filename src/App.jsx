import { useCallback, useEffect, useState } from 'react';
import { useSession } from './hooks/useSession';
import { BootScreen } from './screens/BootScreen';
import { TelegramAuthScreen } from './screens/TelegramAuthScreen';
import { TelegramBootScreen } from './screens/TelegramBootScreen';
import { SyncingScreen } from './screens/SyncingScreen';
import { VaultShell } from './components/VaultShell';
import { useI18n } from './context/I18nContext';

export default function App() {
  const { state, switchingAccount, saveTelegramApi, submitPhone, submitEmail, submitEmailCode, submitRegistration, submitCode, submitPassword, signOut, switchAccount, addAccount, removeAccount, resetTelegramApi, factoryReset } =
    useSession();
  const { t } = useI18n();
  let content;

  if (state.loading || state.phase === 'booting') {
    content = <BootScreen />;
  } else if (state.phase === 'telegramApiSetup' || state.phase === 'auth' || state.phase === 'telegramBooting') {
    content = (
      <TelegramAuthScreen
        phase={state.phase}
        authState={state.authState || 'waitPhone'}
        authDetail={state.authDetail || {}}
        error={state.authError === 'telegram_api_invalid' ? t('invalidApi') : state.authError}
        syncError={state.syncError}
        restartRecommended={Boolean(state.telegramRestartRecommended)}
        onSubmitApiAndPhone={saveTelegramApi}
        onSubmitPhone={submitPhone}
        onSubmitEmail={submitEmail}
        onSubmitEmailCode={submitEmailCode}
        onSubmitRegistration={submitRegistration}
        onSubmitCode={submitCode}
        onSubmitPassword={submitPassword}
        onResetApi={resetTelegramApi}
        onFactoryReset={factoryReset}
      />
    );
  } else if (state.phase === 'syncing') {
    content = <SyncingScreen scannedCount={state.scannedCount || 0} floodWaitSec={state.floodWaitSec || 0} />;
  } else {
    content = (
      <VaultShell
        accounts={state.accounts || []}
        activeAccountId={state.activeAccountId}
        onSignOut={signOut}
        onSwitchAccount={switchAccount}
        onAddAccount={addAccount}
        onRemoveAccount={removeAccount}
        floodWaitSec={state.floodWaitSec || 0}
      />
    );
  }

  return (
    <>
      {content}
      {switchingAccount && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs"
        >
          <div className="mx-4 flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border border-[var(--gd-border)] bg-[var(--gd-surface)] px-6 py-6 text-center shadow-2xl">
            <svg
              className="h-9 w-9 animate-spin text-[var(--gd-primary)]"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
              <path
                className="opacity-90"
                fill="currentColor"
                d="M4 12a8 8 0 0 1 8-8v3a5 5 0 0 0-5 5H4z"
              />
            </svg>
            <div className="text-sm font-semibold text-[var(--gd-text)]">
              {t('switchingAccountTitle', { name: switchingAccount.name || t('defaultUserName') })}
            </div>
            <p className="text-xs leading-relaxed text-[var(--gd-text-secondary)]">
              {t('switchingAccountSubtitle')}
            </p>
          </div>
        </div>
      )}
    </>
  );
}
