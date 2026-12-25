import { useState } from 'react';
import { useSession } from './hooks/useSession';
import { BootScreen } from './screens/BootScreen';
import { TelegramAuthScreen } from './screens/TelegramAuthScreen';
import { SyncingScreen } from './screens/SyncingScreen';
import { VaultShell } from './components/VaultShell';
import { useI18n } from './context/I18nContext';

export default function App() {
  const { state, switchingAccount, saveTelegramApi, submitPhone, submitEmail, submitEmailCode, submitRegistration, submitCode, submitPassword, signOut, switchAccount, addAccount, removeAccount, resetTelegramApi, factoryReset } =
    useSession();
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const accounts = state.accounts || [];
  const active = accounts.find(account => account.id === state.activeAccountId);
  const previous = accounts.find(account => account.id === active?.previousAccountId);
  const authenticating = ['telegramApiSetup', 'auth', 'telegramBooting'].includes(state.phase);
  const canCancel = previous && state.authState !== 'ready';
  const otherAccounts = accounts.filter(account => account.id !== active?.id && !account.previousAccountId);

  async function startAddition(apiId, apiHash) {
    await addAccount();
    setAdding(false);
    return saveTelegramApi(apiId, apiHash);
  }

  let content;
  if (state.loading || state.phase === 'booting') {
    content = <BootScreen />;
  } else if (authenticating) {
    content = null;
  } else if (state.phase === 'syncing') {
    content = <SyncingScreen scannedCount={state.scannedCount || 0} floodWaitSec={state.floodWaitSec || 0} />;
  } else {
    content = (
      <div className="h-full" inert={adding}>
        <VaultShell
          accounts={accounts}
          activeAccountId={state.activeAccountId}
          onSignOut={signOut}
          onSwitchAccount={switchAccount}
          onAddAccount={() => setAdding(true)}
          onRemoveAccount={removeAccount}
          floodWaitSec={state.floodWaitSec || 0}
        />
      </div>
    );
  }

  return (
    <>
      {content}
      {(adding || authenticating) && (
        <TelegramAuthScreen
          overlay={adding}
          onReturn={adding ? () => setAdding(false) : canCancel ? () => switchAccount(previous.id, previous.name, active.id) : undefined}
          recoveryAccounts={!adding && !previous && state.authState !== 'ready' ? otherAccounts : []}
          onSwitchAccount={switchAccount}
          phase={adding ? 'telegramApiSetup' : state.phase}
          authState={adding ? 'waitPhone' : state.authState || 'waitPhone'}
          authDetail={adding ? {} : state.authDetail || {}}
          error={adding ? null : state.authError === 'telegram_api_invalid' ? t('invalidApi') : state.authError}
          syncError={adding ? null : state.syncError}
          restartRecommended={!adding && Boolean(state.telegramRestartRecommended)}
          onSubmitApiAndPhone={adding ? startAddition : saveTelegramApi}
          onSubmitPhone={submitPhone}
          onSubmitEmail={submitEmail}
          onSubmitEmailCode={submitEmailCode}
          onSubmitRegistration={submitRegistration}
          onSubmitCode={submitCode}
          onSubmitPassword={submitPassword}
          onResetApi={resetTelegramApi}
          onFactoryReset={adding || previous ? undefined : factoryReset}
        />
      )}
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
