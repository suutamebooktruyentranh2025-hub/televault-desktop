import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { GDriveFilePicker } from '../../components/GDriveFilePicker';
import { IconClose, IconSearch } from '../../components/DriveIcons';
import { SettingsSelect } from '../../components/SettingsSelect';
import { useGDriveSyncState } from './useGDriveSyncState';
import { GDriveAuthForm } from './tabs/GDriveAuthForm';
import { GDriveQueueTab } from './tabs/GDriveQueueTab';
import { GDriveErrorsTab } from './tabs/GDriveErrorsTab';
import { GDriveHistoryTab } from './tabs/GDriveHistoryTab';
import { GDriveCacheExplorerTab } from './tabs/GDriveCacheExplorerTab';
import { GDriveLiveScanFeed } from './components/GDriveLiveScanFeed';
import { GDriveSettingsDrawer } from './components/GDriveSettingsDrawer';
import { GDriveLiveActivityStrip } from './components/GDriveLiveActivityStrip';
import {
  resolveGDriveHeaderMode,
  mapTabToWorkspace,
  resolveGDriveHeaderSlot,
  resolveLiveGDriveHeaderSlot,
} from '../../utils/gdriveWorkspaceState';
import { getSelectionSummary } from '../../utils/gdriveSelection';

function FloatingTooltip({ label }) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute right-0 top-full mt-1.5 z-40 hidden group-hover/tip:flex flex-col items-start w-max max-w-[260px] whitespace-normal text-left leading-snug rounded-md bg-zinc-900/95 dark:bg-zinc-800/95 px-3 py-1.5 text-xs font-medium text-white shadow-lg border border-white/10 backdrop-blur-xs"
    >
      <span className="absolute -top-1 right-3 h-2 w-2 rotate-45 bg-zinc-900/95 dark:bg-zinc-800/95 border-t border-l border-white/10" />
      <span className="relative z-10">{label}</span>
    </div>
  );
}

export function GDriveSyncScreen({ isActive = true } = {}) {
  const state = useGDriveSyncState();
  const {
    t,
    initialLoading,
    confirm,
    gdriveConnected,
    gdriveEmail,
    gdriveClientId,
    setGdriveClientId,
    gdriveClientSecret,
    setGdriveClientSecret,
    connectGDrive,
    cancelGDriveConnect,
    gdriveConnecting,
    gdriveAuthUrl,
    telegramFloodWaitSec,
    gdriveLastError,
    gdriveScanPhase,
    gdriveScanInfo,
    gdriveTotalCount,
    gdriveSyncedCount,
    gdriveCurrentSyncFile,
    gdriveIsPaused,
    handleScanNow,
    handleTogglePause,
    syncTargetChatId,
    handleSyncTargetChange,
    switchingSyncTarget,
    reuseGDriveSession,
    reusingSession,
    syncTargets,
    vaultRescanBusy,
    handleRescanSyncTargetVault,
    handleCancelRescanVault,
    rescanProgress,
    gdrivePollInterval,
    handlePollIntervalChange,
    gdriveConflictPolicy,
    handleConflictPolicyChange,
    autoSyncAfterScan,
    handleAutoSyncAfterScanChange,
    handleStartSync,
    handleReconnect,
    handleClearLastError,
    handleSaveFilters,
    gdriveIgnoredExtensions,
    setGdriveIgnoredExtensions,
    gdriveAllowedExtensions,
    setGdriveAllowedExtensions,
    gdriveTempDir,
    setGdriveTempDir,
    showToast,
    setShowGDrivePicker,
    gdriveSubs,
    toggleSub,
    removeSub,
    disconnectGDrive,
    gdriveDisconnecting,
    activeSyncTab,
    setActiveSyncTab,
    gdriveQueue,
    selectedQueueIds,
    setSelectedQueueIds,
    visibleQueueCount,
    setVisibleQueueCount,
    lastSelectedRef,
    applyQueueSelection,
    handleSelectionClick,
    gdriveCurrentSyncProgress,
    gdriveCurrentSyncSpeedBps,
    gdriveSyncPhase,
    gdriveDownloadProgress,
    gdriveUploadProgress,
    gdriveErrors,
    selectedErrorIds,
    setSelectedErrorIds,
    visibleErrorsCount,
    setVisibleErrorsCount,
    lastSelectedErrorRef,
    applyErrorSelection,
    handleRetryFile,
    handleRetryErrors,
    handleRetryAll,
    gdriveRecentSynced,
    selectedHistoryIds,
    setSelectedHistoryIds,
    deletingSelected,
    handleDeleteSelectedQueue,
    handleDeleteSelectedErrors,
    handleDeleteSelectedHistory,
    visibleHistoryCount,
    setVisibleHistoryCount,
    lastSelectedHistoryRef,
    applyHistorySelection,
    showGDrivePicker,
    handleAddGDriveSubs,
    folderExplorer,
    repairBusy,
    alignBusy,
    alignProgress,
    handleAlignVaultPaths,
    scanBusy,
    liveScannedItems,
    handleAbortScan,
    gdriveActiveTasks,
    isSyncing,
  } = state;

  const [showLiveScanFeed, setShowLiveScanFeed] = useState(false);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [lastActivitySubTab, setLastActivitySubTab] = useState('queue');
  const [activitySearch, setActivitySearch] = useState('');
  const [activityStageFilter, setActivityStageFilter] = useState('all');

  useEffect(() => {
    if (!gdriveConnected) {
      setShowSettingsDrawer(false);
    }
  }, [gdriveConnected]);
  const [headerSlotEl, setHeaderSlotEl] = useState(() =>
    typeof document !== 'undefined' ? resolveLiveGDriveHeaderSlot(null, document) : null,
  );

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const syncSlot = () => {
      setHeaderSlotEl((prev) => resolveLiveGDriveHeaderSlot(prev, document));
    };
    syncSlot();
    if (!isActive || typeof MutationObserver === 'undefined') return undefined;
    const target = document.querySelector('header') || document.body;
    if (!target) return undefined;
    const observer = new MutationObserver(syncSlot);
    observer.observe(target, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [isActive, gdriveConnected]);

  const activeHeaderSlotEl = isActive
    ? resolveLiveGDriveHeaderSlot(headerSlotEl, typeof document !== 'undefined' ? document : null)
    : null;

  const isScanning = scanBusy || (Boolean(gdriveScanPhase) && gdriveScanPhase !== 'vault-scanning');
  const mappedTab = mapTabToWorkspace(activeSyncTab);
  const workspaceTab = mappedTab.workspaceTab;
  const activitySubTab = mappedTab.activitySubTab || lastActivitySubTab;

  const selectWorkspaceTab = useCallback(
    (tab) => {
      if (tab === 'cache') {
        setActiveSyncTab('cache');
      } else {
        setActiveSyncTab(lastActivitySubTab);
      }
    },
    [lastActivitySubTab, setActiveSyncTab],
  );

  const selectActivitySubTab = useCallback(
    (subTab) => {
      setLastActivitySubTab(subTab);
      setActiveSyncTab(subTab);
    },
    [setActiveSyncTab],
  );

  const handleClearQueue = useCallback(async () => {
    await confirm(t('gdriveSyncQueueClearAllConfirm'), {
      title: t('gdriveBtnClearAll'),
      confirmLabel: t('gdriveBtnClearAll'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        await window.televault?.gdrive?.clearQueue?.();
        setSelectedQueueIds(new Set());
        if (lastSelectedRef) lastSelectedRef.current = null;
      },
    });
  }, [confirm, t, setSelectedQueueIds, lastSelectedRef]);

  const queueSelection = useMemo(
    () => getSelectionSummary(selectedQueueIds, gdriveQueue, (item) => item.driveFileId),
    [selectedQueueIds, gdriveQueue],
  );
  const errorSelection = useMemo(
    () => getSelectionSummary(selectedErrorIds, gdriveErrors, (item) => item.driveFileId),
    [selectedErrorIds, gdriveErrors],
  );
  const historySelection = useMemo(
    () => getSelectionSummary(selectedHistoryIds, gdriveRecentSynced, (item) => item.driveFileId),
    [selectedHistoryIds, gdriveRecentSynced],
  );

  const activeSelection =
    activitySubTab === 'queue'
      ? queueSelection
      : activitySubTab === 'errors'
        ? errorSelection
        : historySelection;

  const handleClearActiveSelection = useCallback(() => {
    if (activitySubTab === 'queue') {
      setSelectedQueueIds(new Set());
      if (lastSelectedRef) lastSelectedRef.current = null;
    } else if (activitySubTab === 'errors') {
      setSelectedErrorIds(new Set());
      if (lastSelectedErrorRef) lastSelectedErrorRef.current = null;
    } else if (activitySubTab === 'history') {
      setSelectedHistoryIds(new Set());
      if (lastSelectedHistoryRef) lastSelectedHistoryRef.current = null;
    }
  }, [
    activitySubTab,
    setSelectedQueueIds,
    setSelectedErrorIds,
    setSelectedHistoryIds,
    lastSelectedRef,
    lastSelectedErrorRef,
    lastSelectedHistoryRef,
  ]);

  const handleDeleteActiveSelection = useCallback(async () => {
    if (activitySubTab === 'queue') {
      await handleDeleteSelectedQueue(queueSelection.selectedIds);
    } else if (activitySubTab === 'errors') {
      await handleDeleteSelectedErrors(errorSelection.selectedIds);
    } else if (activitySubTab === 'history') {
      await handleDeleteSelectedHistory(historySelection.selectedIds);
    }
  }, [
    activitySubTab,
    queueSelection.selectedIds,
    errorSelection.selectedIds,
    historySelection.selectedIds,
    handleDeleteSelectedQueue,
    handleDeleteSelectedErrors,
    handleDeleteSelectedHistory,
  ]);

  useEffect(() => {
    if (!isActive || workspaceTab !== 'activity' || activeSelection.selectedCount === 0) {
      return undefined;
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        handleClearActiveSelection();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isActive, workspaceTab, activeSelection.selectedCount, handleClearActiveSelection]);

  if (initialLoading) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center bg-[var(--gd-bg)]">
        <div className="flex flex-col items-center gap-3">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-[var(--gd-primary)] border-t-transparent" />
          <span className="text-xs text-[var(--gd-text-secondary)]">{t('gdriveLoadingStatus')}</span>
        </div>
      </div>
    );
  }

  const headerMode = resolveGDriveHeaderMode({
    isScanning,
    isSyncing,
    isPaused: gdriveIsPaused,
    queueLength: gdriveQueue.length,
  });
  const totalExplorerFiles = folderExplorer?.summary?.totalFiles || 0;

  const liveActivityNode = (
    <GDriveLiveActivityStrip
      t={t}
      isScanning={isScanning}
      isSyncing={isSyncing}
      gdriveIsPaused={gdriveIsPaused}
      gdriveScanPhase={gdriveScanPhase}
      gdriveScanInfo={gdriveScanInfo}
      liveScannedCount={liveScannedItems?.length || 0}
      showLiveScanFeed={showLiveScanFeed}
      onToggleLiveScanFeed={() => setShowLiveScanFeed((prev) => !prev)}
      gdriveTotalCount={gdriveTotalCount}
      gdriveSyncedCount={gdriveSyncedCount}
      gdrivePendingCount={gdriveQueue.length}
      gdriveCurrentSyncFile={gdriveCurrentSyncFile}
      gdriveCurrentSyncSpeedBps={gdriveCurrentSyncSpeedBps}
      gdriveActiveTasks={gdriveActiveTasks}
      telegramFloodWaitSec={telegramFloodWaitSec}
      inlineHeader={Boolean(activeHeaderSlotEl)}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--gd-bg)]">
      {!gdriveConnected ? (
        <div className="flex-1 overflow-auto p-6 flex flex-col items-center">
          <div className="w-full max-w-xl my-auto gd-settings-card bg-[var(--gd-surface)] border border-[var(--gd-border)] rounded-2xl shadow-sm p-6">
            <GDriveAuthForm
              t={t}
              initialClientId={gdriveClientId}
              initialClientSecret={gdriveClientSecret}
              connectGDrive={connectGDrive}
              connecting={gdriveConnecting}
              authUrl={gdriveAuthUrl}
              cancelConnect={cancelGDriveConnect}
              syncTargetChatId={syncTargetChatId}
              syncTargets={syncTargets}
              onSyncTargetChange={handleSyncTargetChange}
              switchingSyncTarget={switchingSyncTarget}
              onReuseSession={reuseGDriveSession}
              reusingSession={reusingSession}
            />
          </div>
        </div>
      ) : (
        <>
          {/* Unified Workspace Header */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[var(--gd-surface)] px-4 pb-3 pt-1">
            {/* Left: 2 Primary Workspace Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label={t('gdriveSection')}>
              <button
                type="button"
                onClick={() => selectWorkspaceTab('cache')}
                aria-pressed={workspaceTab === 'cache'}
                className={`h-9 px-3.5 rounded-full border transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap ${
                  workspaceTab === 'cache'
                    ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30 font-semibold'
                    : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                }`}
              >
                <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                </svg>
                <span>{t('gdriveTabFilesFolders')}</span>
                {totalExplorerFiles > 0 && (
                  <span
                    className={`text-xs px-1.5 py-0.5 rounded-full font-semibold tabular-nums leading-none ${
                      workspaceTab === 'cache'
                        ? 'bg-[var(--gd-primary)]/15 text-[var(--gd-primary)]'
                        : 'bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
                    }`}
                  >
                    {totalExplorerFiles.toLocaleString()}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => selectWorkspaceTab('activity')}
                aria-pressed={workspaceTab === 'activity'}
                className={`h-9 px-3.5 rounded-full border transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap ${
                  workspaceTab === 'activity'
                    ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30 font-semibold'
                    : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                }`}
              >
                <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                <span>{t('gdriveTabActivity')}</span>
                {gdriveQueue.length > 0 && (
                  <span className="text-xs px-1.5 py-0.5 rounded-full font-semibold tabular-nums leading-none bg-amber-500/15 text-amber-700 dark:text-amber-300">
                    {gdriveQueue.length.toLocaleString()}
                  </span>
                )}
                {gdriveErrors.length > 0 && (
                  <span className="text-xs px-1.5 py-0.5 rounded-full font-semibold tabular-nums leading-none bg-red-500/15 text-red-600 dark:text-red-400">
                    {gdriveErrors.length.toLocaleString()}
                  </span>
                )}
              </button>
            </div>

            {/* Right: Optional Secondary Scan, Single Tier-1 Primary CTA, Settings Gear */}
            <div className="flex items-center gap-2 shrink-0">
              {/* Secondary Scan Button (shown alongside Start Sync or Resume) */}
              {(headerMode === 'start-sync' || headerMode === 'resume') && (
                <div className="relative group/tip">
                  <button
                    type="button"
                    disabled={repairBusy}
                    onClick={handleScanNow}
                    aria-label={t('gdriveScanAllTitle')}
                    className="h-9 px-3 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] hover:bg-[var(--gd-surface-hover)] text-[var(--gd-text)] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                    <span className="hidden sm:inline">{t(repairBusy ? 'gdriveRepairBusy' : 'gdriveBtnScanDrive')}</span>
                  </button>
                  <FloatingTooltip label={t('gdriveScanAllTitle')} />
                </div>
              )}

              {/* Single Priority Primary / Active State Control */}
              {headerMode === 'stop-scan' && (
                <button
                  type="button"
                  onClick={handleAbortScan}
                  className="h-9 px-3.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                  <span>{t('gdriveScanStop')}</span>
                </button>
              )}

              {headerMode === 'pause' && (
                <div className="relative group/tip">
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    aria-label={t('gdriveTooltipPause')}
                    className="h-9 px-3.5 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] hover:bg-[var(--gd-surface-hover)] text-[var(--gd-text)] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <svg className="h-5 w-5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="6" y="5" width="4" height="14" rx="1.25" />
                      <rect x="14" y="5" width="4" height="14" rx="1.25" />
                    </svg>
                    <span>{t('gdriveStatsPause')}</span>
                  </button>
                  <FloatingTooltip label={t('gdriveTooltipPause')} />
                </div>
              )}

              {headerMode === 'resume' && (
                <div className="relative group/tip">
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    aria-label={t('gdriveTooltipResume')}
                    className="h-9 px-3.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <svg className="h-4 w-4 shrink-0 fill-current" viewBox="0 0 24 24">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    <span>{t('gdriveStatsResume')}</span>
                  </button>
                  <FloatingTooltip label={t('gdriveTooltipResume')} />
                </div>
              )}

              {headerMode === 'start-sync' && (
                <button
                  type="button"
                  onClick={handleStartSync}
                  className="h-9 px-3.5 rounded-xl bg-[var(--gd-primary)] hover:opacity-90 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-opacity cursor-pointer shadow-xs"
                >
                  <svg className="h-4 w-4 shrink-0 fill-current" viewBox="0 0 24 24">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                  <span>{t('gdriveBtnSyncWithCount', { count: gdriveQueue.length })}</span>
                </button>
              )}

              {headerMode === 'scan' && (
                <div className="relative group/tip">
                  <button
                    type="button"
                    disabled={repairBusy}
                    onClick={handleScanNow}
                    aria-label={t('gdriveScanAllTitle')}
                    className="h-9 px-3.5 rounded-xl bg-[var(--gd-primary)] hover:opacity-90 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-opacity cursor-pointer shadow-xs"
                  >
                    <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                    <span>{t(repairBusy ? 'gdriveRepairBusy' : 'gdriveBtnScanDrive')}</span>
                  </button>
                  <FloatingTooltip label={t('gdriveScanAllTitle')} />
                </div>
              )}

              {/* Settings Drawer Trigger */}
              <div className="relative group/tip">
                <button
                  type="button"
                  onClick={() => setShowSettingsDrawer(true)}
                  aria-label={t('gdriveSettingsDrawerTooltip')}
                  className="h-9 w-9 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                </button>
                <FloatingTooltip label={t('gdriveSettingsDrawerTooltip')} />
              </div>
            </div>
          </div>

          {/* Error Alert Banner */}
          {gdriveLastError && (() => {
            const lower = String(gdriveLastError).toLowerCase();
            const isDriveAuthError = Boolean(
              (lower.includes('invalid_grant') ||
                lower.includes('unauthorized') ||
                lower.includes('invalid credentials') ||
                lower.includes('token refresh failed') ||
                lower.includes('401')) &&
                !lower.includes('vault'),
            );
            const isVaultTargetError = Boolean(
              lower.includes('vault') || lower.includes('shared vault'),
            );

            return (
              <div
                className={`shrink-0 px-4 py-2 border-b flex items-center justify-between gap-3 text-xs ${
                  isDriveAuthError
                    ? 'bg-red-500/10 border-red-500/20 text-red-600 dark:text-red-400'
                    : 'bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                  <span className="truncate font-medium">{gdriveLastError}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {isDriveAuthError ? (
                    <button
                      type="button"
                      onClick={handleReconnect}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors cursor-pointer"
                    >
                      <span>{t('gdriveBtnReconnect')}</span>
                    </button>
                  ) : isVaultTargetError ? (
                    <button
                      type="button"
                      onClick={() => handleSyncTargetChange('')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer"
                    >
                      <span>{t('gdriveBtnResetTargetPersonal')}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={handleClearLastError}
                    className="p-1 rounded-md text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                    aria-label={t('gdriveBtnDismissError')}
                  >
                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Live Activity Strip: portaled next to Google Drive in DriveTopBar when available */}
          {isActive ? (activeHeaderSlotEl ? createPortal(liveActivityNode, activeHeaderSlotEl) : liveActivityNode) : null}

          {/* Attached Expandable Scan Details (directly below the strip) */}
          {isScanning && showLiveScanFeed && (
            <GDriveLiveScanFeed
              t={t}
              items={liveScannedItems}
              filesFound={gdriveScanInfo?.filesFound || 0}
              scanPhase={gdriveScanPhase}
              onClose={() => setShowLiveScanFeed(false)}
            />
          )}

          {/* Main Workspace Area */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden px-3 pb-2.5 pt-1.5">
            {workspaceTab === 'cache' && (
              <GDriveCacheExplorerTab
                isActive={isActive}
                t={t}
                folderExplorer={folderExplorer}
                onRescanVault={handleRescanSyncTargetVault}
                onCancelRescanVault={handleCancelRescanVault}
                rescanBusy={vaultRescanBusy}
                rescanProgress={rescanProgress}
                scanPhase={gdriveScanPhase}
              />
            )}

            {workspaceTab === 'activity' && (
              <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden">
                {/* Header: Sub-tabs + Live Telemetry + Density + Global Action */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-[var(--gd-surface)] px-3.5 py-2 border-b border-[var(--gd-border)] text-xs">
                  <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => selectActivitySubTab('queue')}
                      className={`h-8 px-3 rounded-lg border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                        activitySubTab === 'queue'
                          ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30 font-semibold'
                          : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                      }`}
                    >
                      <span>{t('gdriveTabQueue')}</span>
                      {gdriveQueue.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-xs font-semibold tabular-nums bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          {gdriveQueue.length.toLocaleString()}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => selectActivitySubTab('errors')}
                      className={`h-8 px-3 rounded-lg border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                        activitySubTab === 'errors'
                          ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30 font-semibold'
                          : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                      }`}
                    >
                      <span>{t('gdriveTabErrors')}</span>
                      {gdriveErrors.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-xs font-semibold tabular-nums bg-red-500/15 text-red-600 dark:text-red-400">
                          {gdriveErrors.length.toLocaleString()}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => selectActivitySubTab('history')}
                      className={`h-8 px-3 rounded-lg border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                        activitySubTab === 'history'
                          ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30 font-semibold'
                          : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                      }`}
                    >
                      <span>{t('gdriveTabHistory')}</span>
                      {gdriveRecentSynced.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-xs font-semibold tabular-nums bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          {gdriveRecentSynced.length.toLocaleString()}
                        </span>
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activitySubTab === 'queue' && gdriveQueue.length > 0 && (
                      <button
                        type="button"
                        className="h-8 px-2.5 rounded-lg border border-[var(--gd-border)] hover:bg-red-500/10 hover:border-red-500/30 text-red-500 font-semibold transition-colors cursor-pointer"
                        onClick={handleClearQueue}
                      >
                        {t('gdriveSyncQueueClearAll')}
                      </button>
                    )}

                    {activitySubTab === 'errors' && gdriveErrors.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="h-8 px-2.5 rounded-lg bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border border-[var(--gd-primary)]/25 font-semibold hover:bg-[var(--gd-primary)]/20 transition-colors cursor-pointer"
                          onClick={async () => {
                            const res = await handleRetryAll();
                            if (res?.ok) {
                              selectActivitySubTab('queue');
                            }
                          }}
                        >
                          {t('gdriveSyncErrorActionRetryAll')}
                        </button>
                        <button
                          type="button"
                          className="h-8 px-2.5 rounded-lg border border-[var(--gd-border)] hover:bg-red-500/10 hover:border-red-500/30 text-red-500 font-semibold transition-colors cursor-pointer"
                          onClick={async () => {
                            await confirm(t('gdriveClearAllErrorsConfirm'), {
                              title: t('gdriveBtnClearAll'),
                              confirmLabel: t('gdriveBtnClearAll'),
                              busyLabel: t('processing'),
                              variant: 'danger',
                              onConfirm: async () => {
                                await window.televault?.gdrive?.clearErrors();
                                setSelectedErrorIds(new Set());
                                if (lastSelectedErrorRef) lastSelectedErrorRef.current = null;
                              },
                            });
                          }}
                        >
                          {t('gdriveBtnClearAll')}
                        </button>
                      </div>
                    )}

                    {activitySubTab === 'history' && gdriveRecentSynced.length > 0 && (
                      <button
                        type="button"
                        className="h-8 px-2.5 rounded-lg border border-[var(--gd-border)] hover:bg-red-500/10 hover:border-red-500/30 text-red-500 font-semibold transition-colors cursor-pointer"
                        onClick={async () => {
                          await confirm(t('gdriveClearAllHistoryConfirm'), {
                            title: t('gdriveBtnClearAll'),
                            confirmLabel: t('gdriveBtnClearAll'),
                            busyLabel: t('processing'),
                            variant: 'danger',
                            onConfirm: async () => {
                              await window.televault?.gdrive?.clearHistory();
                              setSelectedHistoryIds(new Set());
                              if (lastSelectedHistoryRef) lastSelectedHistoryRef.current = null;
                            },
                          });
                        }}
                      >
                        {t('gdriveBtnClearAll')}
                      </button>
                    )}
                  </div>
                </div>

                {/* Contextual Second Bar: Bulk Selection OR Search + Stage Filters */}
                {activeSelection.selectedCount > 0 ? (
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-[var(--gd-primary-light)]/60 px-3.5 py-2 border-b border-[var(--gd-primary)]/25 text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="font-semibold text-[var(--gd-primary)] tabular-nums">
                        {t('gdriveSelectedFilesCount', { n: activeSelection.selectedCount })}
                      </span>
                      <button
                        type="button"
                        disabled={deletingSelected}
                        className="h-7 px-2.5 rounded-lg text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface)] font-medium transition-colors cursor-pointer disabled:opacity-50"
                        onClick={handleClearActiveSelection}
                      >
                        {t('gdriveBtnDeselect')}
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      {activitySubTab === 'errors' && (
                        <button
                          type="button"
                          disabled={deletingSelected}
                          className="h-8 px-3 rounded-lg bg-[var(--gd-surface)] text-[var(--gd-primary)] border border-[var(--gd-primary)]/30 font-semibold hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer disabled:opacity-50"
                          onClick={async () => {
                            const ids = errorSelection.selectedIds;
                            if (typeof handleRetryErrors === 'function') {
                              await handleRetryErrors(ids);
                            } else {
                              for (const id of ids) {
                                await handleRetryFile(id);
                              }
                            }
                            setSelectedErrorIds(new Set());
                            if (lastSelectedErrorRef) lastSelectedErrorRef.current = null;
                          }}
                        >
                          {t('gdriveBtnRetrySelectedCount', { count: errorSelection.selectedCount })}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={deletingSelected}
                        className="h-8 px-3 rounded-lg bg-[var(--gd-surface)] hover:bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/30 font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                        onClick={handleDeleteActiveSelection}
                      >
                        {deletingSelected ? (
                          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                        ) : (
                          <IconClose className="h-3.5 w-3.5" />
                        )}
                        <span>{t('gdriveBtnDeleteSelectedCount', { count: activeSelection.selectedCount })}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 bg-[var(--gd-surface-elevated)]/65 px-3.5 py-2 border-b border-[var(--gd-border)]/70 text-xs">
                    <div className="relative flex-1 min-w-[200px] max-w-md">
                      <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gd-text-secondary)]" />
                      <input
                        type="search"
                        value={activitySearch}
                        onChange={(e) => setActivitySearch(e.target.value)}
                        placeholder={t('gdriveActivitySearchPlaceholder')}
                        aria-label={t('gdriveActivitySearchPlaceholder')}
                        className="h-8 w-full rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] pl-8 pr-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)] outline-none focus:border-[var(--gd-primary)] focus:ring-2 focus:ring-[var(--gd-primary)]/20"
                      />
                    </div>
                    {activitySubTab === 'queue' && (
                      <SettingsSelect
                        value={activityStageFilter}
                        onChange={(val) => setActivityStageFilter(val)}
                        ariaLabel={t('gdriveColStatus')}
                        options={[
                          { value: 'all', label: t('gdriveActivityFilterAll') },
                          { value: 'drive', label: t('gdriveActivityFilterDrive') },
                          { value: 'telegram', label: t('gdriveActivityFilterTelegram') },
                          { value: 'waiting', label: t('gdriveActivityFilterWaiting') },
                        ]}
                        className="shrink-0"
                        style={{ width: '175px' }}
                        size="sm"
                      />
                    )}
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-hidden">
                  {activitySubTab === 'queue' && (
                    <GDriveQueueTab
                      t={t}
                      gdriveQueue={gdriveQueue}
                      selectedQueueIds={selectedQueueIds}
                      setSelectedQueueIds={setSelectedQueueIds}
                      visibleQueueCount={visibleQueueCount}
                      setVisibleQueueCount={setVisibleQueueCount}
                      lastSelectedRef={lastSelectedRef}
                      applyQueueSelection={applyQueueSelection}
                      handleSelectionClick={handleSelectionClick}
                      gdriveActiveTasks={gdriveActiveTasks}
                      gdriveCurrentSyncFile={gdriveCurrentSyncFile}
                      gdriveCurrentSyncProgress={gdriveCurrentSyncProgress}
                      gdriveCurrentSyncSpeedBps={gdriveCurrentSyncSpeedBps}
                      gdriveSyncPhase={gdriveSyncPhase}
                      gdriveDownloadProgress={gdriveDownloadProgress}
                      gdriveUploadProgress={gdriveUploadProgress}
                      handleScanNow={handleScanNow}
                      isScanning={isScanning}
                      searchQuery={activitySearch}
                      stageFilter={activityStageFilter}
                    />
                  )}

                  {activitySubTab === 'errors' && (
                    <GDriveErrorsTab
                      t={t}
                      gdriveErrors={gdriveErrors}
                      selectedErrorIds={selectedErrorIds}
                      setSelectedErrorIds={setSelectedErrorIds}
                      visibleErrorsCount={visibleErrorsCount}
                      setVisibleErrorsCount={setVisibleErrorsCount}
                      lastSelectedErrorRef={lastSelectedErrorRef}
                      applyErrorSelection={applyErrorSelection}
                      handleSelectionClick={handleSelectionClick}
                      handleRetryFile={handleRetryFile}
                      searchQuery={activitySearch}
                    />
                  )}

                  {activitySubTab === 'history' && (
                    <GDriveHistoryTab
                      t={t}
                      gdriveRecentSynced={gdriveRecentSynced}
                      selectedHistoryIds={selectedHistoryIds}
                      setSelectedHistoryIds={setSelectedHistoryIds}
                      visibleHistoryCount={visibleHistoryCount}
                      setVisibleHistoryCount={setVisibleHistoryCount}
                      lastSelectedHistoryRef={lastSelectedHistoryRef}
                      applyHistorySelection={applyHistorySelection}
                      handleSelectionClick={handleSelectionClick}
                      searchQuery={activitySearch}
                    />
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Slide-over Settings Drawer */}
          <GDriveSettingsDrawer
            isOpen={showSettingsDrawer}
            onClose={() => setShowSettingsDrawer(false)}
            t={t}
            gdriveEmail={gdriveEmail}
            syncTargetChatId={syncTargetChatId}
            handleSyncTargetChange={handleSyncTargetChange}
            switchingSyncTarget={switchingSyncTarget}
            syncTargets={syncTargets}
            gdrivePollInterval={gdrivePollInterval}
            handlePollIntervalChange={handlePollIntervalChange}
            gdriveConflictPolicy={gdriveConflictPolicy}
            handleConflictPolicyChange={handleConflictPolicyChange}
            autoSyncAfterScan={autoSyncAfterScan}
            handleAutoSyncAfterScanChange={handleAutoSyncAfterScanChange}
            handleSaveFilters={handleSaveFilters}
            gdriveIgnoredExtensions={gdriveIgnoredExtensions}
            setGdriveIgnoredExtensions={setGdriveIgnoredExtensions}
            gdriveAllowedExtensions={gdriveAllowedExtensions}
            setGdriveAllowedExtensions={setGdriveAllowedExtensions}
            gdriveTempDir={gdriveTempDir}
            setGdriveTempDir={setGdriveTempDir}
            showToast={showToast}
            setShowGDrivePicker={setShowGDrivePicker}
            gdriveSubs={gdriveSubs}
            toggleSub={toggleSub}
            removeSub={removeSub}
            disconnectGDrive={disconnectGDrive}
            gdriveDisconnecting={gdriveDisconnecting}
            alignBusy={alignBusy}
            alignProgress={alignProgress}
            handleAlignVaultPaths={handleAlignVaultPaths}
          />
        </>
      )}

      {showGDrivePicker && (
        <GDriveFilePicker
          onConfirm={handleAddGDriveSubs}
          onCancel={() => setShowGDrivePicker(false)}
        />
      )}
    </div>
  );
}

export default GDriveSyncScreen;
