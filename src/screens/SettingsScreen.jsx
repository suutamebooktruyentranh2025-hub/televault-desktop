import { useCallback, useEffect, useState } from 'react';
import { IconFolder, IconLogout } from '../components/DriveIcons';
import { SettingsSelect } from '../components/SettingsSelect';
import { InitialSyncDialog } from '../components/InitialSyncDialog';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useDialog } from '../context/DialogContext';
import { WorkspaceSubHeader } from '../components/WorkspaceSubHeader';
import { TooltipButton } from '../components/TooltipButton';
import { getSubTabButtonClass } from '../utils/workspaceUi';
import { useToast } from '../context/ToastContext';
import { AdminContactLinks } from '../components/AdminContactLinks';
import { UpdateChecker } from '../components/updater/UpdateChecker';
import { ThemeCardPicker } from '../components/ThemeCardPicker';
import { UploadBoostSettings } from '../components/UploadBoostSettings';
import { VaultPassphraseDialog } from '../components/VaultPassphraseDialog';
import { formatTelegramUsername } from '../utils/accountDisplay';
import { buildConcurrentTransferOptions } from '../utils/transferConcurrency';
import { formatBackupExportProgress } from '../utils/backupProgress';

const settingsApi = window.televault?.settings;
const sessionApi = window.televault?.session;
const backupApi = window.televault?.backup;

function SettingsToggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-hidden focus:ring-2 focus:ring-[var(--gd-primary)]/40 focus:ring-offset-1 ${
        checked ? 'bg-[var(--gd-primary)]' : 'bg-zinc-300 dark:bg-zinc-600'
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition-transform duration-200 ease-in-out ${
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

function SettingsField({ title, hint, children }) {
  return (
    <div className="gd-settings-field">
      <div className="gd-settings-field-label">
        <div className="gd-settings-row-title">{title}</div>
        {hint && <div className="gd-settings-row-hint">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

export function SettingsScreen({ account, onOpenUpdateModal, activeTab, onSelectTab }) {
  const { t, locale, setLocale } = useI18n();
  const { theme, setTheme } = useTheme();
  const { confirm } = useDialog();
  const { showToast } = useToast();
  const [appVersion, setAppVersion] = useState(() => {
    return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
  });
  const [autoCheckUpdate, setAutoCheckUpdate] = useState(() => {
    return localStorage.getItem('televault_auto_check_update') !== 'false';
  });
  const [maxConcurrent, setMaxConcurrent] = useState(2);
  const [enabledBotCount, setEnabledBotCount] = useState(0);
  const [cacheGb, setCacheGb] = useState(2);
  const [autoResume, setAutoResume] = useState(true);
  const [saveAsDir, setSaveAsDir] = useState('');
  const [include_sessions, setIncludeSessions] = useState(false);
  const [backup_busy, setBackupBusy] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [exportProgress, setExportProgress] = useState(null);

  useEffect(() => {
    const unsubscribe = backupApi?.onExportProgress?.((payload) => {
      setExportProgress(payload);
    });
    return () => unsubscribe?.();
  }, []);

  const [syncFolder, setSyncFolder] = useState('');
  const [syncMode, setSyncMode] = useState('upload-only');
  const [syncEnabled, setSyncEnabled] = useState(false);
  const [syncVaultFolder, setSyncVaultFolder] = useState('/Sync/');
  const [showInitialSyncDialog, setShowInitialSyncDialog] = useState(false);
  const [initialSyncStats, setInitialSyncStats] = useState({ localCount: 0, remoteCount: 0 });
  const [tvencStatus, setTvencStatus] = useState({ unlocked: false, hasSavedPassphrase: false, policy: 'after_5m', safeStorageAvailable: true });
  const [tvencDialogMode, setTvencDialogMode] = useState(null);

  const applyTvencStatus = (status, fallbackPolicy = 'after_5m') => {
    if (!status) return;
    setTvencStatus((prev) => ({
      unlocked: Boolean(status.unlocked),
      hasSavedPassphrase: Boolean(status.hasSavedPassphrase),
      policy: status.policy || prev.policy || fallbackPolicy,
      safeStorageAvailable: status.safeStorageAvailable !== undefined
        ? status.safeStorageAvailable !== false
        : prev.safeStorageAvailable,
    }));
  };
  const accountUsername = formatTelegramUsername(account?.username);
  const handleConditionalTitle = (text) => (e) => {
    const el = e.currentTarget;
    el.title = el.scrollWidth > el.clientWidth ? text : '';
  };

  const load = useCallback(async () => {
    const ver = (await window.televault?.updater?.getVersion?.()) || (await window.televault?.gdrive?.getAppVersion?.());
    if (ver) setAppVersion(ver);

    const result = await settingsApi?.get();
    if (result?.ok) {
      setMaxConcurrent(result.maxConcurrentTransfers || 2);
      setCacheGb(result.cacheLimitGb || 2);
      setAutoResume(result.autoResumeTransfers !== false);
      setSaveAsDir(result.saveAsDirectory || '');
    }
    const syncConfig = await window.televault?.sync?.getConfig();
    if (syncConfig?.ok) {
      setSyncFolder(syncConfig.syncFolder || '');
      setSyncMode(syncConfig.syncMode || 'upload-only');
      setSyncEnabled(syncConfig.syncEnabled || false);
      setSyncVaultFolder(syncConfig.syncVaultFolder || '/Sync/');
    }
    const boostRes = await window.televault?.uploadBoost?.getState?.();
    if (boostRes?.ok) {
      const activeBots = Array.isArray(boostRes.bots)
        ? boostRes.bots.filter((b) => b.enabled !== false).length
        : 0;
      setEnabledBotCount(activeBots);
    }
    const encRes = await window.televault?.tvenc?.getStatus?.();
    if (encRes?.ok) {
      applyTvencStatus(encRes);
    }
  }, []);

  useEffect(() => {
    void load();
    const unsubBoost = window.televault?.uploadBoost?.onChanged?.(() => {
      void window.televault?.uploadBoost?.getState?.().then((boostRes) => {
        if (boostRes?.ok) {
          const activeBots = Array.isArray(boostRes.bots)
            ? boostRes.bots.filter((b) => b.enabled !== false).length
            : 0;
          setEnabledBotCount(activeBots);
        }
      });
    });
    return () => unsubBoost?.();
  }, [load]);

  async function save(partial) {
    await settingsApi?.set(partial);
  }

  async function pickSaveAsDir() {
    const result = await settingsApi?.pickSaveAsDirectory();
    if (result?.ok) setSaveAsDir(result.path || '');
  }

  async function pickSyncFolder() {
    const result = await window.televault?.sync?.pickFolder();
    if (result?.ok) {
      setSyncFolder(result.path || '');
      await window.televault?.sync?.setConfig({ syncFolder: result.path || '' });
    }
  }

  async function handleSyncToggle(enabled) {
    if (enabled) {
      if (!syncFolder) {
        showToast(t('syncFolderNone'), { variant: 'error' });
        return;
      }
      const stats = await window.televault?.sync?.getInitialCounts();
      if (stats?.ok && (stats.localCount > 0 || stats.remoteCount > 0)) {
        setInitialSyncStats({ localCount: stats.localCount, remoteCount: stats.remoteCount });
        setShowInitialSyncDialog(true);
      } else {
        setSyncEnabled(true);
        await window.televault?.sync?.setConfig({ syncEnabled: true });
        await window.televault?.sync?.start();
      }
    } else {
      setSyncEnabled(false);
      await window.televault?.sync?.setConfig({ syncEnabled: false });
      await window.televault?.sync?.stop();
    }
  }

  async function handleInitialSyncChoose(strategy) {
    setShowInitialSyncDialog(false);
    setSyncEnabled(true);
    await window.televault?.sync?.setConfig({ syncEnabled: true });
    await window.televault?.sync?.start();
    await window.televault?.sync?.runInitialSync(strategy);
  }

  async function saveSyncConfig(partial) {
    await window.televault?.sync?.setConfig(partial);
  }

  async function handleExportBackup() {
    if (backup_busy) return;
    setBackupBusy(true);
    setExportingBackup(true);
    setExportProgress(null);
    try {
      const result = await backupApi?.export(include_sessions);
      if (result?.cancelled) return;
      if (!result?.ok) {
        showToast(t('settingsBackupError', { error: result?.error || t('errorGeneric') }), {
          variant: 'error',
        });
        return;
      }
      showToast(t('settingsBackupExportDone', { path: result.path }));
    } finally {
      setBackupBusy(false);
      setExportingBackup(false);
      setExportProgress(null);
    }
  }

  async function handleImportBackup() {
    if (backup_busy) return;
    await confirm(t('settingsBackupImportConfirm'), {
      title: t('settingsBackupImport'),
      confirmLabel: t('settingsBackupImport'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        setBackupBusy(true);
        try {
          const result = await backupApi?.import();
          if (result?.cancelled) return;
          if (!result?.ok) {
            showToast(t('settingsBackupError', { error: result?.error || t('errorGeneric') }), {
              variant: 'error',
            });
          }
          // Successful import relaunches the app.
        } finally {
          setBackupBusy(false);
        }
      },
    });
  }

  async function handleSignOutTelegram() {
    await confirm(t('signOutTelegramConfirm'), {
      title: t('signOutTelegram'),
      confirmLabel: t('signOutTelegram'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        await sessionApi?.signOutTelegram?.();
      },
    });
  }

  const tabs = [
    {
      id: 'appearance',
      label: t('settingsSectionAppearance'),
      icon: (
        <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
        </svg>
      ),
    },
    {
      id: 'storage',
      label: t('settingsTabStorageSync'),
      icon: (
        <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4" />
        </svg>
      ),
    },
    {
      id: 'backup',
      label: t('settingsTabBackupUpdates'),
      icon: (
        <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
        </svg>
      ),
    },
    {
      id: 'account',
      label: t('settingsTabAccountSupport'),
      icon: (
        <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--gd-bg)]">
      {/* Unified h-9 Header Bar */}
      <WorkspaceSubHeader>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={getSubTabButtonClass(active)}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </WorkspaceSubHeader>

      {/* Scrollable Full-Width Tab Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
        {activeTab === 'appearance' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs">
              <div className="rounded-t-xl bg-[var(--gd-surface-elevated)] px-4 py-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
                  {t('settingsSectionAppearance')}
                </h2>
              </div>
              <div className="p-4">
                <div className="gd-settings-appearance-grid">
                  <SettingsSelect
                    value={locale}
                    onChange={(v) => {
                      setLocale(v);
                      void save({ locale: v });
                    }}
                    options={[
                      { value: 'vi', label: 'Tiếng Việt' },
                      { value: 'en', label: 'English' },
                    ]}
                  />
                  <SettingsSelect
                    value={theme}
                    onChange={(v) => {
                      setTheme(v);
                      void save({ theme: v });
                    }}
                    options={[
                      { value: 'light', label: t('settingsThemeLight') },
                      { value: 'dark', label: t('settingsThemeDark') },
                    ]}
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] p-4 shadow-xs">
              <ThemeCardPicker />
            </div>
          </div>
        )}

        {activeTab === 'storage' && (
          <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs">
              <div className="rounded-t-xl bg-[var(--gd-surface-elevated)] px-4 py-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
                  {t('settingsSectionStorage')}
                </h2>
              </div>
              <div>
                <SettingsField title={t('settingsAutoResume')}>
                  <div className="gd-settings-toggle-row">
                    <p className="gd-settings-row-hint">{t('settingsAutoResumeHint')}</p>
                    <SettingsToggle
                      checked={autoResume}
                      label={t('settingsAutoResume')}
                      onChange={(v) => {
                        setAutoResume(v);
                        void save({ autoResumeTransfers: v });
                      }}
                    />
                  </div>
                </SettingsField>
                {(() => {
                  const { options: concurrentOptions, dynamicMax } = buildConcurrentTransferOptions({
                    enabledBotCount,
                    currentValue: maxConcurrent,
                  });
                  return (
                    <SettingsField
                      title={t('settingsConcurrent')}
                      hint={
                        enabledBotCount > 5
                          ? t('settingsConcurrentBotHint', { max: dynamicMax, bots: enabledBotCount })
                          : undefined
                      }
                    >
                      <SettingsSelect
                        value={String(maxConcurrent)}
                        onChange={(v) => {
                          const n = Number(v);
                          setMaxConcurrent(n);
                          void save({ maxConcurrentTransfers: n });
                        }}
                        options={concurrentOptions}
                      />
                    </SettingsField>
                  );
                })()}
                <SettingsField title={t('settingsCache')} hint={t('settingsCacheHint')}>
                  <SettingsSelect
                    value={String(cacheGb)}
                    onChange={(v) => {
                      const n = Number(v);
                      setCacheGb(n);
                      void save({ cacheLimitGb: n });
                    }}
                    options={[1, 2, 5, 10].map((n) => ({ value: String(n), label: `${n} GB` }))}
                  />
                </SettingsField>
                <SettingsField title={t('settingsSaveAs')} hint={t('settingsSaveAsHint')}>
                  <div className="gd-settings-path-row">
                    <div className="gd-settings-path-field">{saveAsDir}</div>
                    <TooltipButton
                      type="button"
                      className="gd-settings-path-btn"
                      tooltip={t('settingsSaveAsChoose')}
                      onClick={() => void pickSaveAsDir()}
                      aria-label={t('settingsSaveAsChoose')}
                    >
                      <IconFolder className="h-5 w-5" />
                    </TooltipButton>
                  </div>
                </SettingsField>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs">
              <div className="rounded-t-xl bg-[var(--gd-surface-elevated)] px-4 py-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
                  {t('settingsSectionSync')}
                </h2>
              </div>
              <div>
                <SettingsField title={t('syncFolder')}>
                  <div className="gd-settings-path-row">
                    <div className="gd-settings-path-field">{syncFolder || t('syncFolderNone')}</div>
                    <TooltipButton
                      type="button"
                      className="gd-settings-path-btn"
                      tooltip={t('syncFolderChoose')}
                      onClick={() => void pickSyncFolder()}
                      aria-label={t('syncFolderChoose')}
                    >
                      <IconFolder className="h-5 w-5" />
                    </TooltipButton>
                  </div>
                </SettingsField>

                <SettingsField title={t('syncMode')}>
                  <SettingsSelect
                    value={syncMode}
                    onChange={(v) => {
                      setSyncMode(v);
                      void saveSyncConfig({ syncMode: v });
                    }}
                    options={[
                      { value: 'upload-only', label: t('syncModeUploadOnly') },
                      { value: 'two-way', label: t('syncModeTwoWay') },
                    ]}
                  />
                </SettingsField>

                <SettingsField title={t('syncEnabled')}>
                  <div className="gd-settings-toggle-row">
                    <p className="gd-settings-row-hint">{t('syncEnabledHint')}</p>
                    <SettingsToggle
                      checked={syncEnabled}
                      label={t('syncEnabled')}
                      onChange={(v) => void handleSyncToggle(v)}
                    />
                  </div>
                </SettingsField>

                <SettingsField title={t('syncVaultFolder')}>
                  <input
                    type="text"
                    className="gd-settings-path-field px-3 py-2 w-full border border-[var(--gd-border)] rounded-lg bg-[var(--gd-bg)] text-[var(--gd-text)] opacity-75 cursor-not-allowed"
                    style={{ minHeight: '38px' }}
                    value={syncVaultFolder}
                    readOnly
                  />
                </SettingsField>
              </div>
            </div>
          </div>
          <UploadBoostSettings />

          <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs">
            <div className="flex items-center justify-between gap-3 rounded-t-xl bg-[var(--gd-surface-elevated)] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                {tvencStatus.unlocked ? (
                  <svg className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                  </svg>
                ) : (
                  <svg className="h-4 w-4 shrink-0 text-[var(--gd-text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                )}
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
                  {t('tvencSettingsTitle')}
                </h2>
              </div>
              <button
                type="button"
                onClick={async () => {
                  if (tvencStatus.unlocked) {
                    const res = await window.televault?.tvenc?.lockSession?.();
                    if (res?.ok && res.status) {
                      applyTvencStatus(res.status, tvencStatus.policy);
                      showToast(t('tvencSettingsLockedToast'));
                    }
                  } else {
                    setTvencDialogMode('unlockSession');
                  }
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  tvencStatus.unlocked
                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                    : 'border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text-secondary)] hover:border-[var(--primary-soft-border)] hover:bg-[var(--primary-soft)] hover:text-[var(--gd-primary)]'
                }`}
              >
                {tvencStatus.unlocked ? (
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                  </svg>
                ) : (
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                )}
                <span>{tvencStatus.unlocked ? t('tvencSettingsBadgeUnlocked') : t('tvencSettingsBadgeLocked')}</span>
              </button>
            </div>
            <div>
              <div className={`mx-4 mt-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                tvencStatus.unlocked
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : 'border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
              }`}>
                {tvencStatus.unlocked ? (
                  <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                  </svg>
                ) : (
                  <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                )}
                <span>
                  {tvencStatus.unlocked ? t('tvencSettingsStatusDescUnlocked') : t('tvencSettingsStatusDescLocked')}
                </span>
              </div>
              <SettingsField title={t('tvencAutoLockLabel')} hint={tvencStatus.policy === 'never' ? (tvencStatus.safeStorageAvailable ? t('tvencAutoLockHintKeychain') : t('tvencSafeStorageUnavailableWarning')) : t('tvencAutoLockHintRam')}>
                <SettingsSelect
                  value={tvencStatus.policy}
                  onChange={async (v) => {
                    const res = await window.televault?.tvenc?.setAutoLockPolicy?.(v);
                    if (res?.ok && res.status) {
                      applyTvencStatus(res.status, v);
                    }
                  }}
                  options={[
                    { value: 'immediate', label: t('tvencAutoLockImmediate') },
                    { value: 'after_1m', label: t('tvencAutoLock1m') },
                    { value: 'after_5m', label: t('tvencAutoLock5m') },
                    { value: 'after_15m', label: t('tvencAutoLock15m') },
                    { value: 'after_30m', label: t('tvencAutoLock30m') },
                    { value: 'never', label: t('tvencAutoLockNever') },
                  ]}
                />
              </SettingsField>
              <SettingsField title={t('tvencPassphraseLabel')} hint={t('tvencSettingsHint')}>
                <div className="flex flex-wrap items-center gap-2">
                  {tvencStatus.unlocked ? (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await window.televault?.tvenc?.lockSession?.();
                        if (res?.ok && res.status) {
                          applyTvencStatus(res.status, tvencStatus.policy);
                          showToast(t('tvencSettingsLockedToast'));
                        }
                      }}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3.5 text-xs font-medium text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)]"
                    >
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                      </svg>
                      <span>{t('tvencSettingsLockNowBtn')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setTvencDialogMode('unlockSession')}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[var(--primary-soft-border)] bg-[var(--primary-soft)] px-3.5 text-xs font-semibold text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary)]/15"
                    >
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                      </svg>
                      <span>{t('tvencSettingsUnlockBtn')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTvencDialogMode(tvencStatus.unlocked || tvencStatus.hasSavedPassphrase ? 'update' : 'setup')}
                    className="inline-flex h-9 items-center justify-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3.5 text-xs font-medium text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)]"
                  >
                    {tvencStatus.unlocked || tvencStatus.hasSavedPassphrase
                      ? t('tvencSettingsUpdateBtn')
                      : t('tvencSettingsConfigureBtn')}
                  </button>
                  {tvencStatus.hasSavedPassphrase && (
                    <button
                      type="button"
                      onClick={async () => {
                        await confirm(t('tvencSettingsForgetConfirm'), {
                          title: t('tvencSettingsForgetBtn'),
                          confirmLabel: t('tvencSettingsForgetBtn'),
                          variant: 'danger',
                          onConfirm: async () => {
                            const res = await window.televault?.tvenc?.lockDevice?.();
                            if (res?.ok && res.status) {
                              applyTvencStatus(res.status, tvencStatus.policy);
                              showToast(t('tvencSettingsForgotToast'));
                            }
                          },
                        });
                      }}
                      className="inline-flex h-9 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 text-xs font-semibold text-red-600 transition-colors hover:bg-red-500/20 dark:text-red-400"
                    >
                      {t('tvencSettingsForgetBtn')}
                    </button>
                  )}
                </div>
              </SettingsField>
            </div>
          </div>

          {tvencDialogMode && (
            <VaultPassphraseDialog
              mode={tvencDialogMode}
              initialPolicy={tvencStatus.policy}
              onSuccess={(res) => {
                const wasUnlockSession = tvencDialogMode === 'unlockSession';
                setTvencDialogMode(null);
                if (res?.status) {
                  applyTvencStatus(res.status, tvencStatus.policy);
                }
                showToast(wasUnlockSession ? t('tvencSettingsUnlockedToast') : t('tvencSettingsSavedToast'));
              }}
              onCancel={() => setTvencDialogMode(null)}
            />
          )}
          </div>
        )}

        {activeTab === 'backup' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden">
              <div className="bg-[var(--gd-surface-elevated)] px-4 py-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
                  {t('settingsSectionBackup')}
                </h2>
              </div>
              <div className="p-4 space-y-3">
                <p className="text-xs text-[var(--gd-text-secondary)]">
                  {t('settingsBackupHint')}
                </p>
                <div className="flex flex-col gap-3">
                  <label className="flex items-start gap-2 text-sm text-[var(--gd-text)]">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={include_sessions}
                      onChange={(e) => setIncludeSessions(e.target.checked)}
                      disabled={backup_busy}
                    />
                    <span>
                      <span className="font-medium">{t('settingsBackupIncludeSessions')}</span>
                      <span className="mt-1 block text-xs text-[var(--gd-text-secondary)]">
                        {t('settingsBackupIncludeSessionsHint')}
                      </span>
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="h-9 inline-flex items-center justify-center whitespace-nowrap rounded-xl border border-[var(--gd-border)] px-3.5 text-xs font-semibold text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-50 cursor-pointer transition-colors"
                      onClick={() => void handleExportBackup()}
                      disabled={backup_busy}
                    >
                      {exportingBackup ? t('settingsBackupExporting') : t('settingsBackupExport')}
                    </button>
                    <button
                      type="button"
                      className="h-9 inline-flex items-center justify-center whitespace-nowrap rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/20 disabled:opacity-50 cursor-pointer transition-colors"
                      onClick={() => void handleImportBackup()}
                      disabled={backup_busy}
                    >
                      {t('settingsBackupImport')}
                    </button>
                  </div>
                  {(() => {
                    const formattedProgress = formatBackupExportProgress(exportProgress, t);
                    if (!formattedProgress) return null;
                    return (
                      <div className="rounded-xl border border-[var(--gd-primary)]/25 bg-[var(--gd-primary-light)]/45 px-3.5 py-2.5 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <svg
                            className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--gd-primary)]"
                            viewBox="0 0 24 24"
                            fill="none"
                            aria-hidden="true"
                          >
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                            <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
                          </svg>
                          <span className="flex-1 min-w-0 truncate text-xs font-medium text-[var(--gd-primary)]">
                            {formattedProgress.label}
                          </span>
                          <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--gd-primary)]">
                            {formattedProgress.percent}%
                          </span>
                        </div>
                        <div
                          className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gd-surface-elevated)]"
                          role="progressbar"
                          aria-valuenow={formattedProgress.percent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className="h-full rounded-full bg-[var(--gd-primary)] transition-[width] duration-200"
                            style={{ width: `${formattedProgress.percent}%` }}
                          />
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden">
              <div className="bg-[var(--gd-surface-elevated)] px-4 py-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
                  {t('updateModalTitle')}
                </h2>
              </div>
              <div className="p-4">
                <UpdateChecker
                  currentVersion={appVersion}
                  onOpenUpdateModal={onOpenUpdateModal}
                  autoCheckEnabled={autoCheckUpdate}
                  onToggleAutoCheck={(val) => {
                    setAutoCheckUpdate(val);
                    localStorage.setItem('televault_auto_check_update', val ? 'true' : 'false');
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'account' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden">
              <div className="bg-[var(--gd-surface-elevated)] px-4 py-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
                  {t('settingsSectionAccount')}
                </h2>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="gd-account-avatar shrink-0">
                    {account?.name ? account.name.charAt(0).toUpperCase() : 'U'}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate font-medium text-sm text-[var(--gd-text)]"
                      onMouseEnter={handleConditionalTitle(account?.name || t('defaultUserName'))}
                    >
                      {account?.name || t('defaultUserName')}
                    </div>
                    {accountUsername && (
                      <div
                        className="truncate text-xs font-medium text-[var(--gd-primary)] mt-0.5"
                        onMouseEnter={handleConditionalTitle(accountUsername)}
                      >
                        {accountUsername}
                      </div>
                    )}
                    {account?.phone && (
                      <div className="truncate text-xs text-[var(--gd-text-secondary)] mt-0.5">
                        {account.phone}
                      </div>
                    )}
                    {account?.restrictionReason && (
                      <div className="truncate text-xs text-amber-500 mt-0.5">
                        {t('telegramRestricted')}: {account.restrictionReason}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    className="h-9 inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-red-600 dark:text-red-400 border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 rounded-xl transition-colors cursor-pointer shrink-0"
                    onClick={() => void handleSignOutTelegram()}
                  >
                    <IconLogout className="h-4 w-4" />
                    <span>{t('signOutTelegram')}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden">
              <div className="bg-[var(--gd-surface-elevated)] px-4 py-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
                  {t('contactAdminHeading')}
                </h2>
              </div>
              <div className="p-4">
                <AdminContactLinks />
              </div>
            </div>
          </div>
        )}
      </div>

      {showInitialSyncDialog && (
        <InitialSyncDialog
          localCount={initialSyncStats.localCount}
          remoteCount={initialSyncStats.remoteCount}
          onChoose={handleInitialSyncChoose}
          onCancel={() => setShowInitialSyncDialog(false)}
        />
      )}
    </div>
  );
}
