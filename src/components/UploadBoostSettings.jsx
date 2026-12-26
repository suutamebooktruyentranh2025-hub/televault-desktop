import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';
import { useDialog } from '../context/DialogContext';
import { SettingsSelect } from './SettingsSelect';
import { TooltipButton } from './TooltipButton';
import { IconChevronDown, IconRefresh, IconTrash } from './DriveIcons';
import { formatSize } from '../utils/format';
import { formatTelegramUsername } from '../utils/accountDisplay';
import { formatBotLastError } from '../utils/botErrorDisplay';

const boostApi = window.televault?.uploadBoost;

function ToggleSwitch({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-hidden focus:ring-2 focus:ring-[var(--gd-primary)]/40 focus:ring-offset-1 disabled:opacity-50 ${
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

export function UploadBoostSettings() {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { confirm } = useDialog();

  const [state, setState] = useState(null);
  const [rotating, setRotating] = useState(false);
  const [botToken, setBotToken] = useState('');
  const [botName, setBotName] = useState('');
  const [addingBot, setAddingBot] = useState(false);
  const [testingBotId, setTestingBotId] = useState(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideTouched, setGuideTouched] = useState(false);

  const loadState = useCallback(async () => {
    if (!boostApi?.getState) return;
    const res = await boostApi.getState();
    if (res?.ok) setState(res);
  }, []);

  useEffect(() => {
    void loadState();
    const unsub = boostApi?.onChanged?.(() => {
      void loadState();
    });
    return () => unsub?.();
  }, [loadState]);

  const updateConfig = async (partial) => {
    if (!boostApi?.setConfig) return;
    const res = await boostApi.setConfig(partial);
    if (res?.ok) setState(res);
  };

  const handleRotateNow = async () => {
    if (rotating || !boostApi?.rotateNow) return;
    setRotating(true);
    try {
      const res = await boostApi.rotateNow();
      if (res?.ok) {
        showToast(t('uploadBoostRotateSuccess'));
      } else if (res?.reason === 'no_shared_target') {
        showToast(t('uploadBoostRotateNoTarget'), { variant: 'error' });
      } else {
        showToast(t('uploadBoostRotateNoEligible'), { variant: 'error' });
      }
      await loadState();
    } finally {
      setRotating(false);
    }
  };

  const handleClearCooldown = async (accountId) => {
    if (!boostApi?.clearAccountCooldown) return;
    const res = await boostApi.clearAccountCooldown(accountId);
    if (res?.ok) setState(res);
  };

  const handleAddBot = async (e) => {
    e.preventDefault();
    if (addingBot || !botToken.trim() || !boostApi?.addBot) return;
    setAddingBot(true);
    try {
      const res = await boostApi.addBot(botToken.trim(), botName.trim());
      if (res?.ok) {
        setBotToken('');
        setBotName('');
        if (res.state?.ok) setState(res.state);
        showToast(t('uploadBoostBotAdded'));
      } else {
        const errMsg = String(res?.error || '').toLowerCase();
        if (errMsg.includes('invalid')) {
          showToast(t('uploadBoostBotInvalidToken'), { variant: 'error' });
        } else if (errMsg.includes('already exists')) {
          showToast(t('uploadBoostBotDuplicateToken'), { variant: 'error' });
        } else {
          showToast(res?.error || t('errorGeneric'), { variant: 'error' });
        }
      }
    } finally {
      setAddingBot(false);
    }
  };

  const handleToggleBot = async (botId, enabled) => {
    if (!boostApi?.toggleBot) return;
    const res = await boostApi.toggleBot(botId, enabled);
    if (res?.ok && res.state?.ok) setState(res.state);
  };

  const handleRemoveBot = async (botId) => {
    if (!boostApi?.removeBot) return;
    await confirm(t('uploadBoostBotDeleteConfirm'), {
      title: t('confirmTitle'),
      confirmLabel: t('deleteConfirmAction'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        const res = await boostApi.removeBot(botId);
        if (res?.ok && res.state?.ok) setState(res.state);
      },
    });
  };

  const handleTestBot = async (botId) => {
    if (testingBotId || !boostApi?.testBot) return;
    setTestingBotId(botId);
    try {
      const res = await boostApi.testBot(botId, state?.activeTargetChatId ?? null);
      if (res?.state?.ok) setState(res.state);
      if (res?.ok) {
        const uname = res.username || 'bot';
        if (res.canPost === true) {
          showToast(t('uploadBoostBotTestOkWrite', { username: uname }));
        } else if (res.canPost === false) {
          showToast(t('uploadBoostBotTestOkNoWrite', { username: uname }), { variant: 'error' });
        } else {
          showToast(t('uploadBoostBotTestOk', { username: uname }));
        }
      } else {
        showToast(t('uploadBoostBotTestFailed', { error: res?.error || t('errorGeneric') }), { variant: 'error' });
      }
    } finally {
      setTestingBotId(null);
    }
  };

  if (!boostApi || !state) return null;

  const { config, health, rotation, botsEnabled, bots = [] } = state;
  const accounts = rotation?.accounts || [];
  const isGuideExpanded = guideTouched ? guideOpen : bots.length === 0;

  const botStatusLabel = (bot) => {
    if (bot.status === 'ready') return t('uploadBoostBotStatusReady');
    if (bot.status === 'starting') return t('uploadBoostBotStatusStarting');
    if (bot.status === 'cooldown') return t('uploadBoostBotStatusCooldown', { sec: bot.cooldownRemainingSec || 0 });
    if (bot.status === 'error') return t('uploadBoostBotStatusError');
    if (bot.status === 'disabled') return t('uploadBoostBotStatusDisabled');
    return t('uploadBoostBotStatusStopped');
  };

  return (
    <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden">
      <div className="bg-[var(--gd-surface-elevated)] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--gd-text)]">
            {t('uploadBoostSectionTitle')}
          </h2>
          <p className="text-xs text-[var(--gd-text-secondary)] mt-0.5">
            {t('uploadBoostSectionHint')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span
            className={`inline-flex items-center rounded-lg px-2.5 py-1 font-semibold ${
              health?.degraded
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {health?.cooldownRemainingSec > 0
              ? t('uploadBoostStatusCooldown', { sec: health.cooldownRemainingSec })
              : health?.degraded
              ? t('uploadBoostStatusDegraded')
              : t('uploadBoostStatusNormal')}
          </span>
          <span className="inline-flex items-center rounded-lg bg-[var(--gd-bg)] border border-[var(--gd-border)] px-2.5 py-1 text-[var(--gd-text-secondary)]">
            {t('uploadBoostConcurrencyBadge', { n: health?.recommendedConcurrency ?? 1 })}
          </span>
          <span className="inline-flex items-center rounded-lg bg-[var(--gd-bg)] border border-[var(--gd-border)] px-2.5 py-1 text-[var(--gd-text-secondary)]">
            {t('uploadBoostUploaded24h', { size: formatSize(health?.rollingBytes24h || 0) })}
          </span>
        </div>
      </div>

      <div className="divide-y divide-[var(--gd-border)]">
        {/* Section 1: Smart Pacing & Cooldown (Hướng 3) */}
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-[var(--gd-text)]">
              {t('uploadBoostSmartPacingTitle')}
            </div>
            <p className="text-xs text-[var(--gd-text-secondary)] mt-0.5">
              {t('uploadBoostSmartPacingHint')}
            </p>
          </div>
          <ToggleSwitch
            checked={Boolean(config?.smartPacingEnabled)}
            label={t('uploadBoostSmartPacingTitle')}
            onChange={(v) => void updateConfig({ smartPacingEnabled: v })}
          />
        </div>

        {/* Section 2: Auto-Rotate User Accounts (Hướng 2) */}
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-[var(--gd-text)]">
                {t('uploadBoostAutoRotateTitle')}
              </div>
              <p className="text-xs text-[var(--gd-text-secondary)] mt-0.5">
                {t('uploadBoostAutoRotateHint')}
              </p>
            </div>
            <ToggleSwitch
              checked={Boolean(config?.autoRotateEnabled)}
              label={t('uploadBoostAutoRotateTitle')}
              onChange={(v) => void updateConfig({ autoRotateEnabled: v })}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--gd-text-secondary)]">
                {t('uploadBoostDailyBudget')}
              </div>
              <SettingsSelect
                value={String(config?.dailyBudgetGb ?? 150)}
                onChange={(v) => void updateConfig({ dailyBudgetGb: Number(v) })}
                options={[
                  { value: '50', label: '50 GB' },
                  { value: '100', label: '100 GB' },
                  { value: '150', label: '150 GB' },
                  { value: '200', label: '200 GB' },
                  { value: '300', label: '300 GB' },
                  { value: '0', label: t('uploadBoostDailyBudgetUnlimited') },
                ]}
              />
            </div>

            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--gd-text-secondary)]">
                {t('uploadBoostSlowThreshold')}
              </div>
              <SettingsSelect
                value={String(config?.slowSpeedKbps ?? 250)}
                onChange={(v) => void updateConfig({ slowSpeedKbps: Number(v) })}
                options={[
                  { value: '150', label: '150 KB/s' },
                  { value: '250', label: '250 KB/s' },
                  { value: '500', label: '500 KB/s' },
                ]}
              />
            </div>

            <div className="space-y-1">
              <div className="text-xs font-medium text-[var(--gd-text-secondary)]">
                {t('uploadBoostCooldownDuration')}
              </div>
              <SettingsSelect
                value={String(config?.cooldownMinutes ?? 180)}
                onChange={(v) => void updateConfig({ cooldownMinutes: Number(v) })}
                options={[
                  { value: '60', label: t('uploadBoostHours', { n: 1 }) },
                  { value: '180', label: t('uploadBoostHours', { n: 3 }) },
                  { value: '360', label: t('uploadBoostHours', { n: 6 }) },
                  { value: '720', label: t('uploadBoostHours', { n: 12 }) },
                ]}
              />
            </div>
          </div>

          {accounts.length > 0 && (
            <div className="rounded-lg border border-[var(--gd-border)] bg-[var(--gd-bg)] divide-y divide-[var(--gd-border)]">
              {accounts.map((acc) => {
                const uname = formatTelegramUsername(acc.username);
                return (
                  <div key={acc.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-medium text-[var(--gd-text)] truncate">{acc.name || t('defaultUserName')}</span>
                      {uname && <span className="text-[var(--gd-text-secondary)] truncate">{uname}</span>}
                      {acc.isActive && (
                        <span className="rounded-md bg-[var(--gd-primary-light)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--gd-primary)]">
                          {t('uploadBoostAccountActive')}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[var(--gd-text-secondary)]">{formatSize(acc.bytes24h || 0)}</span>
                      {acc.cooldownRemainingSec > 0 ? (
                        <>
                          <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                            {t('uploadBoostStatusCooldown', { sec: acc.cooldownRemainingSec })}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleClearCooldown(acc.id)}
                            className="rounded-md px-2 py-0.5 text-[11px] font-medium text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer"
                          >
                            {t('uploadBoostClearCooldown')}
                          </button>
                        </>
                      ) : acc.overBudget ? (
                        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                          {t('uploadBoostAccountOverBudget')}
                        </span>
                      ) : rotation?.targetChatId && !acc.canWriteTarget ? (
                        <span className="rounded-md bg-zinc-500/15 px-1.5 py-0.5 text-[10px] text-[var(--gd-text-secondary)]">
                          {t('uploadBoostAccountNoWrite')}
                        </span>
                      ) : (
                        <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          {t('uploadBoostAccountReady')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {accounts.length > 1 && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={rotating}
                onClick={() => void handleRotateNow()}
                className="h-9 inline-flex items-center gap-1.5 rounded-xl border border-[var(--gd-border)] px-3.5 text-xs font-semibold text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <IconRefresh className={`h-3.5 w-3.5 ${rotating ? 'animate-spin' : ''}`} />
                <span>{rotating ? t('uploadBoostRotating') : t('uploadBoostRotateNow')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Section 3: Multi-Bot Upload Pool (Hướng 1) */}
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-[var(--gd-text)]">
                {t('uploadBoostBotPoolTitle')}
              </div>
              <p className="text-xs text-[var(--gd-text-secondary)] mt-0.5">
                {t('uploadBoostBotPoolHint')}
              </p>
            </div>
            <ToggleSwitch
              checked={Boolean(botsEnabled)}
              label={t('uploadBoostBotPoolToggle')}
              onChange={(v) => void updateConfig({ botsEnabled: v })}
            />
          </div>

          <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] overflow-hidden">
            <button
              type="button"
              onClick={() => {
                setGuideTouched(true);
                setGuideOpen(!isGuideExpanded);
              }}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer"
            >
              <span>{t('uploadBoostBotGuideToggle')}</span>
              <IconChevronDown className={`h-4 w-4 shrink-0 transition-transform ${isGuideExpanded ? 'rotate-180' : ''}`} />
            </button>
            {isGuideExpanded && (
              <div className="border-t border-[var(--gd-border)] px-3.5 py-3 space-y-2.5 text-xs">
                <ol className="space-y-2">
                  <li>
                    <div className="font-semibold text-[var(--gd-text)]">{t('uploadBoostBotGuideStep1Title')}</div>
                    <p className="text-[var(--gd-text-secondary)] leading-relaxed mt-0.5">{t('uploadBoostBotGuideStep1Body')}</p>
                  </li>
                  <li>
                    <div className="font-semibold text-[var(--gd-text)]">{t('uploadBoostBotGuideStep2Title')}</div>
                    <p className="text-[var(--gd-text-secondary)] leading-relaxed mt-0.5">{t('uploadBoostBotGuideStep2Body')}</p>
                  </li>
                  <li>
                    <div className="font-semibold text-[var(--gd-text)]">{t('uploadBoostBotGuideStep3Title')}</div>
                    <p className="text-[var(--gd-text-secondary)] leading-relaxed mt-0.5">{t('uploadBoostBotGuideStep3Body')}</p>
                  </li>
                  <li>
                    <div className="font-semibold text-[var(--gd-text)]">{t('uploadBoostBotGuideStep4Title')}</div>
                    <p className="text-[var(--gd-text-secondary)] leading-relaxed mt-0.5">{t('uploadBoostBotGuideStep4Body')}</p>
                  </li>
                </ol>
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/20 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                  {t('uploadBoostBotGuideNote')}
                </div>
              </div>
            )}
          </div>

          <form onSubmit={(e) => void handleAddBot(e)} className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder={t('uploadBoostBotTokenPlaceholder')}
              autoComplete="off"
              className="h-9 flex-1 min-w-[220px] rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)] focus:border-[var(--gd-primary)] focus:ring-[3px] focus:ring-[var(--gd-primary-light)] focus:outline-none"
            />
            <input
              type="text"
              value={botName}
              onChange={(e) => setBotName(e.target.value)}
              placeholder={t('uploadBoostBotNamePlaceholder')}
              className="h-9 w-40 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)] focus:border-[var(--gd-primary)] focus:ring-[3px] focus:ring-[var(--gd-primary-light)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={addingBot || !botToken.trim()}
              className="h-9 rounded-xl bg-[var(--gd-primary)] px-4 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
            >
              {t('uploadBoostAddBot')}
            </button>
          </form>

          {bots.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--gd-border)] px-3 py-3 text-xs text-[var(--gd-text-secondary)]">
              {t('uploadBoostBotEmpty')}
            </div>
          ) : (
            <div className="rounded-lg border border-[var(--gd-border)] bg-[var(--gd-bg)] divide-y divide-[var(--gd-border)]">
              {bots.map((bot) => {
                const uname = formatTelegramUsername(bot.username);
                const isTesting = testingBotId === bot.id;
                return (
                  <div key={bot.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <ToggleSwitch
                        checked={Boolean(bot.enabled)}
                        label={bot.name || uname || bot.maskedToken}
                        onChange={(v) => void handleToggleBot(bot.id, v)}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-[var(--gd-text)] truncate">
                            {bot.name || uname || bot.maskedToken}
                          </span>
                          {uname && (
                            <span className="text-[var(--gd-primary)] font-medium truncate">{uname}</span>
                          )}
                          <span className="font-mono text-[11px] text-[var(--gd-text-secondary)]">
                            {bot.maskedToken}
                          </span>
                        </div>
                        {bot.lastError && (
                          <div
                            className="text-[11px] text-red-500 leading-snug mt-0.5 break-words"
                            title={bot.lastError}
                          >
                            {formatBotLastError(bot.lastError, t)}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[var(--gd-text-secondary)]">
                        {formatSize(bot.uploadedBytes24h || 0)}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          bot.status === 'ready'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : bot.status === 'cooldown'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            : bot.status === 'error'
                            ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                            : 'bg-zinc-500/15 text-[var(--gd-text-secondary)]'
                        }`}
                      >
                        {botStatusLabel(bot)}
                      </span>
                      <button
                        type="button"
                        disabled={isTesting}
                        onClick={() => void handleTestBot(bot.id)}
                        className="h-7 rounded-lg border border-[var(--gd-border)] px-2.5 text-[11px] font-medium text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {isTesting ? t('uploadBoostBotTesting') : t('uploadBoostBotTest')}
                      </button>
                      <TooltipButton
                        type="button"
                        tooltip={t('uploadBoostBotDelete')}
                        onClick={() => void handleRemoveBot(bot.id)}
                        className="rounded-lg p-1.5 text-[var(--gd-text-secondary)] hover:bg-red-500/10 hover:text-red-500 transition-colors cursor-pointer"
                      >
                        <IconTrash className="h-3.5 w-3.5" />
                      </TooltipButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
