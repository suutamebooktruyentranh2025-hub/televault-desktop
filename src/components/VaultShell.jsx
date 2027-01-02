import { useCallback, useEffect, useRef, useState } from 'react';
import { TooltipButton } from './TooltipButton';
import { ViewModeToggle } from './ViewModeToggle';
import { DriveSidebar } from './DriveSidebar';
import { DriveBreadcrumb } from './DriveBreadcrumb';
import { DriveTopBar } from './DriveTopBar';
import { MoveToDialog } from './MoveToDialog';
import { FolderTagEditorDialog } from './FolderTagEditorDialog';
import { recordRecentMoveFolder } from '../utils/moveTargets';
import { UploadActivityPanel } from './UploadActivityPanel';
import { PreviewScreen } from '../screens/PreviewScreen';
import { HelpDialog } from './HelpDialog';
import { UploadOptionsDialog } from './UploadOptionsDialog';
import { VaultPassphraseDialog } from './VaultPassphraseDialog';
import { useVault } from '../hooks/useVault';
import { useSharedVaults } from '../hooks/useSharedVaults';
import { useTransfers } from '../hooks/useTransfers';
import { useI18n } from '../context/I18nContext';
import { useDialog } from '../context/DialogContext';
import { useToast } from '../context/ToastContext';
import { StatusBar } from './StatusBar';
import { useVaultNavigation } from '../hooks/vault/useVaultNavigation';
import { useVaultActions } from '../hooks/vault/useVaultActions';
import { useTagFilter } from '../hooks/vault/useTagFilter';
import { VaultContentArea } from './vault/VaultContentArea';
import { formatFolderSummary } from '../utils/folderSummary';
import { formatWaitTime } from '../utils/format';
import { appLog } from '../utils/logger';
import { resolveUploadContext } from '../utils/sharedVaultUpload';
import { shouldShowUploadActivityPanel } from '../utils/transferViewState';
import { DriveSelectionBar } from './DriveSelectionBar';
import { UpdateBadge } from './updater/UpdateBadge';
import { AppUpdateModal } from './updater/AppUpdateModal';
import {
  IconVersions,
  IconDashboard,
  IconDuplicate,
  IconGDriveLogo,
  IconYoutubeLogo,
  IconHome,
  IconMoveTo,
  IconRefresh,
  IconSettings,
  IconTransfer,
  IconTrash,
} from './DriveIcons';
import { VaultAvatar } from './VaultAvatar';
import { TagSelectDropdown } from './TagSelectDropdown';
import { BrowseScopeDropdown } from './BrowseScopeDropdown';

export function VaultShell({ accounts, activeAccountId, onSignOut, onSwitchAccount, onAddAccount, floodWaitSec = 0 }) {
  const { t, locale } = useI18n();
  const { prompt, confirm, alert } = useDialog();
  const { showToast } = useToast();
  const [creatingOwnedVault, setCreatingOwnedVault] = useState(false);
  const creatingOwnedVaultRef = useRef(false);
  const [ownedVaults, setOwnedVaults] = useState([]);
  const [activeOwnedVaultId, setActiveOwnedVaultId] = useState(null);
  const [syncTargetChatId, setSyncTargetChatId] = useState(null);

  const loadOwnedVaults = useCallback(async () => {
    const api = window.televault?.vault?.listOwned;
    if (!api) return;
    try {
      const res = await api();
      if (res?.ok && Array.isArray(res.vaults)) {
        setOwnedVaults(res.vaults);
        setActiveOwnedVaultId(res.activeChatId ?? res.vaults[0]?.chatId ?? null);
        setSyncTargetChatId(res.syncTargetChatId ?? null);
      }
    } catch {
      // Ignore transient IPC errors during account switching.
    }
  }, []);

  useEffect(() => {
    void loadOwnedVaults();
    const unsubVault = window.televault?.vault?.onChanged?.(() => { void loadOwnedVaults(); });
    const unsubShared = window.televault?.sharedVault?.onChanged?.(() => { void loadOwnedVaults(); });
    const unsubGDrive = window.televault?.gdrive?.onChanged?.(() => { void loadOwnedVaults(); });
    return () => {
      unsubVault?.();
      unsubShared?.();
      unsubGDrive?.();
    };
  }, [activeAccountId, loadOwnedVaults]);

  const activeOwnedVault = ownedVaults.find((v) => Number(v.chatId) === Number(activeOwnedVaultId)) || ownedVaults[0] || null;
  const activeVaultDisplayLabel = ownedVaults.length > 1 && activeOwnedVault?.title ? activeOwnedVault.title : t('navVault');
  const ownedChatId = activeOwnedVaultId ?? activeOwnedVault?.chatId ?? (activeAccountId ? `personal:${activeAccountId}` : 'personal');
  const vault = useVault({ rootLabel: activeVaultDisplayLabel, ownedChatId });
  const sharedVaults = useSharedVaults(activeAccountId);
  const transfers = useTransfers({ enabled: true });
  const hasUploadTasks = transfers?.tasks?.some((t) => t.status !== 'cancelled') ?? false;

  const navigation = useVaultNavigation({ t, vault, sharedVaults });
  const { selection } = navigation;
  const isSharedSection = navigation.section === 'shared-vault';
  const uploadCtx = resolveUploadContext({
    section: navigation.section,
    isSearching: navigation.isSearching,
    isTrash: navigation.isTrash,
    vaultView: navigation.vaultView,
    activeSharedVault: sharedVaults.activeVault,
  });

  const handleSharedUploadPaths = useCallback(async (paths) => {
    if (!paths?.length || !sharedVaults.activeVaultId) return;
    const options = await actionsRef.current?.requestUploadOptions?.(
      paths,
      sharedVaults.currentFolder,
      sharedVaults.activeVaultId,
    );
    if (!options) return;
    appLog('info', t('uploadQueued', { n: paths.length }));
    const result = await window.televault?.sharedVault?.uploadPaths?.(
      sharedVaults.activeVaultId,
      paths,
      sharedVaults.currentFolder,
      options,
    );
    if (result?.ok && result.skipped > 0) {
      showToast(t('uploadSkippedDuplicates', { n: result.skipped }));
    } else if (result && !result.ok) {
      if (result.error === 'free_trial_expired') {
        showToast(t('freeTrialExpiredTitle'), { variant: 'error' });
      } else if (result.error === 'tvenc_passphrase_required') {
        showToast(t('tvencPassphraseRequiredToast'), { variant: 'error' });
      } else {
        showToast(t('sharedVaultUploadError', { error: result.error || t('unknownError') }), { variant: 'error' });
      }
    }
  }, [sharedVaults.activeVaultId, sharedVaults.currentFolder, showToast, t]);

  const handleSharedUploadFiles = useCallback(async () => {
    const picked = await window.televault?.vault?.pickUploadFiles?.();
    if (picked?.ok) await handleSharedUploadPaths(picked.paths);
  }, [handleSharedUploadPaths]);

  const handleSharedUploadFolder = useCallback(async () => {
    const picked = await window.televault?.vault?.pickUploadFolder?.();
    if (picked?.ok) await handleSharedUploadPaths(picked.paths);
  }, [handleSharedUploadPaths]);

  const handleSharedCreateFolder = useCallback(async () => {
    if (!sharedVaults.activeVaultId) return;
    const name = await prompt(t('folderName'));
    if (!name?.trim()) return;
    const result = await window.televault?.sharedVault?.createFolder?.(
      sharedVaults.activeVaultId,
      sharedVaults.currentFolder,
      name.trim(),
    );
    if (!result?.ok) {
      showToast(t('sharedVaultUploadError', { error: result?.error || t('unknownError') }), { variant: 'error' });
    } else {
      await sharedVaults.refresh?.();
    }
  }, [prompt, sharedVaults.activeVaultId, sharedVaults.currentFolder, sharedVaults.refresh, showToast, t]);
  const tagFilter = useTagFilter({
    ownedChatId: isSharedSection ? undefined : ownedChatId,
    expectedChatId: isSharedSection ? undefined : vault.expectedChatId,
    chatId: isSharedSection ? sharedVaults.activeVaultId : null,
  });

  useEffect(() => {
    navigation.syncSearchTagFilter?.(tagFilter.activeTags, tagFilter.filteredFolders);
  }, [navigation.syncSearchTagFilter, tagFilter.activeTags, tagFilter.filteredFolders]);
  const actionsRef = useRef(null);
  const actions = useVaultActions({
    t,
    confirm,
    alert,
    prompt,
    showToast,
    vault,
    selectedIds: selection.selectedIds,
    selectedFolders: selection.selectedFolders,
    clearSelection: selection.clearSelection,
  });
  actionsRef.current = actions;

  const [dragOver, setDragOver] = useState(false);
  const revealFileRef = useRef(null);
  const [pendingTarget, setPendingTarget] = useState(null);
  const [vaultRescanBusy, setVaultRescanBusy] = useState(false);
  const [rescanProgress, setRescanProgress] = useState(0);
  const [coverPrefetch, setCoverPrefetch] = useState(null);
  const activeAccount = accounts?.find((a) => a.id === activeAccountId) || { name: t('defaultUserName'), phone: '' };

  useEffect(() => {
    window.televault?.vault?.getCoverPrefetchStatus?.().then((res) => {
      if (res?.ok && res.running) setCoverPrefetch(res);
    }).catch(() => {});
    const unsub = window.televault?.vault?.onCoverPrefetchProgress?.((payload) => {
      setCoverPrefetch(payload?.running ? payload : null);
    });
    return () => unsub?.();
  }, []);

  const handlePrefetchCovers = useCallback(async () => {
    if (coverPrefetch?.running) return;
    const confirmed = await confirm(t('coverPrefetchConfirm'), {
      title: t('coverPrefetchButton'),
      confirmLabel: t('coverPrefetchButton'),
      variant: 'primary',
    });
    if (!confirmed) return;
    const isShared = navigation.section === 'shared-vault';
    const targetChatId = isShared ? sharedVaults.activeVaultId : null;
    try {
      const res = await window.televault?.vault?.prefetchCovers?.(targetChatId);
      if (!res?.ok) {
        if (res?.error === 'already_running') return;
        showToast(t('coverPrefetchError', { error: res?.error || t('unknownError') }), { variant: 'error' });
        return;
      }
      if (res.total === 0) {
        showToast(t('coverPrefetchEmpty'), { variant: 'info' });
      } else if (res.cancelled) {
        showToast(t('coverPrefetchCancelled', { processed: res.processed, total: res.total }), { variant: 'info' });
      } else {
        showToast(t('coverPrefetchDone', {
          downloaded: res.downloaded,
          cached: res.cached,
          failed: res.failed,
        }));
      }
      if (isShared) await sharedVaults.refresh?.();
      else await vault.refresh?.();
    } catch (err) {
      showToast(t('coverPrefetchError', { error: String(err?.message || err) }), { variant: 'error' });
    }
  }, [confirm, coverPrefetch?.running, navigation.section, sharedVaults.activeVaultId, sharedVaults.refresh, vault.refresh, showToast, t]);

  const handleCancelCoverPrefetch = useCallback(() => {
    void window.televault?.vault?.cancelCoverPrefetch?.();
  }, []);

  useEffect(() => {
    if (!window.televault?.vault?.onScanProgress) return undefined;
    const unsub = window.televault.vault.onScanProgress((payload) => {
      if (typeof payload?.scanned === 'number') {
        setRescanProgress(payload.scanned);
      }
    });
    return () => unsub?.();
  }, []);

  const [updateInfo, setUpdateInfo] = useState(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  useEffect(() => {
    const autoCheck = localStorage.getItem('televault_auto_check_update') !== 'false';
    if (!autoCheck) return;
    const skipped = localStorage.getItem('televault_skipped_update_version');
    window.televault?.updater?.checkUpdate?.().then((res) => {
      if (res?.ok && res.update?.hasUpdate) {
        if (res.update.latestVersion !== skipped) {
          setUpdateInfo(res.update);
        }
      }
    }).catch(() => {});
  }, []);

  const handleRescanVault = async () => {
    if (vaultRescanBusy) return;
    const confirmed = await confirm(t('rescanVaultConfirm'), {
      title: t('rescanVaultButton'),
      confirmLabel: t('rescanVaultButton'),
      variant: 'primary',
    });
    if (!confirmed) return;

    setVaultRescanBusy(true);
    setRescanProgress(0);
    try {
      const isShared = navigation.section === 'shared-vault';
      const targetChatId = isShared ? sharedVaults.activeVaultId : null;
      const res = await window.televault?.vault?.rescanHistory?.({ chatId: targetChatId });
      if (res?.ok) {
        showToast(t('rescanVaultDone', {
          files: res.fileCount ?? 0,
          messages: res.scanned ?? 0,
        }));
        if (isShared) {
          await sharedVaults.refresh?.();
        } else {
          await vault.refresh?.();
        }
      } else if (res?.aborted) {
        showToast(t('rescanVaultCancelled'), { variant: 'info' });
      } else {
        showToast(res?.error || t('rescanVaultError'), { variant: 'error' });
      }
    } catch (err) {
      if (err?.name === 'AbortError' || String(err?.message || err).toLowerCase().includes('abort')) {
        showToast(t('rescanVaultCancelled'), { variant: 'info' });
      } else {
        showToast(String(err?.message || err) || t('rescanVaultError'), { variant: 'error' });
      }
    } finally {
      setVaultRescanBusy(false);
      setRescanProgress(0);
    }
  };

  const handleCancelRescan = async () => {
    try {
      await window.televault?.vault?.cancelRescan?.();
    } catch {
      // Ignore cancel error
    }
  };

  useEffect(() => {
    function onGdNavigate(e) {
      let targetFolder = '/';
      let targetFilePath = null;
      if (typeof e.detail === 'string') {
        targetFolder = e.detail;
      } else if (e.detail && typeof e.detail === 'object') {
        targetFolder = e.detail.folder || '/';
        targetFilePath = e.detail.filePath || null;
      }

      if (targetFilePath) {
        setPendingTarget({ ownedChatId, folder: targetFolder, filePath: targetFilePath });
      } else {
        setPendingTarget(null);
      }
      tagFilter.clearOwnedTags(ownedChatId);
      navigation.openOwnedFolder(targetFolder, targetFilePath);
    }
    window.addEventListener('gd-navigate', onGdNavigate);
    return () => window.removeEventListener('gd-navigate', onGdNavigate);
  }, [navigation.openOwnedFolder, ownedChatId, tagFilter.clearOwnedTags]);

  useEffect(() => {
    if (!pendingTarget) return;
    if (pendingTarget.ownedChatId !== ownedChatId || navigation.section !== 'vault' || navigation.isTrash
        || pendingTarget.folder !== vault.currentFolder || navigation.isSearching) {
      setPendingTarget(null);
      return;
    }
    if (vault.loading) return;

    const targetNorm = pendingTarget.filePath.trim().toLowerCase();
    const matched = vault.files.find((f) => {
      if (f.path && f.path.trim().toLowerCase() === targetNorm) return true;
      if (f.name && (targetNorm.endsWith('/' + f.name.toLowerCase()) || targetNorm === f.name.toLowerCase())) return true;
      return false;
    });

    if (matched) {
      selection.setSelectedIds(new Set([matched.messageId]));
      selection.setLastSelectedKey(`file:${matched.messageId}`);
      revealFileRef.current?.(matched.messageId);
    }
    setPendingTarget(null);
  }, [pendingTarget, ownedChatId, vault.currentFolder, vault.files, vault.loading, selection, navigation.section, navigation.isTrash, navigation.isSearching]);

  const isVaultSection = navigation.section === 'vault';

  const folderSummary = formatFolderSummary({
    folders: isSharedSection ? sharedVaults.folders : vault.folders,
    files: isSharedSection ? sharedVaults.files : vault.files,
    paginated: (isSharedSection ? sharedVaults : vault).pagination?.pages > 1,
    counts: isSharedSection ? sharedVaults.currentFolderCounts : vault.currentFolderCounts,
    t,
  });

  const isDuplicatesMode = navigation.section === 'duplicates' || (isVaultSection && navigation.vaultView === 'duplicates');

  let topBarLeftContent = null;
  if (isDuplicatesMode) {
    topBarLeftContent = (
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => {
            if (navigation.section === 'duplicates') navigation.setSection('vault');
            navigation.setVaultView('files');
          }}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] px-2.5 text-xs font-medium text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:border-[var(--gd-primary)] hover:text-[var(--gd-primary)]"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
          <span>{t('back')}</span>
        </button>
        <span className="text-sm font-semibold text-[var(--gd-text)] truncate">{t('duplicatesTitle')}</span>
      </div>
    );
  } else if (isVaultSection) {
    if (navigation.isTrash) {
      topBarLeftContent = (
        <div className="flex items-center gap-2.5 min-w-0">
          <IconTrash className="h-5 w-5 shrink-0 text-red-500" />
          <h1 className="text-sm font-semibold text-[var(--gd-text)] truncate">{t('navTrash')}</h1>
        </div>
      );
    } else {
      topBarLeftContent = (
        <div
          className="flex items-center min-w-0"
          title={activeVaultDisplayLabel}
          aria-label={activeVaultDisplayLabel}
        >
          <VaultAvatar
            title={activeVaultDisplayLabel}
            chatId={activeOwnedVault?.chatId}
            photoPath={activeOwnedVault?.photoPath}
            size="md"
          />
        </div>
      );
    }
  } else if (isSharedSection) {
    const canWriteShared = Boolean(sharedVaults.activeVault?.canWrite);
    const sharedVaultTitle = sharedVaults.activeVault?.title || t('navSharedWithMe');
    topBarLeftContent = (
      <div
        className="flex items-center gap-2.5 min-w-0"
        title={sharedVaultTitle}
        aria-label={sharedVaultTitle}
      >
        <VaultAvatar
          title={sharedVaultTitle}
          chatId={sharedVaults.activeVault?.chatId}
          photoPath={sharedVaults.activeVault?.photoPath}
          size="md"
        />
        {sharedVaults.activeVault && (
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
              canWriteShared
                ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)]'
                : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
          >
            {canWriteShared ? t('sharedVaultCanUploadBadge') : t('sharedVaultReadOnly')}
          </span>
        )}
      </div>
    );
  } else if (navigation.section === 'gdrive') {
    topBarLeftContent = (
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div className="flex items-center gap-2.5 shrink-0">
          <IconGDriveLogo className="h-5 w-5 shrink-0" />
          <h1 className="text-sm font-semibold text-[var(--gd-text)] truncate">{t('gdriveSection')}</h1>
        </div>
        <div id="tv-gdrive-header-slot" className="min-w-0 flex-1 flex items-center" />
      </div>
    );
  } else if (navigation.section === 'youtube') {
    topBarLeftContent = (
      <div className="flex items-center gap-2.5 min-w-0">
        <IconYoutubeLogo className="h-5 w-5 shrink-0" />
        <h1 className="text-sm font-semibold text-[var(--gd-text)] truncate">{t('youtubeSection')}</h1>
      </div>
    );
  } else if (navigation.section === 'versions') {
    topBarLeftContent = (
      <div className="flex items-center gap-2.5">
        <IconVersions className="h-5 w-5 shrink-0 text-[var(--gd-primary)]" />
        <h1 className="text-sm font-semibold">{t('versionsTitle')}</h1>
        <span className="text-sm text-[var(--gd-text-secondary)]">{activeVaultDisplayLabel}</span>
      </div>
    );
  } else if (navigation.section === 'dashboard') {
    topBarLeftContent = (
      <div className="flex items-center gap-2.5 min-w-0">
        <IconDashboard className="h-5 w-5 shrink-0 text-[var(--gd-primary)]" />
        <h1 className="text-sm font-semibold text-[var(--gd-text)] truncate">{t('dashboardSection')}</h1>
      </div>
    );
  } else if (navigation.section === 'transfers') {
    topBarLeftContent = (
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div className="flex items-center gap-2.5 shrink-0">
          <IconTransfer className="h-5 w-5 shrink-0 text-[var(--gd-primary)]" />
          <h1 className="text-sm font-semibold text-[var(--gd-text)] truncate">{t('taskSection')}</h1>
        </div>
        <div id="tv-transfers-header-slot" className="min-w-0 flex-1 flex items-center" />
      </div>
    );
  } else if (navigation.section === 'settings') {
    topBarLeftContent = (
      <div className="flex items-center gap-2.5 min-w-0">
        <IconSettings className="h-5 w-5 shrink-0 text-[var(--gd-primary)]" />
        <h1 className="text-sm font-semibold text-[var(--gd-text)] truncate">{t('navSettings')}</h1>
      </div>
    );
  }

  let topBarRightContent = null;
  if (isVaultSection && navigation.vaultView !== 'duplicates') {
    topBarRightContent = (
      <div className="flex items-center gap-1.5">
        <BrowseScopeDropdown
          scope={vault.browseScope}
          isTrash={navigation.isTrash}
          onSelectScope={(scope) => {
            if (scope !== vault.browseScope) selection.clearSelection();
            vault.setBrowseScope(scope);
          }}
        />
        {!navigation.isTrash && (
          <>
            <TagSelectDropdown tagFilter={tagFilter} />
            {coverPrefetch?.running ? (
              <TooltipButton
                type="button"
                disabled
                tooltip={t('coverPrefetchTooltip')}
                aria-label={t('coverPrefetchButton')}
                className="flex h-9 items-center gap-1.5 rounded-xl border border-[var(--gd-primary)]/40 bg-[var(--gd-primary-light)] px-2.5 text-xs font-medium text-[var(--gd-primary)] opacity-90 cursor-default"
              >
                <svg className="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                  <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
                </svg>
                <span className="tabular-nums">
                  {`${coverPrefetch.processed || 0}/${coverPrefetch.total || 0}`}
                </span>
              </TooltipButton>
            ) : (
              <TooltipButton
                type="button"
                onClick={handlePrefetchCovers}
                tooltip={t('coverPrefetchTooltip')}
                aria-label={t('coverPrefetchButton')}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--gd-border)] text-[var(--gd-text-secondary)] transition-colors hover:border-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)] cursor-pointer"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <path d="M21 15l-5-5L5 21" />
                </svg>
              </TooltipButton>
            )}
            <TooltipButton
              type="button"
              onClick={() => navigation.setVaultView('duplicates')}
              tooltip={t('navDuplicates')}
              aria-label={t('navDuplicates')}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--gd-border)] text-[var(--gd-text-secondary)] transition-colors hover:border-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)] cursor-pointer"
            >
              <IconDuplicate className="h-4 w-4 shrink-0" />
            </TooltipButton>
            {vaultRescanBusy ? (
              <div className="flex h-9 items-center gap-1.5 rounded-xl bg-[var(--gd-primary)] text-white pl-2.5 pr-1 text-xs font-semibold shadow-xs">
                <IconRefresh className="h-3.5 w-3.5 shrink-0 animate-spin text-white" />
                <span className="text-white tabular-nums">
                  {rescanProgress > 0 ? t('rescanVaultProgress', { n: rescanProgress }) : t('rescanVaultBusy')}
                </span>
                <TooltipButton
                  type="button"
                  onClick={handleCancelRescan}
                  tooltip={t('rescanVaultCancel')}
                  className="flex items-center justify-center rounded-full p-1 text-white/80 hover:bg-white/20 hover:text-white transition-colors cursor-pointer"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </TooltipButton>
              </div>
            ) : (
              <TooltipButton
                type="button"
                onClick={handleRescanVault}
                tooltip={t('rescanVaultTooltip')}
                aria-label={t('rescanVaultButton')}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--gd-primary)] hover:bg-[var(--gd-primary-hover)] text-white transition-colors shadow-xs cursor-pointer"
              >
                <IconRefresh className="h-4 w-4 shrink-0 text-white" />
              </TooltipButton>
            )}
          </>
        )}
        <div className="mx-0.5 h-4 w-[1px] bg-[var(--gd-border)]" />
        <ViewModeToggle viewMode={vault.viewMode} onToggle={vault.toggleViewMode} />
      </div>
    );
  } else if (isSharedSection) {
    topBarRightContent = (
      <div className="flex items-center gap-1.5">
        {sharedVaults.activeVaultId && (
          <>
            <BrowseScopeDropdown
              scope={sharedVaults.browseScope}
              onSelectScope={(scope) => {
                if (scope !== sharedVaults.browseScope) selection.clearSelection();
                sharedVaults.setBrowseScope(scope);
              }}
            />
            <TagSelectDropdown tagFilter={tagFilter} />
            {coverPrefetch?.running ? (
              <TooltipButton
                type="button"
                disabled
                tooltip={t('coverPrefetchTooltip')}
                aria-label={t('coverPrefetchButton')}
                className="flex h-9 items-center gap-1.5 rounded-xl border border-[var(--gd-primary)]/40 bg-[var(--gd-primary-light)] px-2.5 text-xs font-medium text-[var(--gd-primary)] opacity-90 cursor-default"
              >
                <svg className="h-3.5 w-3.5 shrink-0 animate-spin" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                  <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
                </svg>
                <span className="tabular-nums">
                  {`${coverPrefetch.processed || 0}/${coverPrefetch.total || 0}`}
                </span>
              </TooltipButton>
            ) : (
              <TooltipButton
                type="button"
                onClick={handlePrefetchCovers}
                tooltip={t('coverPrefetchTooltip')}
                aria-label={t('coverPrefetchButton')}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--gd-border)] text-[var(--gd-text-secondary)] transition-colors hover:border-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)] cursor-pointer"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <path d="M21 15l-5-5L5 21" />
                </svg>
              </TooltipButton>
            )}
          </>
        )}
        {vaultRescanBusy ? (
          <div className="flex h-9 items-center gap-1.5 rounded-xl bg-[var(--gd-primary)] text-white pl-2.5 pr-1 text-xs font-semibold shadow-xs">
            <IconRefresh className="h-3.5 w-3.5 shrink-0 animate-spin text-white" />
            <span className="text-white tabular-nums">
              {rescanProgress > 0 ? t('rescanVaultProgress', { n: rescanProgress }) : t('rescanVaultBusy')}
            </span>
            <TooltipButton
              type="button"
              onClick={handleCancelRescan}
              tooltip={t('rescanVaultCancel')}
              className="flex items-center justify-center rounded-full p-1 text-white/80 hover:bg-white/20 hover:text-white transition-colors cursor-pointer"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </TooltipButton>
          </div>
        ) : (
          <TooltipButton
            type="button"
            onClick={handleRescanVault}
            tooltip={t('rescanVaultTooltip')}
            aria-label={t('rescanVaultButton')}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--gd-primary)] hover:bg-[var(--gd-primary-hover)] text-white transition-colors shadow-xs cursor-pointer"
          >
            <IconRefresh className="h-4 w-4 shrink-0 text-white" />
          </TooltipButton>
        )}
        <div className="mx-0.5 h-4 w-[1px] bg-[var(--gd-border)]" />
        <ViewModeToggle viewMode={sharedVaults.viewMode} onToggle={sharedVaults.toggleViewMode} />
      </div>
    );
  }

  const isSelectionActive = (isVaultSection || isSharedSection) && selection.selectionCount > 0;
  const topBarSelectionBar = isSelectionActive ? (
    <DriveSelectionBar
      count={selection.selectionCount}
      isTrash={!isSharedSection && navigation.isTrash}
      canDownload={selection.canDownloadSelection}
      onClear={selection.clearSelection}
      onDownload={() => {
        if (isSharedSection) {
          for (const messageId of selection.selectedIds) {
            void window.televault?.sharedVault?.download(sharedVaults.activeVaultId, messageId);
          }
          for (const folderPath of selection.selectedFolders) {
            void window.televault?.sharedVault?.downloadFolder(sharedVaults.activeVaultId, folderPath);
          }
          selection.clearSelection();
        } else {
          void actions.handleDownloadSelected();
        }
      }}
      onMove={isSharedSection || actions.delete_forever_busy || actions.trashBusy || actions.restoreBusy ? undefined : () => void actions.handleMoveSelected()}
      onTrash={isSharedSection || actions.delete_forever_busy || actions.trashBusy || actions.restoreBusy ? undefined : () => void actions.handleTrashSelected()}
      onRestore={isSharedSection || actions.delete_forever_busy || actions.trashBusy || actions.restoreBusy ? undefined : () => void actions.handleRestoreSelected()}
      onDeleteForever={isSharedSection || actions.delete_forever_busy || actions.trashBusy || actions.restoreBusy ? undefined : () => void actions.handleDeleteForeverSelected()}
      readonly={isSharedSection}
      deleteForeverBusy={actions.delete_forever_busy}
      deleteProgress={actions.deleteProgress}
      trashBusy={actions.trashBusy}
      trashProgress={actions.trashProgress}
    />
  ) : null;

  const handleCreateOwnedVault = useCallback(async () => {
    if (creatingOwnedVaultRef.current) return;
    const rawTitle = await prompt(t('createSharedVaultPrompt'), '');
    if (rawTitle === null) return;
    const trimmed = rawTitle.trim();
    if (!trimmed) {
      showToast(t('createSharedVaultNameRequired'), 'error');
      return;
    }
    if (trimmed.length > 128) {
      showToast(t('createSharedVaultNameTooLong'), 'error');
      return;
    }
    creatingOwnedVaultRef.current = true;
    setCreatingOwnedVault(true);
    try {
      const res = await window.televault?.vault?.createOwned?.(trimmed);
      if (res?.ok && res.vault) {
        if (Array.isArray(res.vaults)) setOwnedVaults(res.vaults);
        setActiveOwnedVaultId(res.activeChatId ?? res.vault.chatId);
        navigation.setSection('vault');
        vault.openTrash(false);
        showToast(t('createSharedVaultSuccess', { name: res.vault.title }), 'success');
      } else {
        showToast(t('createSharedVaultFailed', { error: res?.error || t('unknownError') }), 'error');
      }
    } finally {
      creatingOwnedVaultRef.current = false;
      setCreatingOwnedVault(false);
    }
  }, [prompt, t, showToast, navigation, vault]);

  const handleSwitchOwnedVault = useCallback(async (chatId) => {
    if (Number(chatId) !== Number(activeOwnedVaultId)) {
      const res = await window.televault?.vault?.switchOwned?.(chatId);
      if (!res?.ok) {
        showToast(t('switchOwnedVaultFailed', { error: res?.error || t('unknownError') }), 'error');
        return;
      }
      setActiveOwnedVaultId(res.activeChatId ?? chatId);
    }
    vault.openTrash(false);
    navigation.setSection('vault');
  }, [activeOwnedVaultId, navigation, vault, showToast, t]);

  const handleOpenVaultFolder = useCallback(async (chatId, folderPath) => {
    const rawId = chatId != null && String(chatId).trim() !== '' ? String(chatId).trim() : null;
    const matchShared = rawId
      ? (sharedVaults?.vaults || []).find((v) => String(v.chatId) === rawId)
      : null;

    if (matchShared) {
      sharedVaults.unhideVault?.(matchShared.chatId);
      sharedVaults.openVault?.(matchShared.chatId);
      sharedVaults.goTo?.(folderPath, null, matchShared.chatId);
      navigation.setSection('shared-vault');
      return;
    }

    const matchOwned = rawId ? ownedVaults.find((v) => String(v.chatId) === rawId) : null;
    const targetOwnedId = matchOwned
      ? matchOwned.chatId
      : (rawId && Number.isFinite(Number(rawId)) ? Number(rawId) : null);

    if (targetOwnedId != null && String(targetOwnedId) !== String(activeOwnedVaultId)) {
      const res = await window.televault?.vault?.switchOwned?.(targetOwnedId);
      if (!res?.ok) {
        showToast(t('switchOwnedVaultFailed', { error: res?.error || t('unknownError') }), 'error');
        return;
      }
      const nextId = res.activeChatId ?? targetOwnedId;
      setActiveOwnedVaultId(nextId);
      navigation.openOwnedFolder(folderPath, null, nextId);
      return;
    }

    navigation.openOwnedFolder(folderPath);
  }, [sharedVaults, ownedVaults, activeOwnedVaultId, navigation, showToast, t]);

  const handleHideSharedVault = useCallback((chatId) => {
    sharedVaults.hideVault(chatId);
    if (navigation.section === 'shared-vault' && Number(sharedVaults.activeVaultId) === Number(chatId)) {
      const nextVault = sharedVaults.visibleVaults.find((v) => Number(v.chatId) !== Number(chatId));
      if (nextVault) {
        sharedVaults.openVault(nextVault.chatId);
      } else {
        navigation.setSection('vault');
        vault.openTrash(false);
      }
    }
  }, [sharedVaults, navigation, vault]);

  return (
    <div className="flex h-full max-h-screen flex-col overflow-hidden bg-[var(--gd-bg)]">
      <div
        className="flex min-h-0 flex-1"
        onDragOver={(e) => {
          if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('application/x-televault-move')) {
            return;
          }
          if (!uploadCtx.canDrop) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('application/x-televault-move')) {
            return;
          }
          e.preventDefault();
          setDragOver(false);
          if (!uploadCtx.canDrop) return;
          const paths = [...e.dataTransfer.files].map((f) => f.path).filter(Boolean);
          if (uploadCtx.target === 'shared') {
            void handleSharedUploadPaths(paths);
          } else if (uploadCtx.target === 'vault') {
            void actions.uploadPaths(paths);
          }
        }}
      >
        <DriveSidebar
          section={navigation.section}
          currentFolder={vault.currentFolder}
          trashFolder={vault.stats?.trashFolder}
          onNavigate={(folder) => {
            vault.openTrash(folder === navigation.trash_root);
            navigation.setSection('vault');
          }}
          onSectionChange={navigation.setSection}
          onNewFolder={uploadCtx.target === 'shared' ? handleSharedCreateFolder : actions.handleCreateFolder}
          onUploadFiles={uploadCtx.target === 'shared' ? handleSharedUploadFiles : actions.handleUploadFiles}
          onUploadFolder={uploadCtx.target === 'shared' ? handleSharedUploadFolder : actions.handleUploadFolder}
          newButtonDisabled={!uploadCtx.canUpload}
          newButtonTooltip={uploadCtx.disabledReason === 'readonly_shared' ? t('sharedVaultReadOnlyUploadHint') : null}
          ownedVaults={ownedVaults}
          activeOwnedVaultId={activeOwnedVaultId}
          syncTargetChatId={syncTargetChatId}
          onSwitchOwnedVault={handleSwitchOwnedVault}
          onCreateOwnedVault={handleCreateOwnedVault}
          creatingOwnedVault={creatingOwnedVault}
          onRefreshVaults={sharedVaults.discover}
          sharedVaults={sharedVaults.visibleVaults}
          hiddenSharedVaults={sharedVaults.hiddenVaults}
          activeSharedVaultId={sharedVaults.activeVaultId}
          onDiscoverSharedVaults={sharedVaults.discover}
          onHideSharedVault={handleHideSharedVault}
          onUnhideSharedVault={sharedVaults.unhideVault}
          onUnhideAllSharedVaults={sharedVaults.unhideAllVaults}
          onSharedVaultSelect={(chatId) => {
            navigation.setSection('shared-vault');
            sharedVaults.openVault(chatId);
          }}
          accounts={accounts}
          activeAccountId={activeAccountId}
          onSwitchAccount={onSwitchAccount}
          onAddAccount={onAddAccount}
          onSignOut={onSignOut}
          floodWaitSec={floodWaitSec}
          syncStatus={navigation.syncStatus}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <DriveTopBar
            searchActive={navigation.isSearching}
            searchQuery={navigation.searchQuery}
            searchFoldersOnly={navigation.searchFoldersOnly}
            searchHistory={navigation.searchHistory}
            onRemoveSearchHistory={navigation.removeHistoryItem}
            onClearSearchHistory={navigation.clearSearchHistory}
            tagFilter={isSharedSection || !navigation.isTrash ? tagFilter : null}
            onSearchSubmit={navigation.submitSearch}
            onSearchEdit={navigation.editSearch}
            showSearch={navigation.showSearch}
            helpAction={() => {
              actions.setShowHelpDialog(true);
            }}
            leftContent={topBarLeftContent}
            rightContent={topBarRightContent}
            selectionBar={topBarSelectionBar}
            floodWaitSec={floodWaitSec}
            updateBadge={
              updateInfo?.hasUpdate && !updateDismissed ? (
                <UpdateBadge
                  updateInfo={updateInfo}
                  onOpenModal={() => setShowUpdateModal(true)}
                  onDismiss={() => setUpdateDismissed(true)}
                />
              ) : null
            }
          />

          {floodWaitSec > 0 && (
            <div className="flex items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300">
              <div className="flex items-center gap-2 min-w-0">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
                </span>
                <span className="truncate">
                  <strong className="font-semibold">{t('telegramRateLimit')}:</strong>{' '}
                  {t('telegramFloodWaitBanner', { n: formatWaitTime(floodWaitSec, locale !== 'en') })}
                </span>
              </div>
            </div>
          )}

          <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--gd-surface)]">
            {dragOver && uploadCtx.canDrop && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center border-2 border-dashed border-[var(--gd-primary)] bg-[var(--gd-primary-light)]/60 text-[var(--gd-primary)]">
                {t('uploadFile')}
              </div>
            )}
            <main className="flex min-h-0 flex-1 flex-col">
              <VaultContentArea
                revealFileRef={revealFileRef}
                section={navigation.section}
                navigation={navigation}
                vault={vault}
                activeVaultChatId={ownedChatId}
                ownedVaults={ownedVaults}
                sharedVaults={sharedVaults}
                sharedUploadActions={{
                  canUpload: uploadCtx.target === 'shared' && uploadCtx.canUpload,
                  onUploadFiles: handleSharedUploadFiles,
                  onUploadFolder: handleSharedUploadFolder,
                  onCreateFolder: handleSharedCreateFolder,
                }}
                selection={selection}
                actions={actions}
                tagFilter={tagFilter}
                folderSummary={folderSummary}
                activeAccount={activeAccount}
                coverPrefetch={coverPrefetch}
                onCancelCoverPrefetch={handleCancelCoverPrefetch}
                onSignOut={onSignOut}
                onOpenVaultFolder={handleOpenVaultFolder}
                onOpenUpdateModal={(info) => {
                  setUpdateInfo(info);
                  setShowUpdateModal(true);
                }}
                t={t}
                showToast={showToast}
              />
            </main>
          </div>
        </div>
      </div>

      <StatusBar floodWaitSec={floodWaitSec} />

      {/* Unified Bottom-Right Floating Activity Stack */}
      <div className="fixed bottom-5 right-5 md:right-6 z-40 w-[340px] sm:w-[370px] flex flex-col-reverse gap-2.5 pointer-events-none">
        {shouldShowUploadActivityPanel({
          section: navigation.section,
          folderProgress: actions.folderProgress,
        }) && (
          <UploadActivityPanel
            embedded
            folderProgress={actions.folderProgress}
            tasks={transfers.tasks}
            onClearFinished={() => void transfers.clearFinished()}
            onCancel={(id) => void transfers.cancel(id)}
            onRetry={(id) => void transfers.retry(id)}
            onResume={(id) => void transfers.resume(id)}
            onPauseAll={() => void transfers.pauseAll()}
            onResumeAll={() => void transfers.resumeAll()}
          />
        )}

        {actions.moveProgress && (
          <div className="w-full pointer-events-auto bg-[var(--gd-surface)] rounded-2xl shadow-xl border border-[var(--gd-border)] text-[var(--gd-text)] overflow-hidden flex flex-col">
            <div className="flex items-center justify-between px-3.5 py-2.5 bg-[var(--gd-surface-elevated)] border-b border-[var(--gd-border)] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="shrink-0 w-6 h-6 rounded-lg bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] flex items-center justify-center">
                  <IconMoveTo className="h-3.5 w-3.5" />
                </div>
                <span className="truncate text-xs font-semibold">
                  {actions.moveProgress.phase === 'resuming'
                    ? t('journalResumeProgressTitle')
                    : t('moveFolderProgressTitle')}
                </span>
                {actions.moveProgress.total > 0 && (
                  <span className="shrink-0 text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] border border-[var(--gd-border)]">
                    {actions.moveProgress.current}/{actions.moveProgress.total}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {actions.moveProgress.total > 0 && (
                  <span className="text-xs font-mono font-semibold text-[var(--gd-primary)] tabular-nums">
                    {Math.min(100, Math.round((actions.moveProgress.current / actions.moveProgress.total) * 100))}%
                  </span>
                )}
                <button
                  type="button"
                  disabled={actions.moveCancelling}
                  className="text-xs font-medium text-[var(--gd-danger)] hover:bg-[var(--gd-danger-soft)] px-2 py-0.5 rounded-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  onClick={actions.handleCancelMove}
                >
                  {actions.moveCancelling ? t('moveCancelling') : t('cancel')}
                </button>
              </div>
            </div>
            <div className="px-3.5 py-2.5 flex flex-col gap-2">
              <div className="truncate text-xs font-medium text-[var(--gd-text-secondary)]" title={actions.moveProgress.name || '…'}>
                {actions.moveProgress.name || '…'}
              </div>
              {actions.moveProgress.total > 0 && (
                <div className="h-1.5 overflow-hidden rounded-full bg-[var(--gd-border)]">
                  <div
                    className="h-full rounded-full bg-[var(--gd-primary)] transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.round((actions.moveProgress.current / actions.moveProgress.total) * 100))}%`,
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {actions.moveDialog && (
        <MoveToDialog
          title={actions.moveDialog.title}
          currentFolder={actions.moveDialog.currentFolder}
          currentLocationLabel={actions.moveDialog.currentLocationLabel}
          sourceFolders={actions.moveDialog.sourceFolders}
          folders={vault.allFolders}
          onCancel={() => actions.setMoveDialog(null)}
          onConfirm={async (destination) => {
            const moveFn = actions.moveDialog.onConfirm;
            actions.setMoveDialog(null);
            if (await moveFn(destination)) recordRecentMoveFolder(destination);
          }}
        />
      )}

      {actions.tagEditor && (
        <FolderTagEditorDialog
          folderName={actions.tagEditor.folderName}
          initialTags={actions.tagEditor.initialTags}
          knownTags={actions.tagEditor.knownTags}
          onCancel={() => actions.setTagEditor(null)}
          onSave={(tags) => actions.handleSaveFolderTags(actions.tagEditor.folderPath, tags)}
        />
      )}

      {actions.previewFile && (
        <PreviewScreen
          file={actions.previewFile}
          onClose={() => actions.setPreviewFile(null)}
        />
      )}

      {actions.showHelpDialog && (
        <HelpDialog
          section={isDuplicatesMode ? 'duplicates' : navigation.section}
          onClose={() => {
            actions.setShowHelpDialog(false);
          }}
        />
      )}

      {actions.uploadOptionsDialog && (
        <UploadOptionsDialog
          summary={actions.uploadOptionsDialog.summary}
          destFolder={actions.uploadOptionsDialog.destFolder}
          onConfirm={(opts) => actions.uploadOptionsDialog.resolve(opts)}
          onCancel={() => actions.uploadOptionsDialog.resolve(null)}
        />
      )}

      {actions.passphraseDialog && (
        <VaultPassphraseDialog
          mode={actions.passphraseDialog.mode}
          chatId={actions.passphraseDialog.chatId}
          messageId={actions.passphraseDialog.messageId}
          initialPolicy={actions.passphraseDialog.initialPolicy}
          onSuccess={(res) => actions.passphraseDialog.resolve(res)}
          onCancel={() => actions.passphraseDialog.resolve(null)}
        />
      )}

      <AppUpdateModal
        isOpen={showUpdateModal}
        onClose={() => setShowUpdateModal(false)}
        updateInfo={updateInfo}
        onSkipVersion={(ver) => {
          localStorage.setItem('televault_skipped_update_version', ver);
          setUpdateInfo(null);
        }}
      />
    </div>
  );
}
