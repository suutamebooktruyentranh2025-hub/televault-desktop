import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../context/I18nContext';
import { useDialog } from '../../context/DialogContext';
import { ActivityWorkspaceCard } from '../../components/ActivityWorkspaceCard';
import { SettingsSelect } from '../../components/SettingsSelect';
import { TooltipButton } from '../../components/TooltipButton';
import { IconClose, IconFolder } from '../../components/DriveIcons';
import { GDrivePaginationFooter } from '../gdrive/components/GDrivePaginationFooter';
import { formatSize, formatSpeed, formatEta } from '../../utils/format';
import { paginateItems } from '../../utils/pagination';
import {
  inspectSourceUrl,
  extractSourcesFromText,
  buildRequest,
  resolveVideoSizeForQuality,
  summarizeSelectedVideos,
  classifyYoutubeQueueRowStage,
  flattenYoutubeActivity,
  filterYoutubeActivityItems,
  resolveYoutubePipelineState,
  YOUTUBE_SINGLE_VIDEOS_FOLDER,
} from './model.js';
import { YoutubeThumbnail } from './YoutubeThumbnail.jsx';

export function translateYoutubeStatus(status, t) {
  const map = {
    queued: 'ytStatusQueued',
    scanning: 'ytStatusScanning',
    running: 'ytStatusRunning',
    pausing: 'ytStatusPausing',
    paused: 'ytStatusPaused',
    interrupted: 'ytStatusInterrupted',
    blocked: 'ytStatusBlocked',
    completed: 'ytStatusCompleted',
    partial: 'ytStatusPartial',
    failed: 'ytStatusFailed',
    cancelled: 'ytStatusCancelled',
    never_synced: 'ytStatusNeverSynced',
    idle: 'ytStatusIdle',
  };
  return t(map[status] || 'ytStatusQueued');
}

export function translateYoutubeError(code, t) {
  if (!code) return null;
  const map = {
    INVALID_URL: 'ytErrorInvalidUrl',
    INVALID_FOLDER: 'ytErrorInvalidFolder',
    MISSING_TARGET_VAULT: 'ytErrorMissingVault',
    TOOLS_MISSING: 'ytErrorToolsMissing',
    TOOLS_NOT_EXECUTABLE: 'ytErrorToolsInvalid',
    TOOLS_TIMEOUT: 'ytErrorToolsInvalid',
    TOOLS_INVALID: 'ytErrorToolsInvalid',
    TOOLS_VERSION_MISMATCH: 'ytErrorToolsInvalid',
    VAULT_READ_ONLY: 'ytErrorVaultReadOnly',
    VAULT_UNAVAILABLE: 'ytErrorVaultUnavailable',
    TVENC_LOCKED: 'ytErrorTvencLocked',
    ERR_INSUFFICIENT_DISK_SPACE: 'ytErrorDiskSpace',
    DUPLICATE_JOB: 'ytErrorDuplicateJob',
    PLAYLIST_LOCKED: 'ytErrorPlaylistLocked',
    CONFIRM_REQUIRED: 'ytErrorConfirmRequired',
    SESSION_CHANGED: 'ytErrorSessionChanged',
    NO_FORMAT: 'ytErrorNoFormat',
    VIDEO_PRIVATE: 'ytErrorVideoPrivate',
    LIVE_NOT_SUPPORTED: 'ytErrorLiveNotSupported',
    MERGE_FAILED: 'ytErrorMergeFailed',
    UPLOAD_FAILED: 'ytErrorUploadFailed',
    VERIFY_PENDING: 'ytErrorVerifyPending',
    RETRY_DISABLED: 'ytErrorRetryDisabled',
  };
  return t(map[code] || 'ytErrorGeneric');
}

function BugIcon({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 20q-2.075 0-3.65-1.263T6.25 15.5H4v-2h2.05q-.05-.25-.05-.5v-1H4v-2h2v-1q0-.25.05-.5H4v-2h2.8q.45-.75 1.075-1.312T9.3 4.3L7.9 2.9 9.3 1.5l1.95 1.95q.375-.075.75-.075t.75.075L14.7 1.5l1.4 1.4-1.4 1.4q.8.325 1.425.888T17.2 6.5H20v2h-2.05q.05.25.05.5v1h2v2h-2v1q0 .25-.05.5H20v2h-2.25q-.525 1.975-2.1 3.238T12 20Zm0-2q1.65 0 2.825-1.175T16 14V9q0-1.65-1.175-2.825T12 5Q10.35 5 9.175 6.175T8 9v5q0 1.65 1.175 2.825T12 18Zm-2-3h4v-2h-4v2Zm0-4h4V9h-4v2Z" />
    </svg>
  );
}

export function SyncTab({
  snapshot,
  vaultOptions = [],
  draftUrl,
  setDraftUrl,
  mixedScope,
  setMixedScope,
  activityMode,
  setActivityMode,
  urlInputRef,
  highlightJobId,
  onClearHighlight,
  onOpenPrefsDrawer,
  onOpenVaultFolder,
  onInspectPlaylistJob,
  onCancelJob,
  autoQueueEnabled = false,
  setAutoQueueEnabled,
  autoQueuePendingCount = 0,
  onEnqueueBatch,
  markClipboardHandled,
  send,
  error,
  onNotify,
}) {
  const { t, locale } = useI18n();
  const { confirm } = useDialog();
  const [inlineError, setInlineError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [inspectState, setInspectState] = useState({ status: 'idle', key: null, info: null, errorCode: null });
  const [inspectAttempt, setInspectAttempt] = useState(0);
  const [selectedVideoIds, setSelectedVideoIds] = useState(() => new Set());
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState(() => new Set());
  const [previewQuality, setPreviewQuality] = useState(1080);

  // Activity Workspace states (flat per-video, matching GDrive Activity)
  const [activitySearch, setActivitySearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [selectedQueueKeys, setSelectedQueueKeys] = useState(() => new Set());
  const [selectedErrorKeys, setSelectedErrorKeys] = useState(() => new Set());
  const [selectedHistoryKeys, setSelectedHistoryKeys] = useState(() => new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [errorDetailModal, setErrorDetailModal] = useState(null);
  const [errorCopied, setErrorCopied] = useState(false);
  const errorCopyTimerRef = useRef(null);

  const inspectSeqRef = useRef(0);
  const rowRefs = useRef(new Map());
  const scrollRef = useRef(null);

  useEffect(() => () => {
    if (errorCopyTimerRef.current) clearTimeout(errorCopyTimerRef.current);
  }, []);

  useEffect(() => {
    if (!errorDetailModal) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setErrorDetailModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [errorDetailModal]);

  const prefs = snapshot?.prefs || {
    chatId: vaultOptions[0]?.chatId ? String(vaultOptions[0].chatId) : '',
    quality: 1080,
    encrypt: false,
    customVideoFolder: null,
    customPlaylistFolder: null,
    tempDir: null,
  };

  const activeJob = snapshot?.active || null;
  const queued = snapshot?.queued || [];
  const progress = snapshot?.progress || null;
  const batchProgress = snapshot?.batchProgress || null;
  const isBusy = Boolean(activeJob || queued.length > 0);
  const toolsMissing = snapshot && snapshot.toolsStatus && !snapshot.toolsStatus.ok;

  const vaultName = useCallback((chatId) => {
    const found = vaultOptions.find((v) => String(v.chatId) === String(chatId));
    return found ? found.title : String(chatId || t('ytNoVaultSelected'));
  }, [vaultOptions, t]);

  const formatTime = useCallback((iso) => {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'vi-VN', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(iso));
    } catch {
      return String(iso);
    }
  }, [locale]);

  function openRowErrorDetail(row) {
    setErrorCopied(false);
    const code = row?.errorCode || 'UNKNOWN';
    const message = translateYoutubeError(code, t);
    setErrorDetailModal({
      title: row?.title || row?.videoId || '',
      videoId: row?.videoId || null,
      playlistTitle: row?.playlistTitle || null,
      errorCode: code,
      stage: row?.stage || '',
      message,
      rawDetail: row?.errorDetail || '',
      destination: `${vaultName(row?.config?.chatId)} · ${row?.config?.folder || ''}`,
      quality: row?.config?.quality ? `${row.config.quality}p` : '',
    });
  }

  function formatErrorDiagnosticText(detail) {
    if (!detail) return '';
    const lines = [
      `Title: ${detail.title}`,
      detail.playlistTitle ? `Playlist: ${detail.playlistTitle}` : null,
      detail.videoId ? `Video ID: ${detail.videoId}` : null,
      `Error Code: ${detail.errorCode}`,
      detail.stage ? `Stage: ${detail.stage}` : null,
      `Destination: ${detail.destination}`,
      detail.quality ? `Quality: ${detail.quality}` : null,
      `Message: ${detail.message}`,
      detail.rawDetail ? `\nDetails:\n${detail.rawDetail}` : null,
    ];
    return lines.filter(Boolean).join('\n');
  }

  async function handleCopyErrorDetail() {
    if (!errorDetailModal) return;
    const text = formatErrorDiagnosticText(errorDetailModal);
    try {
      await navigator.clipboard?.writeText(text);
      setErrorCopied(true);
      onNotify?.(t('ytCopiedErrorLabel'));
      if (errorCopyTimerRef.current) clearTimeout(errorCopyTimerRef.current);
      errorCopyTimerRef.current = setTimeout(() => setErrorCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  const batchSources = useMemo(() => {
    if (!draftUrl.trim()) return [];
    const { sources } = extractSourcesFromText(draftUrl, { defaultMixedScope: 'playlist' });
    return sources.length > 1 ? sources : [];
  }, [draftUrl]);

  const batchCounts = useMemo(() => {
    let playlists = 0;
    let videos = 0;
    for (const s of batchSources) {
      if (s.kind === 'playlist') playlists += 1;
      else videos += 1;
    }
    return { total: batchSources.length, playlists, videos };
  }, [batchSources]);

  const inspected = useMemo(() => {
    if (!draftUrl.trim() || batchSources.length > 1) return null;
    try {
      return { ok: true, data: inspectSourceUrl(draftUrl) };
    } catch {
      return { ok: false };
    }
  }, [draftUrl, batchSources.length]);

  const resolvedSource = useMemo(() => {
    if (!inspected?.ok) return null;
    const d = inspected.data;
    if (d.kind === 'channel_playlists') {
      return { kind: 'channel_playlists', id: d.channelId };
    }
    if (d.kind === 'mixed') {
      return mixedScope === 'playlist'
        ? { kind: 'playlist', id: d.playlistId }
        : { kind: 'video', id: d.videoId };
    }
    if (d.kind === 'playlist') return { kind: 'playlist', id: d.playlistId };
    return { kind: 'video', id: d.videoId };
  }, [inspected, mixedScope]);

  const resolvedSourceKey = resolvedSource ? `${resolvedSource.kind}:${resolvedSource.id}` : null;
  const sessionId = snapshot?.sessionId || null;

  const savedPlaylistMatch = useMemo(() => {
    if (!inspected?.ok) return null;
    const data = inspected.data;
    const pid = data.kind === 'playlist'
      ? data.playlistId
      : (data.kind === 'mixed' && mixedScope === 'playlist' ? data.playlistId : null);
    if (!pid) return null;
    return (snapshot?.playlists || []).find((p) => p.id === pid) || null;
  }, [inspected, mixedScope, snapshot?.playlists]);

  const inspectTargetChatId = String(
    savedPlaylistMatch?.config?.chatId || prefs.chatId || vaultOptions[0]?.chatId || '',
  ).trim();
  const inspectTargetFolder = savedPlaylistMatch?.config?.folder || prefs.customPlaylistFolder || '';

  useEffect(() => {
    if (!resolvedSource || !resolvedSourceKey || toolsMissing || !sessionId) {
      setInspectState({ status: 'idle', key: null, info: null, errorCode: null });
      return undefined;
    }

    const reqSeq = ++inspectSeqRef.current;
    setInspectState({ status: 'loading', key: resolvedSourceKey, info: null, errorCode: null });

    const timer = setTimeout(() => {
      const cmd = { type: 'inspect', source: resolvedSource };
      if (inspectTargetChatId) cmd.chatId = inspectTargetChatId;
      if (inspectTargetFolder) cmd.folder = inspectTargetFolder;
      Promise.resolve(send(cmd))
        .then((res) => {
          if (inspectSeqRef.current !== reqSeq) return;
          if (res?.ok && res.info) {
            setInspectState({ status: 'ready', key: resolvedSourceKey, info: res.info, errorCode: null });
          } else {
            setInspectState({
              status: 'error',
              key: resolvedSourceKey,
              info: null,
              errorCode: res?.errorCode || 'INSPECT_FAILED',
            });
          }
        })
        .catch(() => {
          if (inspectSeqRef.current !== reqSeq) return;
          setInspectState({
            status: 'error',
            key: resolvedSourceKey,
            info: null,
            errorCode: 'INSPECT_FAILED',
          });
        });
    }, 300);

    return () => {
      clearTimeout(timer);
    };
  }, [resolvedSourceKey, sessionId, toolsMissing, inspectAttempt, inspectTargetChatId, inspectTargetFolder]); // eslint-disable-line react-hooks/exhaustive-deps

  const previewInfo = inspectState.status === 'ready' && inspectState.key === resolvedSourceKey
    ? inspectState.info
    : null;
  const isInspecting = Boolean(resolvedSourceKey && inspectState.status === 'loading' && inspectState.key === resolvedSourceKey);

  useEffect(() => {
    setPreviewQuality(Number(prefs.quality) || 1080);
  }, [prefs.quality]);

  useEffect(() => {
    if (previewInfo?.kind === 'channel_playlists') {
      setSelectedVideoIds(new Set());
      const defaultSelected = (previewInfo.playlists || [])
        .filter((pl) => !pl.alreadyQueued && !pl.alreadyCompleted)
        .map((pl) => pl.id);
      setSelectedPlaylistIds(new Set(defaultSelected));
      return;
    }
    setSelectedPlaylistIds(new Set());
    if (!previewInfo?.videos?.length) {
      setSelectedVideoIds(new Set());
      return;
    }
    const selectable = previewInfo.videos
      .filter((v) => !v.isLive && v.availability !== 'private' && !v.alreadyInVault)
      .map((v) => v.id);
    setSelectedVideoIds(new Set(selectable));
  }, [previewInfo]);

  const isChannelPreview = previewInfo?.kind === 'channel_playlists';
  const channelPlaylists = useMemo(
    () => (isChannelPreview && Array.isArray(previewInfo?.playlists) ? previewInfo.playlists : []),
    [isChannelPreview, previewInfo],
  );
  const selectableChannelPlaylistIds = useMemo(
    () => channelPlaylists.filter((pl) => !pl.alreadyQueued).map((pl) => pl.id),
    [channelPlaylists],
  );
  const allChannelSelected = selectableChannelPlaylistIds.length > 0
    && selectableChannelPlaylistIds.every((id) => selectedPlaylistIds.has(id));
  const selectedChannelCount = useMemo(
    () => selectableChannelPlaylistIds.filter((id) => selectedPlaylistIds.has(id)).length,
    [selectableChannelPlaylistIds, selectedPlaylistIds],
  );

  function toggleSelectAllChannelPlaylists() {
    if (allChannelSelected) setSelectedPlaylistIds(new Set());
    else setSelectedPlaylistIds(new Set(selectableChannelPlaylistIds));
  }

  function toggleChannelPlaylistSelection(playlistId) {
    setSelectedPlaylistIds((prev) => {
      const next = new Set(prev);
      if (next.has(playlistId)) next.delete(playlistId);
      else next.add(playlistId);
      return next;
    });
  }

  const selectableVideoIds = useMemo(
    () => (previewInfo?.videos || [])
      .filter((v) => !v.isLive && v.availability !== 'private' && !v.alreadyInVault)
      .map((v) => v.id),
    [previewInfo],
  );
  const alreadyInVaultCount = useMemo(
    () => (previewInfo?.videos || []).filter((v) => v.alreadyInVault).length,
    [previewInfo],
  );
  const allSelected = selectableVideoIds.length > 0 && selectableVideoIds.every((id) => selectedVideoIds.has(id));
  const selectionSummary = useMemo(
    () => summarizeSelectedVideos(previewInfo?.videos || [], selectedVideoIds, previewQuality),
    [previewInfo, selectedVideoIds, previewQuality],
  );
  const canSubmitInspected = Boolean(
    previewInfo
    && !toolsMissing
    && !submitting
    && (isChannelPreview ? selectedChannelCount > 0 : selectionSummary.selectedCount > 0),
  );

  function toggleSelectAllPreview() {
    if (allSelected) setSelectedVideoIds(new Set());
    else setSelectedVideoIds(new Set(selectableVideoIds));
  }

  function toggleVideoSelection(videoId) {
    setSelectedVideoIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
  }

  function formatSizeBadge(sizeInfo) {
    if (!sizeInfo || sizeInfo.bytes == null || sizeInfo.bytes <= 0) return '';
    return sizeInfo.exact ? formatSize(sizeInfo.bytes) : `~${formatSize(sizeInfo.bytes)}`;
  }

  // Flat per-video activity rows (matching Google Drive Activity)
  const { queueRows, errorRows, historyRows } = useMemo(
    () => flattenYoutubeActivity(snapshot),
    [snapshot],
  );

  const filteredQueueRows = useMemo(
    () => filterYoutubeActivityItems(queueRows, {
      query: activitySearch,
      stageFilter,
      getTitle: (r) => `${r.title || ''} ${r.playlistTitle || ''}`,
      getDest: (r) => `${vaultName(r.config?.chatId)} ${r.config?.folder || ''}`,
      getStage: (r) => classifyYoutubeQueueRowStage(r, progress),
    }),
    [queueRows, activitySearch, stageFilter, vaultName, progress],
  );

  const filteredErrorRows = useMemo(
    () => filterYoutubeActivityItems(errorRows, {
      query: activitySearch,
      getTitle: (r) => `${r.title || ''} ${r.playlistTitle || ''}`,
      getDest: (r) => `${vaultName(r.config?.chatId)} ${r.config?.folder || ''} ${translateYoutubeError(r.errorCode, t) || ''}`,
    }),
    [errorRows, activitySearch, vaultName, t],
  );

  const filteredHistoryRows = useMemo(
    () => filterYoutubeActivityItems(historyRows, {
      query: activitySearch,
      getTitle: (r) => `${r.title || ''} ${r.playlistTitle || ''}`,
      getDest: (r) => `${vaultName(r.config?.chatId)} ${r.config?.folder || ''}`,
    }),
    [historyRows, activitySearch, vaultName],
  );

  useEffect(() => {
    setPage(1);
    if (activityMode !== 'queue') {
      rowRefs.current.clear();
    }
  }, [activityMode, activitySearch, stageFilter]);

  const currentList = activityMode === 'queue'
    ? filteredQueueRows
    : activityMode === 'errors'
      ? filteredErrorRows
      : filteredHistoryRows;

  const pagination = useMemo(() => paginateItems(currentList, page, pageSize), [currentList, page, pageSize]);

  // Selection helpers per tab
  const currentSelectedSet = activityMode === 'queue'
    ? selectedQueueKeys
    : activityMode === 'errors'
      ? selectedErrorKeys
      : selectedHistoryKeys;
  const setCurrentSelectedSet = activityMode === 'queue'
    ? setSelectedQueueKeys
    : activityMode === 'errors'
      ? setSelectedErrorKeys
      : setSelectedHistoryKeys;

  const currentKeys = useMemo(() => currentList.map((r) => r.key), [currentList]);
  const validSelectedKeys = useMemo(
    () => currentKeys.filter((k) => currentSelectedSet.has(k)),
    [currentKeys, currentSelectedSet],
  );
  const allRowsSelected = currentKeys.length > 0 && validSelectedKeys.length === currentKeys.length;
  const someRowsSelected = validSelectedKeys.length > 0 && validSelectedKeys.length < currentKeys.length;

  const toggleRowSelection = useCallback((key) => {
    setCurrentSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, [setCurrentSelectedSet]);

  const toggleAllRows = useCallback(() => {
    setCurrentSelectedSet((prev) => {
      const next = new Set(prev);
      if (allRowsSelected) currentKeys.forEach((k) => next.delete(k));
      else currentKeys.forEach((k) => next.add(k));
      return next;
    });
  }, [allRowsSelected, currentKeys, setCurrentSelectedSet]);

  const clearCurrentSelection = useCallback(() => {
    setCurrentSelectedSet(new Set());
  }, [setCurrentSelectedSet]);

  useEffect(() => {
    if (validSelectedKeys.length === 0) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') clearCurrentSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [validSelectedKeys.length, clearCurrentSelection]);

  useEffect(() => {
    if (!highlightJobId) return;
    const el = rowRefs.current.get(highlightJobId);
    if (el?.scrollIntoView) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = setTimeout(() => onClearHighlight?.(), 2400);
    return () => clearTimeout(timer);
  }, [highlightJobId, activityMode, onClearHighlight]);

  async function handlePaste(e) {
    const pasted = e.clipboardData?.getData('text') || '';
    if (!pasted.trim()) return;
    const { sources } = extractSourcesFromText(pasted, { defaultMixedScope: 'playlist' });
    if (sources.length === 0) return;

    if (autoQueueEnabled) {
      e.preventDefault();
      markClipboardHandled?.(pasted);
      setDraftUrl('');
      setInlineError(null);
      await onEnqueueBatch?.(sources, { origin: 'paste' });
      return;
    }

    if (sources.length > 1) {
      e.preventDefault();
      setDraftUrl(pasted.replace(/\s+/g, ' ').trim());
      setInlineError(null);
    }
  }

  async function handleAdd(e) {
    e.preventDefault();
    setInlineError(null);
    if (toolsMissing) {
      setInlineError(translateYoutubeError(snapshot.toolsStatus.errorCode || 'TOOLS_MISSING', t));
      return;
    }
    if (batchSources.length > 1) {
      setSubmitting(true);
      try {
        const res = await onEnqueueBatch?.(batchSources, { origin: 'batch' });
        if (res?.ok) {
          setDraftUrl('');
          setActivityMode('queue');
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (isChannelPreview) {
      const picked = selectableChannelPlaylistIds
        .filter((id) => selectedPlaylistIds.has(id))
        .map((id) => ({ kind: 'playlist', id }));
      if (picked.length === 0) return;
      setSubmitting(true);
      try {
        const res = await onEnqueueBatch?.(picked, { origin: 'channel' });
        if (res?.ok) {
          setDraftUrl('');
          setActivityMode('queue');
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (!canSubmitInspected) return;

    const isFullDefaultSelection = selectableVideoIds.length > 0
      && selectionSummary.selectedCount === selectableVideoIds.length
      && previewQuality === (savedPlaylistMatch?.config?.quality ?? prefs.quality);

    if (savedPlaylistMatch && isFullDefaultSelection) {
      const existingJob =
        (activeJob?.source?.kind === 'playlist' && activeJob?.source?.id === savedPlaylistMatch.id && activeJob) ||
        queued.find((j) => j.source?.kind === 'playlist' && j.source?.id === savedPlaylistMatch.id);
      if (existingJob) {
        onInspectPlaylistJob?.(existingJob.id);
        return;
      }
      setSubmitting(true);
      try {
        const res = await send({ type: 'syncPlaylist', playlistId: savedPlaylistMatch.id });
        if (res?.ok) {
          setDraftUrl('');
          setActivityMode('queue');
          onNotify?.(t('ytToastAddedToQueue'));
        } else {
          setInlineError(translateYoutubeError(res?.errorCode, t));
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const req = buildRequest(draftUrl, mixedScope, {
      chatId: savedPlaylistMatch?.config?.chatId || prefs.chatId || vaultOptions[0]?.chatId || '',
      quality: previewQuality,
      encrypt: savedPlaylistMatch ? savedPlaylistMatch.config.encrypt : prefs.encrypt,
      title: previewInfo?.title || '',
      selectedIds: previewInfo?.videos?.length > 1 ? Array.from(selectedVideoIds) : undefined,
      folder: savedPlaylistMatch?.config?.folder || undefined,
      customVideoFolder: prefs.customVideoFolder,
      customPlaylistFolder: prefs.customPlaylistFolder,
    });
    if (!req.ok) {
      setInlineError(translateYoutubeError(req.errorCode, t));
      return;
    }

    setSubmitting(true);
    try {
      const res = await send(req.command);
      if (res?.ok) {
        setDraftUrl('');
        setActivityMode('queue');
        onNotify?.(t('ytToastAddedToQueue'));
      } else {
        setInlineError(translateYoutubeError(res?.errorCode, t));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSavePlaylistOnly() {
    setInlineError(null);
    if (!inspected?.ok || !previewInfo) {
      setInlineError(t('ytErrorInvalidUrl'));
      return;
    }
    const data = inspected.data;
    const pid = data.kind === 'playlist'
      ? data.playlistId
      : (data.kind === 'mixed' && mixedScope === 'playlist' ? data.playlistId : null);
    if (!pid) return;
    const chatId = String(prefs.chatId || vaultOptions[0]?.chatId || '');
    if (!chatId) {
      setInlineError(t('ytErrorMissingVault'));
      return;
    }
    setSubmitting(true);
    try {
      const res = await send({
        type: 'savePlaylist',
        source: { kind: 'playlist', id: pid },
        title: previewInfo.title,
        config: {
          chatId,
          folder: prefs.customPlaylistFolder || '',
          quality: prefs.quality || 1080,
          encrypt: Boolean(prefs.encrypt),
        },
        expectedRevision: savedPlaylistMatch ? savedPlaylistMatch.revision : 0,
        confirmChange: Boolean(savedPlaylistMatch),
      });
      if (res?.ok) {
        onNotify?.(t('ytToastPlaylistSaved'));
      } else {
        setInlineError(translateYoutubeError(res?.errorCode, t));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function retryVideoRow(row) {
    if (!row) return false;
    if (row.item && row.videoId) {
      const res = await send({
        type: 'enqueue',
        source: { kind: 'video', id: row.videoId },
        title: row.title,
        config: {
          chatId: String(row.config?.chatId || ''),
          folder: String(row.config?.folder || ''),
          quality: Number(row.config?.quality) || 1080,
          encrypt: Boolean(row.config?.encrypt),
        },
      });
      return Boolean(res?.ok);
    }
    const res = await send({ type: 'retry', jobId: row.jobId });
    return Boolean(res?.ok);
  }

  async function handleRetryRow(row) {
    const destLabel = `${vaultName(row.config?.chatId)} · ${row.config?.folder || ''}`;
    await confirm(t('ytRetryConfirmBody', { dest: destLabel, count: 1 }), {
      title: t('ytRetryConfirmTitle'),
      confirmLabel: t('ytRetryAction'),
      busyLabel: t('processing'),
      variant: 'primary',
      onConfirm: async () => {
        const ok = await retryVideoRow(row);
        if (ok) {
          setActivityMode('queue');
          onNotify?.(t('ytToastAddedToQueue'));
        }
      },
    });
  }

  async function handleBulkRetryErrors(keys) {
    const targets = errorRows.filter((r) => keys.includes(r.key) && r.retryAllowed !== false);
    if (targets.length === 0) return;
    setBulkBusy(true);
    try {
      let okCount = 0;
      for (const r of targets) {
        if (await retryVideoRow(r)) okCount += 1;
      }
      if (okCount > 0) {
        setActivityMode('queue');
        onNotify?.(t('ytToastAddedToQueue'));
      }
      setSelectedErrorKeys(new Set());
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleClearQueue() {
    if (queued.length === 0) return;
    await confirm(t('ytBtnClearQueueConfirm'), {
      title: t('ytBtnClearQueue'),
      confirmLabel: t('ytBtnClearQueue'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        for (const j of queued) {
          await send({ type: 'cancel', jobId: j.id });
        }
        setSelectedQueueKeys(new Set());
      },
    });
  }

  async function handleBulkCancelQueue() {
    if (validSelectedKeys.length === 0) return;
    const uniqueJobIds = Array.from(
      new Set(queueRows.filter((r) => validSelectedKeys.includes(r.key)).map((r) => r.jobId)),
    );
    setBulkBusy(true);
    try {
      for (const jobId of uniqueJobIds) {
        await send({ type: 'cancel', jobId });
      }
      setSelectedQueueKeys(new Set());
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleRemoveSingleRow(row, scope) {
    if (!row?.isTerminal) return;
    const res = await send({
      type: 'removeJobItems',
      items: [{ jobId: row.jobId, videoId: row.item ? row.videoId : null }],
    });
    if (res?.ok) {
      const setter = scope === 'errors' ? setSelectedErrorKeys : setSelectedHistoryKeys;
      setter((prev) => {
        if (!prev.has(row.key)) return prev;
        const next = new Set(prev);
        next.delete(row.key);
        return next;
      });
    }
  }

  async function handleBulkDeleteRecent(scope) {
    const sourceRows = scope === 'errors' ? errorRows : historyRows;
    const targets = sourceRows.filter((r) => validSelectedKeys.includes(r.key) && r.isTerminal);
    if (targets.length === 0) return;
    await confirm(t('ytDeleteSelectedConfirm', { count: targets.length }), {
      title: t('ytBtnDeleteSelected', { count: targets.length }),
      confirmLabel: t('ytBtnDeleteSelected', { count: targets.length }),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        setBulkBusy(true);
        try {
          const res = await send({
            type: 'removeJobItems',
            items: targets.map((r) => ({ jobId: r.jobId, videoId: r.item ? r.videoId : null })),
          });
          if (res?.ok) {
            if (scope === 'errors') setSelectedErrorKeys(new Set());
            else setSelectedHistoryKeys(new Set());
          }
        } finally {
          setBulkBusy(false);
        }
      },
    });
  }

  async function handleClearRecent(scope) {
    const message = scope === 'errors' ? t('ytClearErrorsConfirm') : t('ytClearHistoryConfirm');
    await confirm(message, {
      title: t('ytBtnClearAll'),
      confirmLabel: t('ytBtnClearAll'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        const res = await send({ type: 'clearRecent', scope });
        if (res?.ok) {
          if (scope === 'errors') setSelectedErrorKeys(new Set());
          else setSelectedHistoryKeys(new Set());
        }
      },
    });
  }

  const isPlaylistInput = inspected?.ok && (
    inspected.data.kind === 'playlist' || (inspected.data.kind === 'mixed' && mixedScope === 'playlist')
  );

  const retryableErrorRows = useMemo(
    () => errorRows.filter((r) => r.retryAllowed !== false),
    [errorRows],
  );
  const terminalErrorCount = useMemo(
    () => errorRows.filter((r) => r.isTerminal).length,
    [errorRows],
  );
  const terminalHistoryCount = useMemo(
    () => historyRows.filter((r) => r.isTerminal).length,
    [historyRows],
  );

  const qualityOptions = useMemo(() => {
    if (!previewInfo) return [];
    return [1080, 720, 480, 360].map((q) => {
      const qSum = summarizeSelectedVideos(previewInfo.videos || [], selectedVideoIds, q);
      const labelSize = formatSizeBadge({ bytes: qSum.totalBytes, exact: qSum.exact });
      return { value: String(q), label: labelSize ? `${q}p · ${labelSize}` : `${q}p` };
    });
  }, [previewInfo, selectedVideoIds]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderPipelineBar = (pipeline, speedVal, uploaderLabel = null, uploaderType = null) => {
    const toneStyles = pipeline.tone === 'warning'
      ? {
          dot: 'bg-amber-500',
          text: 'text-amber-600 dark:text-amber-400',
          bar: 'bg-amber-500',
        }
      : pipeline.tone === 'success'
        ? {
            dot: 'bg-emerald-500',
            text: 'text-emerald-600 dark:text-emerald-400',
            bar: 'bg-emerald-500',
          }
        : {
            dot: 'bg-[var(--gd-primary)]',
            text: 'text-[var(--gd-primary)]',
            bar: 'bg-[var(--gd-primary)]',
          };

    const readoutText = pipeline.indeterminate
      ? (pipeline.badgeText || '')
      : (speedVal ? `${pipeline.percent}% · ${speedVal}` : `${pipeline.percent}%`);

    return (
      <div className="min-w-0 space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-xs min-w-0">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--gd-text)]">
            <span className={`h-1.5 w-1.5 shrink-0 animate-pulse rounded-full ${toneStyles.dot}`} />
            <span className="truncate">{t(pipeline.detailKey)}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {pipeline.stage === 'upload' && uploaderLabel && (
              <span
                className={`max-w-[110px] truncate rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none ${
                  uploaderType === 'bot'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
                }`}
                title={uploaderLabel}
              >
                {uploaderLabel}
              </span>
            )}
            {readoutText && (
              <span className={`shrink-0 font-semibold tabular-nums ${toneStyles.text}`}>
                {readoutText}
              </span>
            )}
          </div>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700/60">
          {pipeline.indeterminate ? (
            <div className={`h-full rounded-full tv-indeterminate-bar ${toneStyles.bar}`} />
          ) : (
            <div
              className={`h-full w-full origin-left rounded-full transition-transform duration-200 will-change-transform ${toneStyles.bar}`}
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, (Number(pipeline.percent) || 0) / 100))})` }}
            />
          )}
        </div>
        <div className="flex flex-nowrap items-center gap-x-2.5 overflow-hidden whitespace-nowrap text-[11px]">
          {pipeline.steps.map((step) => {
            if (step.status === 'done') {
              return (
                <span key={step.id} className="inline-flex items-center gap-1 font-medium text-[var(--gd-text)]">
                  <span className="text-emerald-600 dark:text-emerald-400" aria-hidden="true">✓</span>
                  <span>{t(step.labelKey)}</span>
                </span>
              );
            }
            if (step.status === 'active') {
              return (
                <span key={step.id} className="inline-flex items-center gap-1 font-semibold text-[var(--gd-text)]">
                  <span className={toneStyles.text} aria-hidden="true">◉</span>
                  <span>{t(step.labelKey)}</span>
                </span>
              );
            }
            return (
              <span key={step.id} className="inline-flex items-center gap-1 text-[var(--gd-text-secondary)]">
                <span aria-hidden="true">○</span>
                <span>{t(step.labelKey)}</span>
              </span>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-2.5 overflow-hidden">
      {toolsMissing && (
        <div className="shrink-0 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          {t('ytToolsUnavailableBanner', { reason: translateYoutubeError(snapshot.toolsStatus.errorCode, t) })}
        </div>
      )}

      {/* Compact URL Input & Inspect Preview Card */}
      <article className="shrink-0 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] p-3.5 shadow-xs">
        <form onSubmit={handleAdd} className="flex flex-wrap items-center gap-2.5">
          <div className="flex h-9 min-w-[240px] flex-1 items-center gap-2 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 transition-shadow focus-within:border-[var(--gd-primary)] focus-within:ring-2 focus-within:ring-[var(--gd-primary)]/20">
            <svg className="h-4 w-4 shrink-0 text-[var(--gd-text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
            </svg>
            <input
              ref={urlInputRef}
              type="text"
              value={draftUrl}
              onChange={(e) => {
                setDraftUrl(e.target.value);
                setInlineError(null);
              }}
              placeholder={autoQueueEnabled ? t('ytUrlPlaceholderAutoQueue') : t('ytUrlPlaceholder')}
              onPaste={handlePaste}
              className="w-full bg-transparent text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)]/70 outline-none"
            />
            {draftUrl && (
              <button
                type="button"
                onClick={() => {
                  setDraftUrl('');
                  setInlineError(null);
                }}
                aria-label={t('ytClearUrlLabel')}
                className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)]"
              >
                <IconClose className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {isPlaylistInput && !savedPlaylistMatch && (
            <button
              type="button"
              disabled={!canSubmitInspected}
              onClick={handleSavePlaylistOnly}
              className="h-9 cursor-pointer whitespace-nowrap rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] px-3.5 text-xs font-medium text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('ytSavePlaylistOnly')}
            </button>
          )}

          <button
            type="submit"
            disabled={batchSources.length > 1 ? Boolean(toolsMissing || submitting) : !canSubmitInspected}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--gd-primary)] px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--gd-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
            </svg>
            <span>
              {batchSources.length > 1
                ? t('ytBatchAddAction', { count: batchCounts.total })
                : isChannelPreview
                  ? t('ytChannelAddSelectedAction', { count: selectedChannelCount })
                  : (isInspecting ? t('ytInspectingShort') : (isBusy ? t('ytAddToQueue') : t('ytSyncNow')))}
            </span>
          </button>
        </form>

        {batchSources.length > 1 && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--gd-primary)]/25 bg-[var(--gd-primary-light)] px-3 py-2 text-xs text-[var(--gd-primary)]">
            <span className="font-medium">
              {t('ytBatchDetectedSummary', {
                count: batchCounts.total,
                playlists: batchCounts.playlists,
                videos: batchCounts.videos,
              })}
            </span>
          </div>
        )}

        {(batchProgress || autoQueuePendingCount > 0) && (() => {
          const total = batchProgress?.total || 0;
          const processed = batchProgress?.processed || 0;
          const hasDeterminate = total > 0 && !batchProgress?.expanding;
          const percent = hasDeterminate ? Math.max(0, Math.min(100, Math.round((processed / total) * 100))) : null;
          const showMeta = Boolean(batchProgress && ((batchProgress.skipped || 0) > 0 || (batchProgress.failed || 0) > 0));
          const label = batchProgress?.expanding && total === 0
            ? t('ytAutoQueueExpandingChannel')
            : total > 0
              ? t('ytAutoQueueProgress', { processed, total })
              : t('ytAutoQueueProcessing', { count: autoQueuePendingCount });
          return (
            <div className="mt-2.5 space-y-1.5 rounded-xl border border-[var(--gd-primary)]/25 bg-[var(--gd-primary-light)] px-3 py-2 text-xs text-[var(--gd-primary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2 font-medium">
                  <span className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[var(--gd-primary)] border-t-transparent" />
                  <span className="truncate">{label}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2 tabular-nums">
                  {showMeta && (
                    <span className="text-[11px] font-normal text-[var(--gd-text-secondary)]">
                      {t('ytAutoQueueProgressMeta', {
                        added: batchProgress.added || 0,
                        skipped: batchProgress.skipped || 0,
                        failed: batchProgress.failed || 0,
                      })}
                    </span>
                  )}
                  {percent != null && (
                    <span className="font-semibold">{percent}%</span>
                  )}
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gd-primary)]/15">
                {percent != null ? (
                  <div
                    className="h-full rounded-full bg-[var(--gd-primary)] transition-[width] duration-200"
                    style={{ width: `${percent}%` }}
                  />
                ) : (
                  <div className="h-full rounded-full bg-[var(--gd-primary)] tv-indeterminate-bar" />
                )}
              </div>
            </div>
          );
        })()}

        {autoQueueEnabled && !batchProgress && autoQueuePendingCount === 0 && (
          <div className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-[var(--gd-primary)]">
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--gd-primary)]" />
            <span>{t('ytAutoQueueActiveHint')}</span>
          </div>
        )}

        {inspected?.ok && inspected.data.kind === 'mixed' && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[var(--gd-text-secondary)]">{t('ytMixedScopeLabel')}</span>
            <button
              type="button"
              onClick={() => setMixedScope('video')}
              className={`h-7 cursor-pointer rounded-lg border px-2.5 font-medium transition-colors ${
                mixedScope === 'video'
                  ? 'border-[var(--gd-primary)]/30 bg-[var(--gd-primary-light)] font-semibold text-[var(--gd-primary)]'
                  : 'border-transparent bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)]'
              }`}
            >
              {t('ytScopeVideoOnly')}
            </button>
            <button
              type="button"
              onClick={() => setMixedScope('playlist')}
              className={`h-7 cursor-pointer rounded-lg border px-2.5 font-medium transition-colors ${
                mixedScope === 'playlist'
                  ? 'border-[var(--gd-primary)]/30 bg-[var(--gd-primary-light)] font-semibold text-[var(--gd-primary)]'
                  : 'border-transparent bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)]'
              }`}
            >
              {t('ytScopeWholePlaylist')}
            </button>
          </div>
        )}

        {(inlineError || (inspected && !inspected.ok)) && (
          <p className="mt-2 text-xs font-medium text-[var(--gd-danger)]">
            {inlineError || t('ytErrorInvalidUrl')}
          </p>
        )}
        {!inlineError && error && (
          <p className="mt-2 text-xs font-medium text-[var(--gd-danger)]">
            {translateYoutubeError(error, t)}
          </p>
        )}

        {resolvedSourceKey && !toolsMissing && (
          <div className="mt-2.5 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/60 p-3 text-xs">
            {isInspecting && (
              <div className="flex items-center gap-2 text-[var(--gd-text-secondary)]">
                <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--gd-primary)] border-t-transparent" />
                <span>{t('ytInspectingUrl')}</span>
              </div>
            )}
            {inspectState.status === 'error' && inspectState.key === resolvedSourceKey && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--gd-danger)]">
                <span>{translateYoutubeError(inspectState.errorCode, t)}</span>
                <button
                  type="button"
                  onClick={() => setInspectAttempt((n) => n + 1)}
                  className="cursor-pointer rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] px-2.5 py-1 text-xs font-medium text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)]"
                >
                  {t('ytRetryInspect')}
                </button>
              </div>
            )}
            {previewInfo && isChannelPreview && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--gd-text)]">
                      {previewInfo.title}
                    </div>
                    <div className="mt-0.5 text-[var(--gd-text-secondary)]">
                      {t('ytChannelPlaylistCount', { count: channelPlaylists.length })}
                    </div>
                  </div>
                </div>

                {channelPlaylists.length === 0 ? (
                  <p className="text-xs text-[var(--gd-text-secondary)]">{t('ytChannelPlaylistsEmpty')}</p>
                ) : (
                  <>
                    <label className="flex w-fit cursor-pointer select-none items-center gap-2 text-xs font-medium text-[var(--gd-text)]">
                      <input
                        type="checkbox"
                        checked={allChannelSelected}
                        onChange={toggleSelectAllChannelPlaylists}
                        className="h-3.5 w-3.5 accent-[var(--gd-primary)]"
                      />
                      <span>
                        {t('ytChannelSelectedSummary', {
                          selected: selectedChannelCount,
                          total: channelPlaylists.length,
                        })}
                      </span>
                    </label>

                    <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                      {channelPlaylists.map((pl, idx) => {
                        const disabled = Boolean(pl.alreadyQueued);
                        const checked = selectedPlaylistIds.has(pl.id);
                        return (
                          <label
                            key={pl.id}
                            className={`flex items-center gap-3 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] p-2 transition-colors ${
                              disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:bg-[var(--gd-surface-hover)]/70'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => toggleChannelPlaylistSelection(pl.id)}
                              className="h-4 w-4 shrink-0 accent-[var(--gd-primary)]"
                            />
                            <YoutubeThumbnail
                              url={pl.thumbnailUrl}
                              alt={pl.title}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="line-clamp-2 text-xs font-medium leading-snug text-[var(--gd-text)]">
                                <span className="mr-1.5 font-normal text-[var(--gd-text-secondary)]">{idx + 1}.</span>
                                {pl.title}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--gd-text-secondary)]">
                                {pl.videoCount != null && (
                                  <span className="tabular-nums">
                                    {t('ytChannelPlaylistVideoCount', { count: pl.videoCount })}
                                  </span>
                                )}
                                {pl.alreadyQueued ? (
                                  <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                    {t('ytChannelPlaylistQueuedBadge')}
                                  </span>
                                ) : pl.alreadyCompleted ? (
                                  <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                    {t('ytChannelPlaylistCompletedBadge')}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-full bg-[var(--gd-primary-light)] px-2 py-0.5 text-[11px] font-medium text-[var(--gd-primary)]">
                                    {t('ytChannelPlaylistNewBadge')}
                                  </span>
                                )}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
            {previewInfo && !isChannelPreview && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--gd-text)]">
                      {previewInfo.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[var(--gd-text-secondary)]">
                      <span>{t('ytPreviewVideoCount', { count: previewInfo.videos?.length || 0 })}</span>
                      {selectionSummary.totalBytes != null && (
                        <span className="inline-flex items-center rounded-full bg-[var(--gd-primary-light)] px-2 py-0.5 text-xs font-semibold tabular-nums text-[var(--gd-primary)]">
                          {formatSizeBadge({ bytes: selectionSummary.totalBytes, exact: selectionSummary.exact })}
                        </span>
                      )}
                      {alreadyInVaultCount > 0 && (
                        <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                          {t('ytAlreadyInVaultSummary', { count: alreadyInVaultCount })}
                        </span>
                      )}
                      {savedPlaylistMatch && <span>· {t('ytAlreadySavedBadge')}</span>}
                    </div>
                  </div>
                  <SettingsSelect
                    value={String(previewQuality)}
                    onChange={(val) => setPreviewQuality(Number(val))}
                    options={qualityOptions}
                    ariaLabel={t('ytMaxQualityLabel')}
                    className="shrink-0"
                    style={{ width: '165px' }}
                    size="sm"
                  />
                </div>

                {previewInfo.videos?.length > 1 && (
                  <label className="flex w-fit cursor-pointer select-none items-center gap-2 text-xs font-medium text-[var(--gd-text)]">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAllPreview}
                      className="h-3.5 w-3.5 accent-[var(--gd-primary)]"
                    />
                    <span>
                      {t('ytSelectedSummary', {
                        selected: selectionSummary.selectedCount,
                        total: selectionSummary.totalCount,
                      })}
                    </span>
                  </label>
                )}

                {previewInfo.videos?.length > 0 && (
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                    {previewInfo.videos.map((v, idx) => {
                      const disabled = Boolean(v.isLive || v.availability === 'private' || v.alreadyInVault);
                      const checked = selectedVideoIds.has(v.id);
                      const sizeBadge = formatSizeBadge(resolveVideoSizeForQuality(v, previewQuality));
                      return (
                        <label
                          key={v.id}
                          className={`flex items-center gap-3 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] p-2 transition-colors ${
                            disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:bg-[var(--gd-surface-hover)]/70'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabled}
                            onChange={() => toggleVideoSelection(v.id)}
                            className="h-4 w-4 shrink-0 accent-[var(--gd-primary)]"
                          />
                          <YoutubeThumbnail
                            url={v.thumbnailUrl}
                            videoId={v.id}
                            alt={v.title}
                            size="md"
                            duration={v.durationSec ? formatEta(v.durationSec) : null}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-2 text-xs font-medium leading-snug text-[var(--gd-text)]">
                              <span className="mr-1.5 font-normal text-[var(--gd-text-secondary)]">{idx + 1}.</span>
                              {v.title}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--gd-text-secondary)]">
                              {sizeBadge && <span className="tabular-nums">{sizeBadge}</span>}
                              {v.alreadyInVault && (
                                <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                                  {t('ytAlreadyInVaultBadge')}
                                </span>
                              )}
                              {(v.isLive || v.availability === 'private') && (
                                <span className="inline-flex items-center rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-300">
                                  {v.isLive ? t('ytErrorLiveNotSupported') : t('ytErrorVideoPrivate')}
                                </span>
                              )}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Default Destination Summary Row */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--gd-text-secondary)]">
          <div className="flex min-w-0 items-center gap-1.5">
            <IconFolder className="h-3.5 w-3.5 shrink-0 text-[var(--gd-text-secondary)]" />
            <span className="truncate">
              {vaultName(prefs.chatId || vaultOptions[0]?.chatId)}
              {' · '}
              {prefs.customVideoFolder || YOUTUBE_SINGLE_VIDEOS_FOLDER}
              {' · '}
              {prefs.quality || 1080}p
              {' · '}
              {prefs.encrypt ? t('ytEncryptOn') : t('ytEncryptOff')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <TooltipButton
              type="button"
              onClick={() => setAutoQueueEnabled?.((v) => !v)}
              tooltip={t('ytAutoQueueTooltip')}
              aria-pressed={autoQueueEnabled}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                autoQueueEnabled
                  ? 'border-[var(--gd-primary)]/35 bg-[var(--gd-primary-light)] font-semibold text-[var(--gd-primary)]'
                  : 'border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text-secondary)] hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  autoQueueEnabled ? 'animate-pulse bg-[var(--gd-primary)]' : 'bg-[var(--gd-text-secondary)]/50'
                }`}
              />
              <span>{t('ytAutoQueueToggle')}</span>
            </TooltipButton>

            <button
              type="button"
              onClick={onOpenPrefsDrawer}
              className="h-7 cursor-pointer rounded-lg px-2.5 text-xs font-medium text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary-light)]"
            >
              {t('ytDefaultConfigBtn')}
            </button>
          </div>
        </div>
      </article>

      {/* Unified ActivityWorkspaceCard — Flat Per-Video Rows */}
      <ActivityWorkspaceCard
        tabs={[
          { key: 'queue', label: t('ytTabQueue'), count: queueRows.length, badgeTone: 'amber' },
          { key: 'errors', label: t('ytTabErrors'), count: errorRows.length, badgeTone: 'red' },
          { key: 'history', label: t('ytTabHistory'), count: historyRows.length, badgeTone: 'emerald' },
        ]}
        activeTab={activityMode}
        onSelectTab={(nextTab) => setActivityMode(nextTab)}
        headerRight={
          <>
            {activityMode === 'queue' && queued.length > 0 && (
              <button
                type="button"
                onClick={handleClearQueue}
                className="h-8 cursor-pointer rounded-lg border border-[var(--gd-border)] px-2.5 text-xs font-semibold text-red-500 transition-colors hover:border-red-500/30 hover:bg-red-500/10"
              >
                {t('ytBtnClearQueue')}
              </button>
            )}
            {activityMode === 'errors' && errorRows.length > 0 && (
              <div className="flex items-center gap-1.5">
                {retryableErrorRows.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkRetryErrors(retryableErrorRows.map((r) => r.key))}
                    className="h-8 cursor-pointer rounded-lg border border-[var(--gd-primary)]/25 bg-[var(--gd-primary-light)] px-2.5 text-xs font-semibold text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary)]/20 disabled:opacity-50"
                  >
                    {t('ytBtnRetryAllErrors')}
                  </button>
                )}
                {terminalErrorCount > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleClearRecent('errors')}
                    className="h-8 cursor-pointer rounded-lg border border-[var(--gd-border)] px-2.5 text-xs font-semibold text-red-500 transition-colors hover:border-red-500/30 hover:bg-red-500/10 disabled:opacity-50"
                  >
                    {t('ytBtnClearAll')}
                  </button>
                )}
              </div>
            )}
            {activityMode === 'history' && terminalHistoryCount > 0 && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleClearRecent('history')}
                className="h-8 cursor-pointer rounded-lg border border-[var(--gd-border)] px-2.5 text-xs font-semibold text-red-500 transition-colors hover:border-red-500/30 hover:bg-red-500/10 disabled:opacity-50"
              >
                {t('ytBtnClearAll')}
              </button>
            )}
          </>
        }
        selectionBar={
          validSelectedKeys.length > 0 ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--gd-primary)]/25 bg-[var(--gd-primary-light)]/60 px-3.5 py-2 text-xs">
              <div className="flex items-center gap-2.5">
                <span className="font-semibold tabular-nums text-[var(--gd-primary)]">
                  {t('ytSelectedCount', { n: validSelectedKeys.length })}
                </span>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={clearCurrentSelection}
                  className="h-7 cursor-pointer rounded-lg px-2.5 font-medium text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface)] hover:text-[var(--gd-text)] disabled:opacity-50"
                >
                  {t('ytBtnDeselect')}
                </button>
              </div>
              <div className="flex items-center gap-2">
                {activityMode === 'errors' && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkRetryErrors(validSelectedKeys)}
                    className="h-8 cursor-pointer rounded-lg border border-[var(--gd-primary)]/30 bg-[var(--gd-surface)] px-3 font-semibold text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary-light)] disabled:opacity-50"
                  >
                    {t('ytBtnRetrySelected', { count: validSelectedKeys.length })}
                  </button>
                )}
                {(activityMode === 'errors' || activityMode === 'history') && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkDeleteRecent(activityMode)}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-red-500/30 bg-[var(--gd-surface)] px-3 font-semibold text-red-600 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                  >
                    <IconClose className="h-3.5 w-3.5" />
                    <span>{t('ytBtnDeleteSelected', { count: validSelectedKeys.length })}</span>
                  </button>
                )}
                {activityMode === 'queue' && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={handleBulkCancelQueue}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-red-500/30 bg-[var(--gd-surface)] px-3 font-semibold text-red-600 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                  >
                    <IconClose className="h-3.5 w-3.5" />
                    <span>{t('ytBtnCancelSelected', { count: validSelectedKeys.length })}</span>
                  </button>
                )}
              </div>
            </div>
          ) : null
        }
        searchValue={activitySearch}
        onSearchChange={setActivitySearch}
        searchPlaceholder={t('ytActivitySearchPlaceholder')}
        filterNode={
          activityMode === 'queue' ? (
            <SettingsSelect
              value={stageFilter}
              onChange={(val) => setStageFilter(String(val))}
              ariaLabel={t('ytColPipeline')}
              options={[
                { value: 'all', label: t('ytStageFilterAll') },
                { value: 'youtube', label: t('ytStageFilterYoutube') },
                { value: 'telegram', label: t('ytStageFilterTelegram') },
                { value: 'waiting', label: t('ytStageFilterWaiting') },
              ]}
              className="shrink-0"
              style={{ width: '185px' }}
              size="sm"
            />
          ) : null
        }
      >
        {activityMode === 'queue' ? (
          queueRows.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-4 py-10 text-xs text-[var(--gd-text-secondary)]">
              {t('ytQueueEmpty')}
            </div>
          ) : filteredQueueRows.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-4 py-10 text-xs text-[var(--gd-text-secondary)]">
              {t('ytActivityNoMatches')}
            </div>
          ) : (
            <>
              <div key="queue-table" ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-auto [overflow-anchor:none]">
                <table key="queue" className="w-full min-w-[760px] table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--gd-surface)]">
                    <tr className="border-b border-[var(--gd-border)] font-semibold text-[var(--gd-text-secondary)]">
                      <th className="w-10 px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          className="cursor-pointer accent-[var(--gd-primary)] align-middle"
                          checked={allRowsSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someRowsSelected;
                          }}
                          onChange={toggleAllRows}
                          aria-label={t('ytSelectedSummary', { selected: validSelectedKeys.length, total: currentKeys.length })}
                        />
                      </th>
                      <th className="min-w-0 px-3 py-2">{t('ytColVideo')}</th>
                      <th className="w-24 px-3 py-2 text-right whitespace-nowrap">{t('ytColQuality')}</th>
                      <th className="w-[290px] px-4 py-2 whitespace-nowrap">{t('ytColPipeline')}</th>
                      <th className="w-24 px-3 py-2 text-right whitespace-nowrap">{t('ytColActions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagination.pageItems.map((row) => {
                      const selected = currentSelectedSet.has(row.key);
                      const rowProgress = row.progress || (row.isActiveVideo ? progress : null);
                      const phaseKind = classifyYoutubeQueueRowStage(row, rowProgress);
                      const isScanningFallback = Boolean(row.jobStatus === 'scanning' && row.isJobActive && !row.isActiveVideo);
                      const pipeline = resolveYoutubePipelineState({
                        stage: rowProgress
                          ? (rowProgress.stage || row.stage)
                          : (isScanningFallback ? 'scan' : row.stage),
                        encrypt: Boolean(row.config?.encrypt),
                        bytes: rowProgress?.bytes || 0,
                        totalBytes: rowProgress?.totalBytes ?? null,
                        isScanning: isScanningFallback,
                      });
                      const speedText = rowProgress?.speedBps > 0 ? formatSpeed(rowProgress.speedBps) : '';

                      return (
                        <tr
                          key={`queue-${row.key}`}
                          ref={(el) => {
                            if (el && !rowRefs.current.has(row.jobId)) {
                              rowRefs.current.set(row.jobId, el);
                            } else if (!el && rowRefs.current.get(row.jobId)) {
                              rowRefs.current.delete(row.jobId);
                            }
                          }}
                          className={`border-b border-[var(--gd-border)] transition-colors ${
                            selected
                              ? 'bg-[var(--gd-primary-light)]/40'
                              : highlightJobId === row.jobId
                                ? 'bg-[var(--gd-primary-light)]/25'
                                : 'hover:bg-[var(--gd-surface-hover)]/60'
                          }`}
                        >
                          <td className="w-10 px-3 py-2.5 align-middle text-center">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => toggleRowSelection(row.key)}
                              className="cursor-pointer accent-[var(--gd-primary)] align-middle"
                            />
                          </td>
                          <td className="min-w-0 px-3 py-2.5 align-middle">
                            <div className="flex items-center gap-3 min-w-0">
                              <YoutubeThumbnail videoId={row.videoId} alt={row.title} size="sm" />
                              <div className="min-w-0 flex-1">
                                <div className={`truncate font-semibold ${selected ? 'text-[var(--gd-primary)]' : 'text-[var(--gd-text)]'}`} title={row.title}>
                                  {row.title}
                                </div>
                                <div className="mt-0.5 truncate text-[11px] text-[var(--gd-text-secondary)]">
                                  {vaultName(row.config?.chatId)} · {row.config?.folder}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="w-24 px-3 py-2.5 align-middle text-right font-medium tabular-nums text-[var(--gd-text-secondary)] whitespace-nowrap">
                            {row.config?.quality}p
                          </td>
                          <td className="w-[290px] px-4 py-2.5 align-middle">
                            {phaseKind === 'waiting' ? (
                              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/70 px-3 py-1 text-xs text-[var(--gd-text-secondary)]">
                                <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                                <span className="truncate">
                                  {['paused', 'interrupted', 'blocked'].includes(row.jobStatus)
                                    ? translateYoutubeStatus(row.jobStatus, t)
                                    : t('ytPipelineWaitingQueue')}
                                </span>
                              </div>
                            ) : renderPipelineBar(
                              pipeline,
                              speedText,
                              rowProgress?.uploaderLabel || null,
                              rowProgress?.uploaderType || null,
                            )}
                          </td>
                          <td className="w-24 px-3 py-2.5 align-middle text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              {phaseKind === 'telegram' ? (
                                onOpenVaultFolder && row.config?.folder && (
                                  <TooltipButton
                                    type="button"
                                    tooltip={t('ytOpenFolder')}
                                    aria-label={t('ytOpenFolder')}
                                    onClick={() => onOpenVaultFolder(row.config.chatId, row.config.folder)}
                                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-primary)]/10 hover:text-[var(--gd-primary)]"
                                  >
                                    <IconFolder className="h-4 w-4" />
                                  </TooltipButton>
                                )
                              ) : (
                                <TooltipButton
                                  type="button"
                                  tooltip={t('ytOpenDownloadFolder')}
                                  aria-label={t('ytOpenDownloadFolder')}
                                  onClick={() => window.televault?.youtube?.openDownloadFolder?.(row.jobId)}
                                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-primary)]/10 hover:text-[var(--gd-primary)]"
                                >
                                  <IconFolder className="h-4 w-4" />
                                </TooltipButton>
                              )}
                              <button
                                type="button"
                                title={t('cancel')}
                                aria-label={t('cancel')}
                                onClick={() => onCancelJob?.(row.job)}
                                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-red-500/10 hover:text-red-500"
                              >
                                <IconClose className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <GDrivePaginationFooter
                t={t}
                page={pagination.page}
                totalPages={pagination.totalPages}
                pageSize={pagination.pageSize}
                totalItems={pagination.totalItems}
                startRow={pagination.startRow}
                endRow={pagination.endRow}
                onPageChange={(p) => {
                  setPage(p);
                  scrollRef.current?.scrollTo({ top: 0 });
                }}
                onPageSizeChange={(sz) => {
                  setPageSize(sz);
                  setPage(1);
                }}
              />
            </>
          )
        ) : activityMode === 'errors' ? (
          errorRows.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-4 py-10 text-xs text-[var(--gd-text-secondary)]">
              {t('ytErrorsEmpty')}
            </div>
          ) : filteredErrorRows.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-4 py-10 text-xs text-[var(--gd-text-secondary)]">
              {t('ytActivityNoMatches')}
            </div>
          ) : (
            <>
              <div key="errors-table" ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
                <table key="errors" className="w-full min-w-[760px] table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--gd-surface)]">
                    <tr className="border-b border-[var(--gd-border)] font-semibold text-[var(--gd-text-secondary)]">
                      <th className="w-10 px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          className="cursor-pointer accent-[var(--gd-primary)] align-middle"
                          checked={allRowsSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someRowsSelected;
                          }}
                          onChange={toggleAllRows}
                          aria-label={t('ytSelectedSummary', { selected: validSelectedKeys.length, total: currentKeys.length })}
                        />
                      </th>
                      <th className="min-w-0 px-3 py-2">{t('ytColErrorReason')}</th>
                      <th className="w-52 px-3 py-2 whitespace-nowrap">{t('ytColTargetVault')}</th>
                      <th className="w-36 px-3 py-2 whitespace-nowrap">{t('ytColTime')}</th>
                      <th className="w-40 px-3 py-2 text-right whitespace-nowrap">{t('ytColActions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagination.pageItems.map((row) => {
                      const selected = currentSelectedSet.has(row.key);
                      return (
                        <tr
                          key={row.key}
                          className={`border-b border-[var(--gd-border)] transition-colors ${
                            selected ? 'bg-[var(--gd-primary-light)]/40' : 'hover:bg-[var(--gd-surface-hover)]/60'
                          }`}
                        >
                          <td className="w-10 px-3 py-2.5 align-middle text-center">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => toggleRowSelection(row.key)}
                              className="cursor-pointer accent-[var(--gd-primary)] align-middle"
                            />
                          </td>
                          <td className="min-w-0 px-3 py-2.5 align-middle">
                            <div className="flex items-center gap-3 min-w-0">
                              <YoutubeThumbnail videoId={row.videoId} alt={row.title} size="sm" />
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-semibold text-[var(--gd-text)]" title={row.title}>{row.title}</div>
                                <div className="mt-1 flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openRowErrorDetail(row)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-500/20 dark:text-red-300"
                                  >
                                    <span>{t('ytErrorBadgeShort')}</span>
                                  </button>
                                  {row.playlistTitle && (
                                    <span className="truncate text-[11px] text-[var(--gd-text-secondary)]">
                                      {row.playlistTitle}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="w-52 px-3 py-2.5 align-middle text-[var(--gd-text-secondary)]">
                            <div className="truncate">{vaultName(row.config?.chatId)}</div>
                            <div className="truncate text-[11px] opacity-80">{row.config?.folder}</div>
                          </td>
                          <td className="w-36 px-3 py-2.5 align-middle text-[11px] tabular-nums text-[var(--gd-text-secondary)] whitespace-nowrap">
                            {formatTime(row.timestamp)}
                          </td>
                          <td className="w-40 px-3 py-2.5 align-middle text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <TooltipButton
                                type="button"
                                onClick={() => openRowErrorDetail(row)}
                                tooltip={t('ytErrorDetailTooltip')}
                                aria-label={t('ytErrorDetailTooltip')}
                                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-500/15 dark:text-red-400"
                              >
                                <BugIcon />
                              </TooltipButton>
                              {row.retryAllowed && (
                                <button
                                  type="button"
                                  onClick={() => handleRetryRow(row)}
                                  className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-lg border border-[var(--gd-primary)]/30 bg-[var(--gd-primary-light)] px-2.5 text-xs font-semibold text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary)]/20"
                                >
                                  {t('ytRetryAction')}
                                </button>
                              )}
                              {row.isTerminal && (
                                <button
                                  type="button"
                                  title={t('ytRemoveItemLabel')}
                                  aria-label={t('ytRemoveItemLabel')}
                                  onClick={() => handleRemoveSingleRow(row, 'errors')}
                                  className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-red-500/10 hover:text-red-500"
                                >
                                  <IconClose className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <GDrivePaginationFooter
                t={t}
                page={pagination.page}
                totalPages={pagination.totalPages}
                pageSize={pagination.pageSize}
                totalItems={pagination.totalItems}
                startRow={pagination.startRow}
                endRow={pagination.endRow}
                onPageChange={(p) => {
                  setPage(p);
                  scrollRef.current?.scrollTo({ top: 0 });
                }}
                onPageSizeChange={(sz) => {
                  setPageSize(sz);
                  setPage(1);
                }}
              />
            </>
          )
        ) : historyRows.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-4 py-10 text-xs text-[var(--gd-text-secondary)]">
            {t('ytHistoryEmpty')}
          </div>
        ) : filteredHistoryRows.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-4 py-10 text-xs text-[var(--gd-text-secondary)]">
            {t('ytActivityNoMatches')}
          </div>
        ) : (
          <>
            <div key="history-table" ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
              <table key="history" className="w-full min-w-[760px] table-fixed border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-[var(--gd-surface)]">
                  <tr className="border-b border-[var(--gd-border)] font-semibold text-[var(--gd-text-secondary)]">
                    <th className="w-10 px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        className="cursor-pointer accent-[var(--gd-primary)] align-middle"
                        checked={allRowsSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someRowsSelected;
                        }}
                        onChange={toggleAllRows}
                        aria-label={t('ytSelectedSummary', { selected: validSelectedKeys.length, total: currentKeys.length })}
                      />
                    </th>
                    <th className="min-w-0 px-3 py-2">{t('ytColVideo')}</th>
                    <th className="w-24 px-3 py-2 text-right whitespace-nowrap">{t('ytColQuality')}</th>
                    <th className="w-36 px-3 py-2 whitespace-nowrap">{t('ytColTime')}</th>
                    <th className="w-36 px-3 py-2 text-center whitespace-nowrap">{t('ytColStatus')}</th>
                    <th className="w-24 px-3 py-2 text-right whitespace-nowrap">{t('ytColActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((row) => {
                    const selected = currentSelectedSet.has(row.key);
                    const statusLabel = row.outcome === 'skipped'
                      ? t('ytOutcomeSkippedExisting')
                      : t('ytOutcome_saved');
                    return (
                      <tr
                        key={row.key}
                        className={`border-b border-[var(--gd-border)] transition-colors ${
                          selected ? 'bg-[var(--gd-primary-light)]/40' : 'hover:bg-[var(--gd-surface-hover)]/60'
                        }`}
                      >
                        <td className="w-10 px-3 py-2.5 align-middle text-center">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => toggleRowSelection(row.key)}
                            className="cursor-pointer accent-[var(--gd-primary)] align-middle"
                          />
                        </td>
                        <td className="min-w-0 px-3 py-2.5 align-middle">
                          <div className="flex items-center gap-3 min-w-0">
                            <YoutubeThumbnail videoId={row.videoId} alt={row.title} size="sm" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-[var(--gd-text)]" title={row.title}>{row.title}</div>
                              <div className="mt-0.5 truncate text-[11px] text-[var(--gd-text-secondary)]">
                                {vaultName(row.config?.chatId)} · {row.config?.folder}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="w-24 px-3 py-2.5 align-middle text-right font-medium tabular-nums text-[var(--gd-text-secondary)] whitespace-nowrap">
                          {row.config?.quality}p
                        </td>
                        <td className="w-36 px-3 py-2.5 align-middle text-[11px] tabular-nums text-[var(--gd-text-secondary)] whitespace-nowrap">
                          {formatTime(row.timestamp)}
                        </td>
                        <td className="w-36 px-3 py-2.5 align-middle text-center whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <span aria-hidden="true">✓</span>
                            <span>{statusLabel}</span>
                          </span>
                        </td>
                        <td className="w-24 px-3 py-2.5 align-middle text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {onOpenVaultFolder && row.config?.folder && (
                              <button
                                type="button"
                                title={t('ytOpenFolder')}
                                aria-label={t('ytOpenFolder')}
                                onClick={() => onOpenVaultFolder(row.config.chatId, row.config.folder)}
                                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-primary)]/10 hover:text-[var(--gd-primary)]"
                              >
                                <IconFolder className="h-4 w-4" />
                              </button>
                            )}
                            {row.isTerminal && (
                              <button
                                type="button"
                                title={t('ytRemoveItemLabel')}
                                aria-label={t('ytRemoveItemLabel')}
                                onClick={() => handleRemoveSingleRow(row, 'history')}
                                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-red-500/10 hover:text-red-500"
                              >
                                <IconClose className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <GDrivePaginationFooter
              t={t}
              page={pagination.page}
              totalPages={pagination.totalPages}
              pageSize={pagination.pageSize}
              totalItems={pagination.totalItems}
              startRow={pagination.startRow}
              endRow={pagination.endRow}
              onPageChange={(p) => {
                setPage(p);
                scrollRef.current?.scrollTo({ top: 0 });
              }}
              onPageSizeChange={(sz) => {
                setPageSize(sz);
                setPage(1);
              }}
            />
          </>
        )}
      </ActivityWorkspaceCard>

      {/* Error Detail Modal (Group 2 Compact Dialog) */}
      {errorDetailModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setErrorDetailModal(null);
          }}
          role="dialog"
          aria-modal="true"
          aria-label={t('ytErrorDetailTitle')}
        >
          <div className="flex max-h-[67vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text)] shadow-xl">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--gd-border)] px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400">
                  <BugIcon />
                </span>
                <h3 className="truncate text-sm font-bold text-[var(--gd-text)]">
                  {t('ytErrorDetailTitle')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setErrorDetailModal(null)}
                aria-label={t('cancel')}
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)]"
              >
                <IconClose className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 space-y-3 overflow-y-auto px-5 py-4 text-xs">
              <div>
                <div className="text-sm font-semibold text-[var(--gd-text)]">{errorDetailModal.title}</div>
                <div className="mt-0.5 text-[var(--gd-text-secondary)]">
                  {errorDetailModal.destination}
                  {errorDetailModal.quality ? ` · ${errorDetailModal.quality}` : ''}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-red-700 dark:text-red-300">
                  {t('ytErrorDetailCode')}: {errorDetailModal.errorCode}
                </span>
                {errorDetailModal.stage && (
                  <span className="inline-flex items-center rounded-full border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--gd-text-secondary)]">
                    {t('ytErrorDetailStage')}: {errorDetailModal.stage}
                  </span>
                )}
              </div>

              <div className="rounded-xl border border-red-500/25 bg-red-500/5 p-3">
                <div className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                  {t('ytErrorDetailMessage')}
                </div>
                <div className="mt-1 leading-relaxed text-[var(--gd-text)]">
                  {errorDetailModal.message}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-[var(--gd-text-secondary)]">
                  {t('ytErrorDetailRaw')}
                </div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] p-3 font-mono text-[11px] leading-relaxed text-[var(--gd-text-secondary)] select-all">
                  {formatErrorDiagnosticText(errorDetailModal)}
                </pre>
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--gd-border)] px-5 py-3">
              <button
                type="button"
                onClick={() => setErrorDetailModal(null)}
                className="h-9 cursor-pointer rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] px-4 text-xs font-medium text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)]"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={handleCopyErrorDetail}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--gd-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--gd-primary-hover)]"
              >
                {errorCopied ? (
                  <>
                    <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    <span>{t('ytCopiedErrorLabel')}</span>
                  </>
                ) : (
                  <>
                    <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                    </svg>
                    <span>{t('ytCopyErrorAction')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
