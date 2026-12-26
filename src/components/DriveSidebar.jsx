import { useEffect, useRef, useState } from 'react';
import { TooltipButton } from './TooltipButton';
import { useI18n } from '../context/I18nContext';
import { useDialog } from '../context/DialogContext';
import {
  IconAdd,
  IconChevronDown,
  IconDashboard,
  IconDriveLogo,
  IconGDriveLogo,
  IconHome,
  IconNewFolder,
  IconSettings,
  IconTrash,
  IconTransfer,
  IconUploadFolder,
  IconRefresh,
  IconLogout,
  IconUploadFile,
  IconEye,
  IconEyeOff,
  IconHelp,
} from './DriveIcons';
import { VaultAvatar } from './VaultAvatar';
import { formatWaitTime } from '../utils/format';
import { formatTelegramUsername, getSidebarAccountSubtitle } from '../utils/accountDisplay';
import { shouldConfirmAccountSwitch } from '../utils/accountSwitch';
import { DriveSyncIndicator } from './DriveSyncIndicator';
import { DEFAULT_TRASH_FOLDER, isTrashPath } from '../constants/vaultConstants';

export function DriveSidebar({
  section,
  currentFolder,
  trashFolder,
  onNavigate,
  onSectionChange,
  onNewFolder,
  onUploadFiles,
  onUploadFolder,
  newButtonDisabled = false,
  newButtonTooltip = null,
  ownedVaults = [],
  activeOwnedVaultId,
  syncTargetChatId = null,
  onSwitchOwnedVault,
  onCreateOwnedVault,
  creatingOwnedVault = false,
  onOpenVaultGuide,
  onRefreshVaults,
  sharedVaults = [],
  hiddenSharedVaults = [],
  activeSharedVaultId,
  onSharedVaultSelect,
  onDiscoverSharedVaults,
  onHideSharedVault,
  onUnhideSharedVault,
  onUnhideAllSharedVaults,
  accounts = [],
  activeAccountId,
  onSwitchAccount,
  onAddAccount,
  onSignOut,
  floodWaitSec = 0,
  syncStatus,
}) {
  const { t, locale } = useI18n();
  const { confirm } = useDialog();
  const trash_root = trashFolder || DEFAULT_TRASH_FOLDER;
  const isTrash = section === 'vault' && isTrashPath(currentFolder, trash_root);
  const [newOpen, setNewOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [myVaultExpanded, setMyVaultExpanded] = useState(() => {
    try {
      return localStorage.getItem('televault_sidebar_my_vault_expanded') !== 'false';
    } catch {
      return true;
    }
  });
  const toggleMyVaultExpanded = () => {
    setMyVaultExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('televault_sidebar_my_vault_expanded', next ? 'true' : 'false');
      } catch {}
      return next;
    });
  };
  const newRef = useRef(null);
  const accountRef = useRef(null);

  useEffect(() => {
    if (newButtonDisabled && newOpen) {
      setNewOpen(false);
    }
  }, [newButtonDisabled, newOpen]);

  useEffect(() => {
    if (hiddenSharedVaults.length === 0 && hiddenOpen) {
      setHiddenOpen(false);
    }
  }, [hiddenSharedVaults.length, hiddenOpen]);

  useEffect(() => {
    function close(e) {
      if (newOpen && newRef.current && !newRef.current.contains(e.target)) setNewOpen(false);
      if (accountOpen && accountRef.current && !accountRef.current.contains(e.target)) setAccountOpen(false);
    }
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        if (newOpen) setNewOpen(false);
        if (accountOpen) setAccountOpen(false);
      }
    }
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [newOpen, accountOpen]);

  const activeAccount = accounts.find(a => a.id === activeAccountId) || { name: t('defaultUserName'), phone: '' };
  const subtitle = getSidebarAccountSubtitle({
    account: activeAccount,
    floodWaitSec,
    formatWait: formatWaitTime,
    t,
    locale,
  });
  const handleConditionalTitle = (text) => (e) => {
    const el = e.currentTarget;
    el.title = el.scrollWidth > el.clientWidth ? text : '';
  };

  return (
    <aside className="relative z-20 flex h-full min-h-0 w-[256px] shrink-0 flex-col bg-[var(--gd-bg)] py-2 pl-2">
      <div className="mb-3 flex items-center gap-2 px-3 py-2">
        <IconDriveLogo className="h-8 w-8 shrink-0" />
        <span className="text-[22px] font-normal text-[var(--gd-text)]">{t('appName')}</span>
        <DriveSyncIndicator
          syncStatus={syncStatus}
          onNavigateSection={onSectionChange}
          align="left"
        />
      </div>

        <div ref={newRef} className="relative mb-4 px-2 group/newbtn">
          <button
            type="button"
            disabled={newButtonDisabled}
            aria-expanded={newOpen}
            onClick={() => {
              if (!newButtonDisabled) setNewOpen((v) => !v);
            }}
            className={`gd-btn-new flex h-12 w-[min(156px,calc(100%-8px))] items-center gap-3 rounded-2xl px-5 text-sm font-medium transition-shadow ${
              newButtonDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
            }`}
          >
            <IconAdd className="h-6 w-6 text-[var(--gd-primary)]" />
            <span>{t('newButton')}</span>
            <IconChevronDown className={`ml-auto h-4 w-4 text-[var(--gd-text-secondary)] transition-transform duration-150 ${newOpen ? 'rotate-180' : ''}`} />
          </button>
          {newButtonDisabled && newButtonTooltip && (
            <div
              role="tooltip"
              className="pointer-events-none absolute left-2 top-[52px] z-50 hidden group-hover/newbtn:flex max-w-[230px] whitespace-normal rounded-md bg-zinc-900/95 dark:bg-zinc-800/95 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-white shadow-lg border border-white/10 backdrop-blur-xs"
            >
              <span className="absolute -top-1 left-6 h-2 w-2 rotate-45 bg-zinc-900/95 dark:bg-zinc-800/95 border-t border-l border-white/10" />
              <span className="relative z-10">{newButtonTooltip}</span>
            </div>
          )}
          {newOpen && !newButtonDisabled && (
            <div className="gd-menu absolute left-2 top-[52px] z-50 min-w-[220px] py-1">
              <MenuItem
                icon={<IconNewFolder className="h-5 w-5" />}
                label={t('newFolder')}
                onClick={() => {
                  setNewOpen(false);
                  onNewFolder();
                }}
              />
              <div className="my-1 border-t border-[var(--gd-border)]" role="separator" />
              <MenuItem
                icon={<IconUploadFile className="h-5 w-5" />}
                label={t('uploadFile')}
                onClick={() => {
                  setNewOpen(false);
                  onUploadFiles();
                }}
              />
              <MenuItem
                icon={<IconUploadFolder className="h-5 w-5" />}
                label={t('uploadFolder')}
                onClick={() => {
                  setNewOpen(false);
                  onUploadFolder();
                }}
              />
            </div>
          )}
        </div>

      <nav className="flex flex-1 min-h-0 flex-col gap-0.5 overflow-y-auto">
            <div className="group/myvault flex flex-col">
              <div className="relative flex items-center">
                {ownedVaults.length > 1 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0.5 z-10 flex h-5 w-3.5 items-center justify-center text-[var(--gd-text-secondary)]"
                  >
                    <IconChevronDown className={`h-3 w-3 transition-transform duration-150 ${myVaultExpanded ? '' : '-rotate-90'}`} />
                  </span>
                )}
                <NavItem
                  active={section === 'vault' && !isTrash && (ownedVaults.length <= 1 || !myVaultExpanded)}
                  icon={<IconHome className="h-5 w-5" />}
                  label={t('navVault')}
                  onClick={() => (ownedVaults.length > 1 ? toggleMyVaultExpanded() : onNavigate('/'))}
                  ariaExpanded={ownedVaults.length > 1 ? myVaultExpanded : undefined}
                  className="w-full pr-20"
                />
                {(onCreateOwnedVault || onOpenVaultGuide || onRefreshVaults) && (
                  <div className="absolute right-2 flex items-center gap-0.5">
                    {onCreateOwnedVault && (
                      <TooltipButton
                        type="button"
                        disabled={creatingOwnedVault}
                        className="rounded p-1 text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)] disabled:opacity-40 cursor-pointer"
                        tooltip={t('createSharedVaultTooltip')}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCreateOwnedVault();
                        }}
                      >
                        <IconAdd className="h-3.5 w-3.5" />
                      </TooltipButton>
                    )}
                    {onOpenVaultGuide && (
                      <TooltipButton
                        type="button"
                        className="rounded p-1 text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)] cursor-pointer"
                        tooltip={t('sharedVaultGuideTooltip')}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenVaultGuide();
                        }}
                      >
                        <IconHelp className="h-3.5 w-3.5" />
                      </TooltipButton>
                    )}
                    {onRefreshVaults && (
                      <TooltipButton
                        type="button"
                        className="rounded p-1 text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)] cursor-pointer"
                        tooltip={t('refreshList')}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRefreshVaults();
                        }}
                      >
                        <IconRefresh className="h-3.5 w-3.5" />
                      </TooltipButton>
                    )}
                  </div>
                )}
              </div>
              {ownedVaults.length > 1 && myVaultExpanded && (
                <div className="mt-0.5 flex flex-col gap-0.5">
                  {ownedVaults.map((v) => {
                    const isActiveOwned = section === 'vault' && !isTrash && Number(activeOwnedVaultId) === Number(v.chatId);
                    return (
                      <button
                        key={v.chatId}
                        type="button"
                        onClick={() => onSwitchOwnedVault?.(v.chatId)}
                        className={`gd-nav-item flex h-9 w-full min-w-0 items-center gap-2.5 pl-9 pr-3 text-[13px] cursor-pointer ${isActiveOwned ? 'active' : ''}`}
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          <VaultAvatar title={v.title} chatId={v.chatId} photoPath={v.photoPath} size="sm" />
                        </span>
                        <span
                          className="min-w-0 flex-1 truncate text-left"
                          onMouseEnter={handleConditionalTitle(v.title)}
                        >
                          {v.title}
                        </span>
                        {v.isPrimary && (
                          <span className="shrink-0 rounded bg-[var(--gd-primary-light)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gd-primary)]">
                            {t('primaryVaultBadge')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <NavItem
              active={section === 'gdrive'}
              icon={<IconGDriveLogo className="h-5 w-5 shrink-0" />}
              label={t('gdriveSection')}
              onClick={() => onSectionChange('gdrive')}
            />
            <NavItem
              active={section === 'dashboard'}
              icon={<IconDashboard className="h-5 w-5" />}
              label={t('dashboardSection')}
              onClick={() => onSectionChange('dashboard')}
            />
        <NavItem
          active={section === 'transfers'}
          icon={<IconTransfer className="h-5 w-5" />}
          label={t('taskSection')}
          onClick={() => onSectionChange('transfers')}
        />
        <NavItem
          active={section === 'vault' && isTrash}
          icon={<IconTrash className="h-5 w-5" />}
          label={t('navTrash')}
          onClick={() => onNavigate(trashFolder || DEFAULT_TRASH_FOLDER)}
        />
        <NavItem
          active={section === 'settings'}
          icon={<IconSettings className="h-5 w-5" />}
          label={t('navSettings')}
          onClick={() => onSectionChange('settings')}
        />

        {(sharedVaults.length > 0 || hiddenSharedVaults.length > 0) && (
          <>
            <div className="my-2 mx-4 border-t border-[var(--gd-border)]" role="separator" />
            <div className="flex items-center justify-between px-4 py-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--gd-text-secondary)] opacity-70">
                {t('navSharedWithMe')}
              </div>
              {onDiscoverSharedVaults && (
                <TooltipButton
                  type="button"
                  className="rounded p-1 text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)] cursor-pointer"
                  tooltip={t('refreshList')}
                  onClick={onDiscoverSharedVaults}
                >
                  <IconRefresh className="h-3.5 w-3.5" />
                </TooltipButton>
              )}
            </div>
            {sharedVaults.map((vault) => {
              const isActive = section === 'shared-vault' && activeSharedVaultId === vault.chatId;
              const isSyncPrimary = syncTargetChatId != null && Number(vault.chatId) === Number(syncTargetChatId);
              return (
                <div key={vault.chatId} className="group relative flex items-center">
                  <button
                    type="button"
                    onClick={() => onSharedVaultSelect?.(vault.chatId)}
                    className={`gd-nav-item flex h-10 w-full min-w-0 items-center gap-3 px-4 text-sm cursor-pointer ${onHideSharedVault ? 'pr-9' : ''} ${isActive ? 'active' : ''}`}
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <VaultAvatar title={vault.title} chatId={vault.chatId} photoPath={vault.photoPath} size="sm" />
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate text-left"
                      onMouseEnter={handleConditionalTitle(vault.title)}
                    >
                      {vault.title}
                    </span>
                    {isSyncPrimary && (
                      <span className="shrink-0 rounded bg-[var(--gd-primary-light)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gd-primary)]">
                        {t('primaryVaultBadge')}
                      </span>
                    )}
                  </button>
                  {onHideSharedVault && (
                    <TooltipButton
                      type="button"
                      tooltip={t('hideSharedVault')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onHideSharedVault(vault.chatId);
                      }}
                      className="absolute right-2 rounded p-1 text-[var(--gd-text-secondary)] opacity-0 transition-opacity hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)] focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
                    >
                      <IconEyeOff className="h-3.5 w-3.5" />
                    </TooltipButton>
                  )}
                </div>
              );
            })}
            {hiddenSharedVaults.length > 0 && (
              <div className="mt-1">
                <div className="flex items-center justify-between gap-2 px-4 py-1">
                  <button
                    type="button"
                    onClick={() => setHiddenOpen((v) => !v)}
                    className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] transition-colors cursor-pointer"
                  >
                    <IconEyeOff className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{t('hiddenSharedVaultsCount', { n: hiddenSharedVaults.length })}</span>
                    <IconChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${hiddenOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {hiddenOpen && hiddenSharedVaults.length > 1 && onUnhideAllSharedVaults && (
                    <button
                      type="button"
                      onClick={onUnhideAllSharedVaults}
                      className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {t('showAllSharedVaults')}
                    </button>
                  )}
                </div>
                {hiddenOpen && (
                  <div className="flex flex-col gap-0.5">
                    {hiddenSharedVaults.map((vault) => (
                      <div
                        key={vault.chatId}
                        className="flex h-9 items-center gap-3 px-4 pr-2 text-sm text-[var(--gd-text-secondary)] opacity-75 hover:opacity-100"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          <VaultAvatar title={vault.title} chatId={vault.chatId} photoPath={vault.photoPath} size="sm" />
                        </span>
                        <span
                          className="min-w-0 flex-1 truncate text-xs"
                          onMouseEnter={handleConditionalTitle(vault.title)}
                        >
                          {vault.title}
                        </span>
                        {onUnhideSharedVault && (
                          <TooltipButton
                            type="button"
                            tooltip={t('showSharedVault')}
                            onClick={() => onUnhideSharedVault(vault.chatId)}
                            className="shrink-0 rounded p-1 text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-primary)] transition-colors cursor-pointer"
                          >
                            <IconEye className="h-3.5 w-3.5" />
                          </TooltipButton>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </nav>


      
      <div className="mt-auto px-2 pb-4">
        <div ref={accountRef} className="relative">
          <button
            type="button"
            aria-expanded={accountOpen}
            onClick={() => setAccountOpen(!accountOpen)}
            className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-[var(--gd-hover)] transition-colors cursor-pointer"
          >
            <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--gd-primary)] text-white font-medium">
              {activeAccount.name ? activeAccount.name.charAt(0).toUpperCase() : 'U'}
              <span
                className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[var(--gd-bg)] ${
                  floodWaitSec > 0
                    ? 'bg-amber-500 animate-pulse'
                    : activeAccount.restrictionReason
                    ? 'bg-red-500'
                    : 'bg-emerald-500'
                }`}
                title={
                  floodWaitSec > 0
                    ? `${t('telegramRateLimit')} (${formatWaitTime(floodWaitSec, locale !== 'en')})`
                    : activeAccount.restrictionReason
                    ? `${t('telegramRestricted')}: ${activeAccount.restrictionReason}`
                    : t('accountStatusNormal')
                }
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <span
                className="truncate text-sm font-medium text-[var(--gd-text)]"
                onMouseEnter={handleConditionalTitle(activeAccount.name)}
              >
                {activeAccount.name}
              </span>
              <span
                className={`truncate text-[11px] ${
                  subtitle.tone === 'warning'
                    ? 'text-amber-600 dark:text-amber-400 font-semibold'
                    : subtitle.tone === 'danger'
                    ? 'text-red-500 font-semibold'
                    : 'text-[var(--gd-text-secondary)]'
                }`}
                onMouseEnter={handleConditionalTitle(subtitle.text)}
              >
                {subtitle.text}
              </span>
            </div>
            <IconChevronDown className={`h-4 w-4 shrink-0 text-[var(--gd-text-secondary)] transition-transform duration-150 ${accountOpen ? 'rotate-180' : ''}`} />
          </button>
          
          {accountOpen && (
            <div className="absolute bottom-[calc(100%+8px)] left-0 z-50 w-full min-w-[240px] rounded-2xl bg-[var(--gd-surface)] py-2 shadow-lg border border-[var(--gd-border)]">
              <div className="px-4 py-2 border-b border-[var(--gd-border)]">
                <div className="text-[10px] font-semibold text-[var(--gd-text-secondary)] uppercase tracking-wider">
                  {t('accountStatus')}
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      floodWaitSec > 0
                        ? 'bg-amber-500 animate-pulse'
                        : activeAccount.restrictionReason
                        ? 'bg-red-500'
                        : 'bg-emerald-500'
                    }`}
                  />
                  <span className="text-xs font-medium text-[var(--gd-text)] truncate">
                    {floodWaitSec > 0
                      ? t('accountStatusFlood', { n: formatWaitTime(floodWaitSec, locale !== 'en') })
                      : activeAccount.restrictionReason
                      ? t('accountStatusRestricted')
                      : t('accountStatusNormal')}
                  </span>
                </div>
              </div>

              <div className="px-4 pt-2.5 pb-1 text-xs font-semibold text-[var(--gd-text-secondary)] uppercase tracking-wider">
                {t('switchAccount')}
              </div>
              {accounts.map(acc => {
                const accUsername = formatTelegramUsername(acc.username);
                const accDisplayName = acc.name || t('defaultUserName');
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={async () => {
                      setAccountOpen(false);
                      if (!shouldConfirmAccountSwitch(activeAccountId, acc.id)) return;
                      await confirm(t('switchAccountConfirm', { name: accDisplayName }), {
                        title: t('switchAccount'),
                        confirmLabel: t('switchAccount'),
                        busyLabel: t('processing'),
                        variant: 'primary',
                        onConfirm: async () => {
                          await onSwitchAccount(acc.id, accDisplayName);
                        },
                      });
                    }}
                    className="flex w-full min-w-0 items-center gap-3 px-4 py-2 text-left cursor-pointer hover:bg-[var(--gd-hover)]"
                  >
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-200 dark:bg-zinc-700 text-xs font-medium">
                      {acc.name ? acc.name.charAt(0).toUpperCase() : 'U'}
                    </div>
                    <div className="flex flex-col min-w-0 flex-1">
                      <span
                        className={`truncate text-sm ${acc.id === activeAccountId ? 'font-semibold text-[var(--gd-primary)]' : 'text-[var(--gd-text)]'}`}
                        onMouseEnter={handleConditionalTitle(acc.name)}
                      >
                        {acc.name}
                      </span>
                      {accUsername && (
                        <span
                          className="truncate text-[11px] text-[var(--gd-text-secondary)]"
                          onMouseEnter={handleConditionalTitle(accUsername)}
                        >
                          {accUsername}
                        </span>
                      )}
                    </div>
                    {acc.id === activeAccountId && (
                      <div className="h-2 w-2 shrink-0 rounded-full bg-[var(--gd-primary)]" />
                    )}
                  </button>
                );
              })}
              <div className="my-1 border-t border-[var(--gd-border)]" />
              <MenuItem
                icon={<IconAdd className="h-4 w-4" />}
                label={t('addNewAccount')}
                onClick={() => {
                  setAccountOpen(false);
                  onAddAccount();
                }}
              />
              <MenuItem
                icon={<IconLogout className="h-4 w-4 text-red-500" />}
                label={t('signOutDevice')}
                onClick={() => {
                  setAccountOpen(false);
                  onSignOut();
                }}
              />
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

function NavItem({ active, icon, label, onClick, className = '', ariaExpanded }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={ariaExpanded}
      className={`gd-nav-item flex h-10 items-center gap-4 px-4 text-sm cursor-pointer ${active ? 'active' : ''} ${className}`}
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

function MenuItem({ icon, label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-[var(--gd-text)] hover:bg-[var(--gd-hover)] cursor-pointer"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center">{icon}</span>
      <span>{label}</span>
    </button>
  );
}
