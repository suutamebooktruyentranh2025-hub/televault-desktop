import { useState, useEffect, useCallback, useRef } from 'react';
import { useI18n } from '../../context/I18nContext';
import { useDialog } from '../../context/DialogContext';
import { useToast } from '../../context/ToastContext';
import { formatVaultEditError } from '../../utils/vaultEditError';
import { retryGDriveErrorsSequentially } from '../../utils/retryGDriveErrors';
import { reconcileSelection } from '../../utils/gdriveSelection';
import {
  resolvePreScanRepairAction,
  resolveGDriveTargetLabel,
} from '../../utils/gdriveWorkspaceState';
import { loadInitialGDriveState, stopGDriveScan } from '../../utils/gdriveStatusLoader';
import { useGDriveFolderExplorer } from './useGDriveFolderExplorer';

function formatDriveError(t, error) {
  if (error === 'drive_trash_unverified') return t('gdriveTrashUnverified');
  if (error === 'Verification timed out') return t('gdriveVerificationTimeout');
  return error;
}

export function useGDriveSyncState() {
  const { t } = useI18n();
  const { confirm, alert } = useDialog();
  const { showToast } = useToast();

  const [initialLoading, setInitialLoading] = useState(true);
  const [gdriveConnected, setGdriveConnected] = useState(false);
  const [syncTargetChatId, setSyncTargetChatId] = useState('');
  const folderExplorer = useGDriveFolderExplorer({ gdriveConnected, syncTargetChatId });
  const [gdriveEmail, setGdriveEmail] = useState('');
  const [gdriveClientId, setGdriveClientId] = useState('');
  const [gdriveClientSecret, setGdriveClientSecret] = useState('');
  const [gdriveSubs, setGdriveSubs] = useState([]);
  const [showGDrivePicker, setShowGDrivePicker] = useState(false);
  const [gdrivePollInterval, setGdrivePollInterval] = useState(300000);
  const [gdriveStatus, setGdriveStatus] = useState('disconnected');
  const [gdriveDisconnecting, setGdriveDisconnecting] = useState(false);
  const [gdriveIsPaused, setGdriveIsPaused] = useState(false);
  const [rawDriveError, setGdriveLastError] = useState(null);
  const gdriveLastError = formatDriveError(t, rawDriveError);
  const [gdrivePendingCount, setGdrivePendingCount] = useState(0);
  const [gdriveTotalCount, setGdriveTotalCount] = useState(0);
  const [gdriveSyncedCount, setGdriveSyncedCount] = useState(0);
  const [gdriveCurrentSyncFile, setGdriveCurrentSyncFile] = useState(null);
  const [gdriveCurrentSyncProgress, setGdriveCurrentSyncProgress] = useState(0);
  const [gdriveCurrentSyncSpeedBps, setGdriveCurrentSyncSpeedBps] = useState(0);
  const [gdriveSyncPhase, setGdriveSyncPhase] = useState(null);
  const [gdriveDownloadProgress, setGdriveDownloadProgress] = useState(0);
  const [gdriveUploadProgress, setGdriveUploadProgress] = useState(0);
  const [gdriveQueue, setGdriveQueue] = useState([]);
  const [gdriveActiveTasks, setGdriveActiveTasks] = useState([]);
  const [gdriveRecentSynced, setGdriveRecentSynced] = useState([]);
  const [gdriveScanPhase, setGdriveScanPhase] = useState(null);
  const [gdriveScanInfo, setGdriveScanInfo] = useState(null);
  const [gdriveIgnoredExtensions, setGdriveIgnoredExtensions] = useState('');
  const [gdriveAllowedExtensions, setGdriveAllowedExtensions] = useState('');
  const [gdriveTempDir, setGdriveTempDir] = useState('');
  const [gdriveConflictPolicy, setGdriveConflictPolicy] = useState('skip');
  const [autoSyncAfterScan, setAutoSyncAfterScan] = useState(true);
  const [isSharedSyncStore, setIsSharedSyncStore] = useState(false);
  const [syncTargets, setSyncTargets] = useState([]);
  const [reusingSession, setReusingSession] = useState(false);
  const [switchingSyncTarget, setSwitchingSyncTarget] = useState(false);
  const [vaultRescanBusy, setVaultRescanBusy] = useState(false);
  const [rescanProgress, setRescanProgress] = useState(0);

  useEffect(() => {
    if (!window.televault?.vault?.onScanProgress) return undefined;
    const unsub = window.televault.vault.onScanProgress((payload) => {
      if (typeof payload?.scanned === 'number') {
        setRescanProgress(payload.scanned);
      }
    });
    return () => unsub?.();
  }, []);
  const [gdriveErrors, setGdriveErrors] = useState([]);
  const [currentThrottle, setCurrentThrottle] = useState(null);
  const [telegramFloodWaitSec, setTelegramFloodWaitSec] = useState(0);
  const [checkConnBusy, setCheckConnBusy] = useState(false);
  const [repairBusy, setRepairBusy] = useState(false);
  const [alignBusy, setAlignBusy] = useState(false);
  const [alignProgress, setAlignProgress] = useState(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [liveScannedItems, setLiveScannedItems] = useState([]);
  const [activeSyncTab, setActiveSyncTab] = useState('cache');
  const [gdriveConnecting, setGdriveConnecting] = useState(false);
  const [gdriveAuthUrl, setGdriveAuthUrl] = useState(null);
  const [syncStarting, setSyncStarting] = useState(false);

  const isSyncing = syncStarting || (!gdriveIsPaused && (
    gdriveStatus === 'syncing' ||
    (Array.isArray(gdriveActiveTasks) && gdriveActiveTasks.length > 0) ||
    Boolean(gdriveCurrentSyncFile)
  ));

  useEffect(() => {
    const unsub = window.televault?.gdrive?.onAlignProgress?.((payload) => {
      setAlignProgress(payload);
    });
    return () => unsub?.();
  }, []);

  const handleAlignVaultPaths = useCallback(async () => {
    if (alignBusy || repairBusy || scanBusy || Boolean(gdriveScanPhase) || isSyncing) {
      showToast(t('gdriveAlignVaultBusyErr'), { variant: 'error' });
      return;
    }
    const align = window.televault?.gdrive?.alignVaultPaths;
    if (typeof align !== 'function') return;
    setAlignBusy(true);
    setAlignProgress(null);
    try {
      const plan = await align();
      if (plan?.busy) {
        showToast(t('gdriveAlignVaultBusyErr'), { variant: 'error' });
        return;
      }
      if (plan?.skipped) {
        showToast(t('errorGeneric'), { variant: 'error' });
        return;
      }
      if (!plan?.count) {
        showToast(t('gdriveAlignVaultNone'), { variant: 'info' });
        return;
      }
      await confirm(
        t('gdriveAlignVaultConfirm', { count: plan.count, skipped: plan.skippedDuplicates || 0 }),
        {
          title: t('gdriveAlignVaultTitle'),
          confirmLabel: t('gdriveAlignVaultBtn'),
          busyLabel: t('gdriveAlignVaultRunning'),
          variant: 'primary',
          onConfirm: async () => {
            setAlignProgress({ completed: 0, total: plan.count });
            const result = await align(plan.token);
            if (result?.busy) {
              showToast(t('gdriveAlignVaultBusyErr'), { variant: 'error' });
              return;
            }
            if (result?.stale) {
              showToast(t('errorGeneric'), { variant: 'error' });
              return;
            }
            if (result?.error) {
              showToast(`${t('gdriveAlignVaultDone', { completed: result.completed || 0, total: result.total || plan.count })} (${result.error})`, { variant: 'error' });
              return;
            }
            showToast(t('gdriveAlignVaultDone', { completed: result?.completed || 0, total: result?.total || plan.count }), { variant: 'success' });
          },
        },
      );
    } catch (err) {
      showToast(String(err?.message || err), { variant: 'error' });
    } finally {
      setAlignBusy(false);
      setAlignProgress(null);
    }
  }, [alignBusy, repairBusy, scanBusy, gdriveScanPhase, isSyncing, confirm, showToast, t]);

  const [selectedQueueIds, setSelectedQueueIds] = useState(new Set());
  const [selectedErrorIds, setSelectedErrorIds] = useState(new Set());
  const [selectedHistoryIds, setSelectedHistoryIds] = useState(new Set());
  const [deletingSelected, setDeletingSelected] = useState(false);
  const lastSelectedRef = useRef(null);
  const lastSelectedErrorRef = useRef(null);
  const lastSelectedHistoryRef = useRef(null);
  // The Drive index is committed before the background validation starts.
  const previewReady = gdriveScanPhase === 'reconciling' || gdriveScanPhase === 'applying';
  const previewShown = useRef(false);
  useEffect(() => {
    if (previewReady && !previewShown.current) folderExplorer.refresh();
    previewShown.current = previewReady;
  }, [previewReady, folderExplorer.refresh]);

  const stoppingRef = useRef(false);
  const scanActiveRef = useRef(false);
  const lastTargetsAuthKeyRef = useRef(null);

  const statusRevision = useRef(0);
  const load = useCallback(async () => {
    statusRevision.current++;
    await loadInitialGDriveState({
      getRevision: () => statusRevision.current,
      getStatus: () => window.televault?.gdrive?.getStatus(),
      getSyncTargets: () => window.televault?.gdrive?.getSyncTargets?.(),
      onStatus: (gdStatus) => {
        if (!gdStatus?.ok) return;
        setGdriveConnected(gdStatus.connected);
        setGdriveEmail(gdStatus.email || '');
        setGdriveSubs(gdStatus.subscriptions || []);
        setGdrivePollInterval(gdStatus.pollIntervalMs !== undefined ? gdStatus.pollIntervalMs : 300000);
        setGdriveStatus(gdStatus.status || 'disconnected');
        setGdriveIsPaused(gdStatus.isPaused || false);
        setGdriveLastError(gdStatus.lastError || null);
        setGdrivePendingCount(gdStatus.pendingCount || 0);
        setGdriveTotalCount(gdStatus.totalCount || 0);
        setGdriveSyncedCount(gdStatus.syncedCount || 0);
        setGdriveCurrentSyncFile(gdStatus.currentSyncFile || null);
        setGdriveCurrentSyncProgress(gdStatus.currentSyncProgress || 0);
        setGdriveCurrentSyncSpeedBps(gdStatus.speedBps || 0);
        setGdriveSyncPhase(gdStatus.syncPhase || null);
        setGdriveDownloadProgress(gdStatus.downloadProgress || 0);
        setGdriveUploadProgress(gdStatus.uploadProgress || 0);
        setGdriveQueue(gdStatus.syncQueue || []);
        setGdriveRecentSynced(gdStatus.recentSynced || []);
        setGdriveScanPhase(gdStatus.scanPhase || null);
        setGdriveScanInfo(gdStatus.scanInfo || null);
        setGdriveIgnoredExtensions(gdStatus.ignoredExtensions || '');
        setGdriveAllowedExtensions(gdStatus.allowedExtensions || '');
        setGdriveTempDir(gdStatus.tempDownloadDir || '');
        setGdriveConflictPolicy(gdStatus.conflictPolicy || 'skip');
        setAutoSyncAfterScan(gdStatus.autoSyncAfterScan !== false);
        setSyncTargetChatId(gdStatus.syncTargetChatId || '');
        setIsSharedSyncStore(Boolean(gdStatus.isSharedSyncStore));
        setGdriveErrors(gdStatus.syncErrors || []);
        setCurrentThrottle(gdStatus.throttleInfo || null);
        setTelegramFloodWaitSec(Number(gdStatus.telegramFloodWaitSec) || 0);
        if (Array.isArray(gdStatus.activeTasks)) setGdriveActiveTasks(gdStatus.activeTasks);
        if (gdStatus.clientId !== undefined) setGdriveClientId(gdStatus.clientId || '');
        if (gdStatus.clientSecret !== undefined) setGdriveClientSecret(gdStatus.clientSecret || '');
        if (gdStatus.authUrl !== undefined) setGdriveAuthUrl(gdStatus.authUrl || null);
        lastTargetsAuthKeyRef.current = `${Boolean(gdStatus.connected)}|${gdStatus.email || ''}|${gdStatus.syncTargetChatId || ''}`;
      },
      onTargets: (targetsRes) => {
        if (!targetsRes?.ok) return;
        setSyncTargets(targetsRes.targets || []);
        if (targetsRes.selectedChatId != null) setSyncTargetChatId(targetsRes.selectedChatId || '');
      },
      onError: (err) => {
        console.error('[useGDriveSyncState] Failed to load status:', err);
      },
      onDone: () => {
        setInitialLoading(false);
      },
    });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const applyScanProgress = (snapshot) => {
      setGdriveScanPhase(snapshot.scanPhase || null);
      setGdriveScanInfo(snapshot.scanInfo || null);
      if (Array.isArray(snapshot.scanInfo?.recentItems) && snapshot.scanInfo.recentItems.length > 0) {
        setLiveScannedItems((prev) => {
          const incoming = snapshot.scanInfo.recentItems;
          const seen = new Set(prev.map((x) => x.id));
          const newEntries = incoming.filter((x) => !seen.has(x.id));
          if (newEntries.length === 0) return prev;
          return [...newEntries, ...prev].slice(0, 200);
        });
      }
    };

    const unsub = window.televault?.gdrive?.onChanged((snapshot) => {
      if (snapshot) {
        statusRevision.current++;
        setInitialLoading(false);
        setGdriveConnected(snapshot.connected);
        setGdriveEmail(snapshot.email || '');
        setGdriveSubs(snapshot.subscriptions || []);
        setGdrivePollInterval(snapshot.pollIntervalMs !== undefined ? snapshot.pollIntervalMs : 300000);
        setGdriveStatus(snapshot.status || 'disconnected');
        setGdriveIsPaused(snapshot.isPaused || false);
        setGdriveLastError(snapshot.lastError || null);
        setGdrivePendingCount(snapshot.pendingCount || 0);
        setGdriveTotalCount(snapshot.totalCount || 0);
        setGdriveSyncedCount(snapshot.syncedCount || 0);
        setGdriveCurrentSyncFile(snapshot.currentSyncFile || null);
        setGdriveCurrentSyncProgress(snapshot.currentSyncProgress || 0);
        setGdriveCurrentSyncSpeedBps(snapshot.speedBps || 0);
        setGdriveSyncPhase(snapshot.syncPhase || null);
        setGdriveDownloadProgress(snapshot.downloadProgress || 0);
        setGdriveUploadProgress(snapshot.uploadProgress || 0);
        setGdriveQueue(snapshot.syncQueue || []);
        setGdriveRecentSynced(snapshot.recentSynced || []);
        applyScanProgress(snapshot);
        setGdriveIgnoredExtensions(snapshot.ignoredExtensions || '');
        setGdriveAllowedExtensions(snapshot.allowedExtensions || '');
        setGdriveTempDir(snapshot.tempDownloadDir || '');
        setGdriveConflictPolicy(snapshot.conflictPolicy || 'skip');
        if (snapshot.autoSyncAfterScan !== undefined) setAutoSyncAfterScan(snapshot.autoSyncAfterScan !== false);
        setSyncTargetChatId(snapshot.syncTargetChatId || '');
        setIsSharedSyncStore(Boolean(snapshot.isSharedSyncStore));
        setGdriveErrors(snapshot.syncErrors || []);
        setCurrentThrottle(snapshot.throttleInfo || null);
        setTelegramFloodWaitSec(Number(snapshot.telegramFloodWaitSec) || 0);
        if (Array.isArray(snapshot.activeTasks)) setGdriveActiveTasks(snapshot.activeTasks);
        if (snapshot.clientId !== undefined) setGdriveClientId(snapshot.clientId || '');
        if (snapshot.clientSecret !== undefined) setGdriveClientSecret(snapshot.clientSecret || '');
        const currentPhase = snapshot.scanPhase || null;
        if (currentPhase) {
          scanActiveRef.current = true;
        }

        // Detect background scan completion
        if (!stoppingRef.current && scanActiveRef.current && !currentPhase) {
          scanActiveRef.current = false;
          setScanBusy(false);
          if (snapshot.lastError) {
            showToast(formatDriveError(t, snapshot.lastError), { variant: 'error' });
          } else {
            showToast(t('gdriveToastScanDone'), { variant: 'success' });
          }
          if (typeof folderExplorer?.refresh === 'function') {
            void folderExplorer.refresh();
          }
        }
      }
      const nextTargetsAuthKey = snapshot
        ? `${Boolean(snapshot.connected)}|${snapshot.email || ''}|${snapshot.syncTargetChatId || ''}`
        : null;
      if (!snapshot?.scanPhase && nextTargetsAuthKey && nextTargetsAuthKey !== lastTargetsAuthKeyRef.current) {
        lastTargetsAuthKeyRef.current = nextTargetsAuthKey;
        void window.televault?.gdrive?.getSyncTargets?.().then((targetsRes) => {
          if (targetsRes?.ok) {
            setSyncTargets(targetsRes.targets || []);
            if (targetsRes.selectedChatId != null) setSyncTargetChatId(targetsRes.selectedChatId || '');
          }
        });
      }
    });

    const unsubProgress = window.televault?.gdrive?.onProgress?.((payload) => {
      if (!payload) return;
      if (payload.scanPhase) {
        scanActiveRef.current = true;
        applyScanProgress(payload);
        return;
      }
      if (payload.currentSyncFile !== undefined) {
        setGdriveCurrentSyncFile(payload.currentSyncFile || null);
      }
      if (typeof payload.currentSyncProgress === 'number') {
        setGdriveCurrentSyncProgress(payload.currentSyncProgress);
      }
      if (typeof payload.speedBps === 'number') {
        setGdriveCurrentSyncSpeedBps(payload.speedBps);
      }
      if (payload.syncPhase !== undefined) {
        setGdriveSyncPhase(payload.syncPhase || null);
      }
      if (typeof payload.downloadProgress === 'number') {
        setGdriveDownloadProgress(payload.downloadProgress);
      }
      if (typeof payload.uploadProgress === 'number') {
        setGdriveUploadProgress(payload.uploadProgress);
      }
      if (Array.isArray(payload.activeTasks)) {
        setGdriveActiveTasks(payload.activeTasks);
      }
    });

    const unsubShared = window.televault?.sharedVault?.onChanged?.(() => {
      void window.televault?.gdrive?.getSyncTargets?.().then((targetsRes) => {
        if (targetsRes?.ok) {
          setSyncTargets(targetsRes.targets || []);
          if (targetsRes.selectedChatId != null) setSyncTargetChatId(targetsRes.selectedChatId || '');
        }
      });
    });

    return () => {
      unsub?.();
      unsubProgress?.();
      unsubShared?.();
    };
  }, []);

  async function connectGDrive(overrideClientId, overrideClientSecret) {
    const cid = (overrideClientId !== undefined ? overrideClientId : gdriveClientId)?.trim();
    const csecret = (overrideClientSecret !== undefined ? overrideClientSecret : gdriveClientSecret)?.trim();
    if (!cid || !csecret) {
      showToast(t('gdriveToastEnterCredentials'), { variant: 'error' });
      return { ok: false };
    }
    if (cid !== gdriveClientId) setGdriveClientId(cid);
    if (csecret !== gdriveClientSecret) setGdriveClientSecret(csecret);
    setGdriveConnecting(true);
    try {
      const res = await window.televault?.gdrive?.connect(cid, csecret);
      if (!res?.ok) {
        if (!res?.error?.includes?.('hủy') && !res?.error?.includes?.('cancel')) {
          showToast(t('gdriveToastConnectError', { error: res?.error || 'Unknown error' }), { variant: 'error' });
        }
        return res;
      }
      return res;
    } finally {
      setGdriveConnecting(false);
      setGdriveAuthUrl(null);
    }
  }

  async function cancelGDriveConnect() {
    setGdriveConnecting(false);
    setGdriveAuthUrl(null);
    await window.televault?.gdrive?.cancelConnect?.();
  }

  async function disconnectGDrive(opts) {
    if (gdriveDisconnecting) return;
    setGdriveDisconnecting(true);
    try {
      const payload = (opts && typeof opts === 'object' && !('nativeEvent' in opts) && !('target' in opts))
        ? opts
        : undefined;
      const res = await window.televault?.gdrive?.disconnect(payload);
      if (res?.busy) {
        showToast(t('gdriveWaitForScan'), { variant: 'info' });
        return res;
      }
      if (res?.ok === false && res?.error) {
        showToast(t('gdriveToastDisconnectError', { error: res.error }), { variant: 'error' });
      } else if (!payload?.silent) {
        showToast(t('gdriveToastDisconnected'), { variant: 'info' });
      }
      return res;
    } catch (err) {
      console.error('[GDrive] Disconnect failed:', err);
      showToast(t('gdriveToastDisconnectError', { error: String(err?.message || err) }), { variant: 'error' });
    } finally {
      setGdriveDisconnecting(false);
    }
  }

  const handleReconnect = useCallback(async () => {
    await disconnectGDrive({ silent: true });
  }, []);

  async function toggleSub(driveId, enabled) {
    const res = await window.televault?.gdrive?.toggleSubscription(driveId, enabled);
    if (res?.busy) showToast(t('gdriveWaitForScan'), { variant: 'info' });
  }

  async function removeSub(driveId) {
    const res = await window.televault?.gdrive?.removeSubscription(driveId);
    if (res?.busy) showToast(t('gdriveWaitForScan'), { variant: 'info' });
  }

  async function handlePollIntervalChange(val) {
    const ms = Number(val);
    setGdrivePollInterval(ms);
    await window.televault?.gdrive?.setPollInterval(ms);
  }

  async function handleConflictPolicyChange(policy) {
    setGdriveConflictPolicy(policy);
    const save_result = await window.televault?.gdrive?.setConflictPolicy(policy);
    if (!save_result?.ok) {
      showToast(t('gdriveConflictPolicySaveError'), { variant: 'error' });
      await load();
    }
  }

  async function handleClearLastError() {
    setGdriveLastError(null);
    await window.televault?.gdrive?.clearLastError?.();
  }

  async function handleSyncTargetChange(chatId) {
    if (switchingSyncTarget || reusingSession) return;
    setSwitchingSyncTarget(true);
    try {
      const save_result = await window.televault?.gdrive?.setSyncTarget?.(chatId);
      if (!save_result?.ok) {
        showToast(save_result?.busy ? t('gdriveWaitForScan') : save_result?.error || t('gdriveSyncTargetSaveError'), { variant: 'error' });
        await load();
        return;
      }
      setSyncTargetChatId(save_result.syncTargetChatId ?? chatId);
      const targetLabel = resolveGDriveTargetLabel(chatId, syncTargets, t('gdriveSyncTargetPersonal'));
      if (save_result.reusedAuthEmail != null) {
        const msg = save_result.reusedAuthEmail
          ? t('gdriveSyncTargetSwitchedReusedAuth', { target: targetLabel, email: save_result.reusedAuthEmail })
          : t('gdriveSyncTargetSwitchedReusedAuthNoEmail', { target: targetLabel });
        showToast(msg, { variant: 'success' });
      } else if (save_result.connected) {
        showToast(t('gdriveSyncTargetSwitched', { target: targetLabel }), { variant: 'success' });
      }
      await load();
    } catch (err) {
      showToast(String(err?.message || err) || t('gdriveSyncTargetSaveError'), { variant: 'error' });
      await load();
    } finally {
      setSwitchingSyncTarget(false);
    }
  }

  async function reuseGDriveSession(sourceChatId) {
    if (reusingSession || switchingSyncTarget) return { ok: false };
    setReusingSession(true);
    try {
      const res = await window.televault?.gdrive?.reuseSession?.(sourceChatId);
      if (!res?.ok) {
        showToast(res?.error || t('gdriveReuseSessionError'), { variant: 'error' });
        await load();
        return res || { ok: false };
      }
      const msg = res.email
        ? t('gdriveReuseSessionSuccess', { email: res.email })
        : t('gdriveReuseSessionSuccessNoEmail');
      showToast(msg, { variant: 'success' });
      await load();
      return res;
    } catch (err) {
      showToast(String(err?.message || err) || t('gdriveReuseSessionError'), { variant: 'error' });
      await load();
      return { ok: false, error: String(err?.message || err) };
    } finally {
      setReusingSession(false);
    }
  }

  async function handleRescanSyncTargetVault() {
    if (vaultRescanBusy) return;
    setVaultRescanBusy(true);
    setRescanProgress(0);
    try {
      const res = await window.televault?.gdrive?.rescanSyncTargetVault?.();
      if (res?.ok) {
        showToast(t('gdriveRescanVaultDone', {
          files: res.fileCount ?? 0,
          messages: res.scanned ?? 0,
        }));
        await load();
        if (typeof folderExplorer?.refresh === 'function') {
          void folderExplorer.refresh();
        }
      } else if (res?.aborted) {
        showToast(t('rescanVaultCancelled'), { variant: 'info' });
      } else {
        showToast(res?.error || t('gdriveRescanVaultError'), { variant: 'error' });
      }
    } catch (e) {
      if (e?.name === 'AbortError' || String(e?.message || e).toLowerCase().includes('abort')) {
        showToast(t('rescanVaultCancelled'), { variant: 'info' });
      } else {
        showToast(String(e?.message || e) || t('gdriveRescanVaultError'), { variant: 'error' });
      }
    } finally {
      setVaultRescanBusy(false);
      setRescanProgress(0);
    }
  }

  async function handleCancelRescanVault() {
    await window.televault?.gdrive?.cancelRescanVault?.();
  }


  async function handleCheckConnection() {
    if (checkConnBusy) return;
    setCheckConnBusy(true);
    try {
      const res = await window.televault?.gdrive?.checkConnection?.();
      if (res?.ok) {
        showToast(t('gdriveCheckConnectionSuccess', { email: res.email || '', ms: res.latencyMs || 0 }), { variant: 'success' });
        await load();
      } else {
        showToast(res?.error || t('gdriveCheckConnectionError'), { variant: 'error' });
        await load();
      }
    } catch (err) {
      showToast(String(err?.message || err) || t('gdriveCheckConnectionError'), { variant: 'error' });
    } finally {
      setCheckConnBusy(false);
    }
  }

  async function handleScanNow() {
    if (repairBusy || scanBusy || Boolean(gdriveScanPhase) || isSyncing) return;
    setRepairBusy(true);
    try {
      const repair = window.televault?.gdrive?.repairPaths;
      if (typeof repair === 'function') {
        let plan;
        try {
          plan = await repair();
        } catch (err) {
          console.warn('[useGDriveSyncState] pre-scan repair check skipped:', err);
          plan = null;
        }
        const decision = resolvePreScanRepairAction(plan);
        if (decision.action === 'abort') {
          showToast(t(decision.toastKey), { variant: 'info' });
          await load();
          return;
        }
        if (decision.action === 'prompt') {
          let repairAlertMessage = null;
          let shouldAbortScan = false;
          await confirm(t('gdriveRepairPrompt', plan), {
            title: t('gdriveRepairTitle'),
            confirmLabel: t('confirmAction'),
            busyLabel: t('processing'),
            variant: 'primary',
            onConfirm: async () => {
              try {
                const result = await repair(plan.token);
                if (result?.stale || result?.busy) {
                  repairAlertMessage = t('gdriveRepairStale');
                  shouldAbortScan = true;
                  return;
                }
                const summary = t('gdriveRepairSummary', { count: result.completed, total: plan.total });
                const reason = result.error && formatVaultEditError(t, result.error);
                repairAlertMessage = [summary, reason].filter(Boolean).join('\n');
                if (result.error) shouldAbortScan = true;
              } catch (err) {
                repairAlertMessage = String(err?.message || err);
                shouldAbortScan = true;
              }
            },
          });
          if (repairAlertMessage) {
            alert(t('gdriveRepairTitle'), repairAlertMessage);
          }
          if (shouldAbortScan) return;
        }
      }
    } finally {
      setRepairBusy(false);
    }
    setScanBusy(true);
    scanActiveRef.current = true;
    setLiveScannedItems([]);
    try {
      const res = await window.televault?.gdrive?.scanNow?.({ forceIndex: true });
      if (res && !res.ok) {
        scanActiveRef.current = false;
        setScanBusy(false);
        if (!res.error?.toLowerCase().includes('abort')) {
          showToast(res.error || t('gdriveScanError'), { variant: 'error' });
        }
      }
    } catch (err) {
      scanActiveRef.current = false;
      setScanBusy(false);
      if (!String(err?.message || err).toLowerCase().includes('abort')) {
        showToast(String(err?.message || err) || t('gdriveScanError'), { variant: 'error' });
      }
    }
  }

  async function handleAbortScan() {
    try {
      const stopped = await stopGDriveScan({
        stopping: stoppingRef, active: scanActiveRef, setBusy: setScanBusy,
        abort: () => window.televault?.gdrive?.abortScan?.(),
      });
      if (!stopped) return;
      showToast(t('gdriveToastScanStopped'), { variant: 'info' });
      await load();
    } catch {
      showToast(t('gdriveAbortError'), { variant: 'error' });
      await load();
    }
  }

  async function handleStartSync() {
    setSyncStarting(true);
    try {
      const conn = await window.televault?.gdrive?.checkConnection?.();
      if (conn && !conn.ok) {
        showToast(conn.error || t('gdriveCheckConnectionError'), { variant: 'error' });
        await load();
        return;
      }
      const res = await window.televault?.gdrive?.startSync?.();
      if (res && !res.ok) {
        showToast(res.error || t('gdriveStartSyncError'), { variant: 'error' });
        await load();
        return;
      }
      await load();
    } catch (err) {
      showToast(String(err?.message || err) || t('gdriveStartSyncError'), { variant: 'error' });
      await load();
    } finally {
      setSyncStarting(false);
    }
  }

  async function handleAutoSyncAfterScanChange(enabled) {
    setAutoSyncAfterScan(enabled);
    const res = await window.televault?.gdrive?.setAutoSyncAfterScan?.(enabled);
    if (!res?.ok) {
      await load();
    }
  }

  async function handleTogglePause() {
    await window.televault?.gdrive?.setPaused(!gdriveIsPaused);
  }

  async function handleSaveFilters() {
    const res = await window.televault?.gdrive?.setFilters(gdriveIgnoredExtensions, gdriveAllowedExtensions);
    const res2 = await window.televault?.gdrive?.setTempDir(gdriveTempDir);
    if (res?.ok && res2?.ok) {
      showToast(t('gdriveFiltersSavedAlert'));
    } else {
      showToast(t('gdriveToastFilterSaveError'), { variant: 'error' });
    }
  }

  async function handleAddGDriveSubs(subs) {
    setShowGDrivePicker(false);
    for (const sub of subs) {
      await window.televault?.gdrive?.addSubscription(sub);
    }
  }

  async function handleRetryFile(driveFileId) {
    const res = window.televault?.gdrive?.retryErrors
      ? await window.televault.gdrive.retryErrors([driveFileId])
      : await window.televault?.gdrive?.retryFile(driveFileId);
    if (!res?.ok) {
      showToast(t('gdriveToastRetryError', { error: res?.error || 'Unknown error' }), { variant: 'error' });
    } else {
      showToast(t('gdriveToastRetrySingleEnqueued'), { variant: 'success' });
    }
    return res;
  }

  async function handleRetryErrors(driveFileIds) {
    const ids = Array.isArray(driveFileIds) ? driveFileIds : [driveFileIds].filter(Boolean);
    if (ids.length === 0) return { ok: true, enqueuedCount: 0 };
    const res = window.televault?.gdrive?.retryErrors
      ? await window.televault.gdrive.retryErrors(ids)
      : await window.televault?.gdrive?.retryAllErrors?.();
    if (!res?.ok) {
      showToast(t('gdriveToastRetryError', { error: res?.error || 'Unknown error' }), { variant: 'error' });
    } else {
      const count = res.enqueuedCount !== undefined ? res.enqueuedCount : ids.length;
      showToast(t('gdriveToastRetryEnqueuedCount', { count }), { variant: 'success' });
    }
    return res;
  }

  async function handleRetryAll() {
    let res;
    if (typeof window.televault?.gdrive?.retryAllErrors === 'function') {
      res = await window.televault.gdrive.retryAllErrors();
    } else if (typeof window.televault?.gdrive?.retryErrors === 'function') {
      res = await window.televault.gdrive.retryErrors(gdriveErrors.map(e => e.driveFileId));
    } else {
      await retryGDriveErrorsSequentially(
        gdriveErrors,
        (drive_file_id) => window.televault?.gdrive?.retryFile(drive_file_id),
      );
      res = { ok: true, enqueuedCount: gdriveErrors.length };
    }
    if (!res?.ok) {
      showToast(t('gdriveToastRetryError', { error: res?.error || 'Unknown error' }), { variant: 'error' });
    } else {
      const count = res.enqueuedCount !== undefined ? res.enqueuedCount : gdriveErrors.length;
      showToast(t('gdriveToastRetryEnqueuedCount', { count }), { variant: 'success' });
    }
    return res;
  }

  const makeSelectionHandler = (setSelectedIds, lastRef) => {
    return (key, { additive, range }, orderedKeys) => {
      if (!key) {
        setSelectedIds(new Set());
        lastRef.current = null;
        return;
      }

      if (range && lastRef.current && orderedKeys.length > 0) {
        const from = orderedKeys.indexOf(lastRef.current);
        const to = orderedKeys.indexOf(key);
        if (from >= 0 && to >= 0) {
          const lo = Math.min(from, to);
          const hi = Math.max(from, to);
          const newIds = new Set();
          for (const entryKey of orderedKeys.slice(lo, hi + 1)) {
            newIds.add(entryKey);
          }
          setSelectedIds(newIds);
          lastRef.current = key;
          return;
        }
      }

      if (additive) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
      } else {
        setSelectedIds(new Set([key]));
      }
      lastRef.current = key;
    };
  };

  const applyQueueSelection = useCallback(makeSelectionHandler(setSelectedQueueIds, lastSelectedRef), []);
  const applyErrorSelection = useCallback(makeSelectionHandler(setSelectedErrorIds, lastSelectedErrorRef), []);
  const applyHistorySelection = useCallback(makeSelectionHandler(setSelectedHistoryIds, lastSelectedHistoryRef), []);

  useEffect(() => {
    setSelectedQueueIds((prev) => {
      const next = reconcileSelection(prev, gdriveQueue, (item) => item.driveFileId);
      if (next.size === 0) lastSelectedRef.current = null;
      return next;
    });
  }, [gdriveQueue]);

  useEffect(() => {
    setSelectedErrorIds((prev) => {
      const next = reconcileSelection(prev, gdriveErrors, (item) => item.driveFileId);
      if (next.size === 0) lastSelectedErrorRef.current = null;
      return next;
    });
  }, [gdriveErrors]);

  useEffect(() => {
    setSelectedHistoryIds((prev) => {
      const next = reconcileSelection(prev, gdriveRecentSynced, (item) => item.driveFileId);
      if (next.size === 0) lastSelectedHistoryRef.current = null;
      return next;
    });
  }, [gdriveRecentSynced]);

  const handleDeleteSelectedQueue = useCallback(async (ids) => {
    const validIds = Array.isArray(ids) ? [...new Set(ids.filter(Boolean))] : [];
    if (validIds.length === 0 || deletingSelected) return { ok: true, removedCount: 0 };
    setDeletingSelected(true);
    try {
      let res;
      if (typeof window.televault?.gdrive?.removeQueueBatch === 'function') {
        res = await window.televault.gdrive.removeQueueBatch(validIds);
      } else {
        for (const id of validIds) {
          res = await window.televault?.gdrive?.removeQueueItem?.(id);
          if (res?.ok === false) break;
        }
      }
      if (res?.ok === false) {
        showToast(res?.error || t('gdriveToastDeleteSelectedError'), { variant: 'error' });
        return res;
      }
      showToast(t('gdriveToastQueueDeletedCount', { count: res?.removedCount ?? validIds.length }), { variant: 'success' });
      setSelectedQueueIds(new Set());
      lastSelectedRef.current = null;
      return res || { ok: true, removedCount: validIds.length };
    } catch (err) {
      showToast(String(err?.message || err) || t('gdriveToastDeleteSelectedError'), { variant: 'error' });
      return { ok: false, error: String(err?.message || err) };
    } finally {
      setDeletingSelected(false);
    }
  }, [deletingSelected, showToast, t]);

  const handleDeleteSelectedErrors = useCallback(async (ids) => {
    const validIds = Array.isArray(ids) ? [...new Set(ids.filter(Boolean))] : [];
    if (validIds.length === 0 || deletingSelected) return { ok: true, removedCount: 0 };
    setDeletingSelected(true);
    try {
      let res;
      if (typeof window.televault?.gdrive?.removeErrorsBatch === 'function') {
        res = await window.televault.gdrive.removeErrorsBatch(validIds);
      } else {
        for (const id of validIds) {
          res = await window.televault?.gdrive?.removeErrorItem?.(id);
          if (res?.ok === false) break;
        }
      }
      if (res?.ok === false) {
        showToast(res?.error || t('gdriveToastDeleteSelectedError'), { variant: 'error' });
        return res;
      }
      showToast(t('gdriveToastErrorsDeletedCount', { count: res?.removedCount ?? validIds.length }), { variant: 'success' });
      setSelectedErrorIds(new Set());
      lastSelectedErrorRef.current = null;
      return res || { ok: true, removedCount: validIds.length };
    } catch (err) {
      showToast(String(err?.message || err) || t('gdriveToastDeleteSelectedError'), { variant: 'error' });
      return { ok: false, error: String(err?.message || err) };
    } finally {
      setDeletingSelected(false);
    }
  }, [deletingSelected, showToast, t]);

  const handleDeleteSelectedHistory = useCallback(async (ids) => {
    const validIds = Array.isArray(ids) ? [...new Set(ids.filter(Boolean))] : [];
    if (validIds.length === 0 || deletingSelected) return { ok: true, removedCount: 0 };
    setDeletingSelected(true);
    try {
      let res;
      if (typeof window.televault?.gdrive?.removeHistoryBatch === 'function') {
        res = await window.televault.gdrive.removeHistoryBatch(validIds);
      } else {
        for (const id of validIds) {
          res = await window.televault?.gdrive?.removeHistoryItem?.(id);
          if (res?.ok === false) break;
        }
      }
      if (res?.ok === false) {
        showToast(res?.error || t('gdriveToastDeleteSelectedError'), { variant: 'error' });
        return res;
      }
      showToast(t('gdriveToastHistoryDeletedCount', { count: res?.removedCount ?? validIds.length }), { variant: 'success' });
      setSelectedHistoryIds(new Set());
      lastSelectedHistoryRef.current = null;
      return res || { ok: true, removedCount: validIds.length };
    } catch (err) {
      showToast(String(err?.message || err) || t('gdriveToastDeleteSelectedError'), { variant: 'error' });
      return { ok: false, error: String(err?.message || err) };
    } finally {
      setDeletingSelected(false);
    }
  }, [deletingSelected, showToast, t]);

  const handleSelectionClick = useCallback(
    (e, key, orderedKeys, applySelection) => {
      e.stopPropagation();
      const modifiers = {
        additive: e.metaKey || e.ctrlKey,
        range: e.shiftKey,
      };

      if (e.target.closest('.gd-row-action') || e.target.closest('.gd-row-actions') || e.target.closest('.gd-row-checkbox')) {
        return;
      }

      if (modifiers.additive || modifiers.range) {
        applySelection(key, modifiers, orderedKeys);
      } else {
        applySelection(key, { additive: false, range: false }, orderedKeys);
      }
    },
    []
  );

  const handleSkipItem = useCallback(
    async (driveFileId) => {
      try {
        const res = await window.televault?.gdrive?.skipItem?.(driveFileId);
        if (res?.ok) {
          showToast(t('gdriveToastItemSkipped'), { variant: 'success' });
        } else {
          showToast(res?.error || t('gdriveToastItemSkipFailed'), { variant: 'error' });
        }
      } catch (err) {
        showToast(err.message, { variant: 'error' });
      }
    },
    [showToast, t]
  );

  return {
    t,
    confirm,
    showToast,
    initialLoading,
    gdriveConnected,
    gdriveEmail,
    gdriveClientId,
    setGdriveClientId,
    gdriveClientSecret,
    setGdriveClientSecret,
    gdriveSubs,
    showGDrivePicker,
    setShowGDrivePicker,
    gdrivePollInterval,
    gdriveStatus,
    gdriveIsPaused,
    gdriveLastError,
    gdrivePendingCount,
    gdriveTotalCount,
    gdriveSyncedCount,
    gdriveCurrentSyncFile,
    gdriveCurrentSyncProgress,
    gdriveCurrentSyncSpeedBps,
    gdriveSyncPhase,
    gdriveDownloadProgress,
    gdriveUploadProgress,
    gdriveQueue,
    gdriveActiveTasks,
    gdriveRecentSynced,
    gdriveScanPhase,
    gdriveScanInfo,
    gdriveIgnoredExtensions,
    setGdriveIgnoredExtensions,
    gdriveAllowedExtensions,
    setGdriveAllowedExtensions,
    gdriveTempDir,
    setGdriveTempDir,
    gdriveConflictPolicy,
    autoSyncAfterScan,
    syncTargetChatId,
    isSharedSyncStore,
    syncTargets,
    vaultRescanBusy,
    gdriveErrors,
    currentThrottle,
    telegramFloodWaitSec,
    activeSyncTab,
    setActiveSyncTab,
    selectedQueueIds,
    setSelectedQueueIds,
    selectedErrorIds,
    setSelectedErrorIds,
    selectedHistoryIds,
    setSelectedHistoryIds,
    deletingSelected,
    handleDeleteSelectedQueue,
    handleDeleteSelectedErrors,
    handleDeleteSelectedHistory,
    lastSelectedRef,
    lastSelectedErrorRef,
    lastSelectedHistoryRef,
    connectGDrive,
    cancelGDriveConnect,
    gdriveConnecting,
    gdriveDisconnecting,
    gdriveAuthUrl,
    disconnectGDrive,
    handleReconnect,
    handleClearLastError,
    toggleSub,
    removeSub,
    handlePollIntervalChange,
    handleConflictPolicyChange,
    handleSyncTargetChange,
    switchingSyncTarget,
    reuseGDriveSession,
    reusingSession,
    handleRescanSyncTargetVault,
    handleCancelRescanVault,
    rescanProgress,
    handleAutoSyncAfterScanChange,
    checkConnBusy,
    handleCheckConnection,
    repairBusy,
    alignBusy,
    alignProgress,
    handleAlignVaultPaths,
    scanBusy,
    liveScannedItems,
    setLiveScannedItems,
    handleScanNow,
    handleAbortScan,
    handleStartSync,
    handleTogglePause,
    handleSaveFilters,
    handleAddGDriveSubs,
    handleRetryFile,
    handleRetryErrors,
    handleRetryAll,
    handleSkipItem,
    applyQueueSelection,
    applyErrorSelection,
    applyHistorySelection,
    handleSelectionClick,
    cacheExplorer: null,
    folderExplorer,
    isSyncing,
    syncStarting,
  };
}
