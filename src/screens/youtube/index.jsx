import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../context/I18nContext';
import { useToast } from '../../context/ToastContext';
import { useDialog } from '../../context/DialogContext';
import { WorkspaceSubHeader } from '../../components/WorkspaceSubHeader';
import { TooltipButton } from '../../components/TooltipButton';
import { getSubTabButtonClass } from '../../utils/workspaceUi';
import { useYoutube } from './useYoutube.js';
import { useYoutubeAutoQueue } from './useYoutubeAutoQueue.js';
import { flattenYoutubeActivity, itemOutcomeCounts } from './model.js';
import { SyncTab, translateYoutubeError } from './SyncTab.jsx';
import { PlaylistTab } from './PlaylistTab.jsx';
import { ConfigDialog } from './ConfigDialog.jsx';
import { YoutubeSettingsDrawer } from './YoutubeSettingsDrawer.jsx';
import { YoutubeLiveActivityStrip } from './YoutubeLiveActivityStrip.jsx';

export function YoutubeScreen({
  isActive = true,
  activeAccountId = null,
  ownedVaults = [],
  sharedVaults = [],
  onOpenVaultFolder = null,
}) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { confirm } = useDialog();
  const { snapshot, send, error } = useYoutube({ activeAccountId });

  const [tab, setTab] = useState('sync'); // 'sync' | 'playlists'
  const [draftUrl, setDraftUrl] = useState('');
  const [mixedScope, setMixedScope] = useState('video');
  const [activityMode, setActivityMode] = useState('queue'); // 'queue' | 'errors' | 'history'
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortMode, setSortMode] = useState('recent');
  const [highlightJobId, setHighlightJobId] = useState(null);
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState(null);
  const [autoQueueEnabled, setAutoQueueEnabled] = useState(false);
  const [autoQueuePendingCount, setAutoQueuePendingCount] = useState(0);
  const urlInputRef = useRef(null);

  // Reset local draft & filters cleanly when switching Telegram accounts.
  useEffect(() => {
    setDraftUrl('');
    setMixedScope('video');
    setQuery('');
    setStatusFilter('all');
    setSortMode('recent');
    setHighlightJobId(null);
    setSettingsDrawerOpen(false);
    setEditingPlaylist(null);
    setAutoQueueEnabled(false);
    setAutoQueuePendingCount(0);
  }, [activeAccountId]);

  const vaultOptions = useMemo(() => {
    const owned = (Array.isArray(ownedVaults) ? ownedVaults : []).map((v) => ({
      chatId: String(v.chatId),
      title: v.title || t('navVault'),
    }));
    const writableShared = (Array.isArray(sharedVaults) ? sharedVaults : [])
      .filter((v) => v.canWrite !== false)
      .map((v) => ({
        chatId: String(v.chatId),
        title: v.title || t('sharedVaultsTitle'),
      }));
    const seen = new Set();
    return [...owned, ...writableShared].filter((v) => {
      if (!v.chatId || seen.has(v.chatId)) return false;
      seen.add(v.chatId);
      return true;
    });
  }, [ownedVaults, sharedVaults, t]);

  const activeJob = snapshot?.active || null;
  const queued = snapshot?.queued || [];
  const totalQueuedVideos = useMemo(() => flattenYoutubeActivity(snapshot).queueRows.length, [snapshot]);
  const headPausedJob = !activeJob && queued[0] && ['paused', 'interrupted', 'blocked'].includes(queued[0].status)
    ? queued[0]
    : null;
  const displayJob = activeJob || headPausedJob;
  const isPausedState = Boolean(snapshot?.paused || headPausedJob);

  const notify = useCallback((msg, variant = 'info') => {
    if (showToast) showToast(msg, variant === 'error' ? { variant: 'error' } : undefined);
  }, [showToast]);

  const toolsMissing = Boolean(snapshot && snapshot.toolsStatus && !snapshot.toolsStatus.ok);

  const enqueueBatchSources = useCallback(async (sources) => {
    const list = Array.isArray(sources) ? sources : [];
    if (list.length === 0) return { ok: false };
    if (toolsMissing) {
      notify(translateYoutubeError(snapshot?.toolsStatus?.errorCode || 'TOOLS_MISSING', t), 'error');
      return { ok: false };
    }
    const prefs = snapshot?.prefs || {};
    const chatId = String(prefs.chatId || vaultOptions[0]?.chatId || '').trim();
    if (!chatId) {
      notify(t('ytErrorMissingVault'), 'error');
      return { ok: false };
    }

    setAutoQueuePendingCount((c) => c + list.length);
    try {
      const MAX_BATCH_SIZE = 100;
      let added = 0;
      let skipped = 0;
      const failed = [];
      let lastRes = null;

      for (let i = 0; i < list.length; i += MAX_BATCH_SIZE) {
        const chunk = list.slice(i, i + MAX_BATCH_SIZE);
        const res = await send({
          type: 'enqueueBatch',
          sources: chunk,
          config: {
            chatId,
            folder: '',
            quality: Number(prefs.quality) || 1080,
            encrypt: Boolean(prefs.encrypt),
          },
        });
        if (!res?.ok) {
          if (added === 0 && skipped === 0 && failed.length === 0) {
            notify(translateYoutubeError(res?.errorCode, t), 'error');
            return { ok: false };
          }
          for (const src of chunk) {
            failed.push({ source: src, errorCode: res?.errorCode || 'COMMAND_FAILED' });
          }
          continue;
        }
        lastRes = res;
        added += Number(res.added) || 0;
        skipped += Number(res.skipped) || 0;
        if (Array.isArray(res.failed)) failed.push(...res.failed);
      }

      const failedCount = failed.length;
      if (added > 0) {
        setActivityMode('queue');
        if (skipped > 0 || failedCount > 0) {
          notify(t('ytAutoQueueToastAddedPartial', { added, skipped, failed: failedCount }));
        } else {
          notify(t('ytAutoQueueToastAdded', { count: added }));
        }
      } else if (skipped > 0 && failedCount === 0) {
        notify(t('ytAutoQueueToastAllDuplicate', { count: skipped }));
      } else if (failedCount > 0) {
        notify(t('ytAutoQueueToastAllFailed', { count: failedCount }), 'error');
      }
      return lastRes ? { ...lastRes, ok: true, added, skipped, failed } : { ok: false };
    } finally {
      setAutoQueuePendingCount((c) => Math.max(0, c - list.length));
    }
  }, [notify, send, snapshot?.prefs, snapshot?.toolsStatus?.errorCode, t, toolsMissing, vaultOptions]);

  const { markClipboardHandled } = useYoutubeAutoQueue({
    enabled: autoQueueEnabled,
    activeAccountId,
    sessionId: snapshot?.sessionId || null,
    toolsMissing,
    hasWritableVault: vaultOptions.length > 0,
    onEnqueueSources: enqueueBatchSources,
  });

  const handleInspectJob = useCallback((jobId) => {
    setTab('sync');
    setActivityMode('queue');
    setHighlightJobId(jobId);
  }, []);

  const handleAddFromPlaylists = useCallback(() => {
    setTab('sync');
    setTimeout(() => {
      urlInputRef.current?.focus();
    }, 30);
  }, []);

  const handleCancelJob = useCallback(async (job) => {
    const counts = itemOutcomeCounts(job?.items);
    await confirm(t('ytCancelConfirmBody', { saved: counts.saved }), {
      title: t('ytCancelConfirmTitle'),
      confirmLabel: t('ytCancelConfirmAction'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        await send({ type: 'cancel', jobId: job.id });
      },
    });
  }, [confirm, send, t]);

  async function handleSavePrefs(nextPrefs) {
    const res = await send({ type: 'savePrefs', prefs: nextPrefs });
    if (!res?.ok) {
      notify(translateYoutubeError(res?.errorCode, t), 'error');
      return false;
    }
    notify(t('ytToastConfigSaved'));
    return true;
  }

  async function handleSavePlaylistConfig(next) {
    if (!editingPlaylist) return false;
    const execute = async (confirmChange) => {
      const res = await send({
        type: 'savePlaylist',
        source: { kind: 'playlist', id: editingPlaylist.id },
        title: editingPlaylist.title,
        config: {
          chatId: next.chatId,
          folder: next.folder,
          quality: next.quality,
          encrypt: next.encrypt,
        },
        expectedRevision: editingPlaylist.revision,
        confirmChange,
      });
      if (!res?.ok) {
        notify(translateYoutubeError(res?.errorCode, t), 'error');
        return false;
      }
      notify(t('ytToastConfigSaved'));
      return true;
    };

    if (next.destinationChanged) {
      const vaultTitle = (id) => vaultOptions.find((v) => v.chatId === String(id))?.title || id;
      let saved = false;
      await confirm(
        t('ytConfirmDestChangeBody', {
          oldDest: `${vaultTitle(editingPlaylist.config.chatId)} · ${editingPlaylist.config.folder}`,
          newDest: `${vaultTitle(next.chatId)} · ${next.folder}`,
        }),
        {
          title: t('ytConfirmDestChangeTitle'),
          confirmLabel: t('ytConfirmDestChangeAction'),
          busyLabel: t('processing'),
          variant: 'primary',
          onConfirm: async () => {
            saved = await execute(true);
          },
        },
      );
      return saved;
    }

    return execute(false);
  }

  if (!isActive && !snapshot) return null;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--gd-bg)]">
      {/* Unified Workspace Header (1:1 parity with Google Drive tab) */}
      <WorkspaceSubHeader>
        <div className="flex flex-wrap items-center gap-1.5 text-xs" role="tablist" aria-label={t('ytTabSync')}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sync'}
            onClick={() => setTab('sync')}
            className={getSubTabButtonClass(tab === 'sync')}
          >
            <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            <span>{t('ytTabSync')}</span>
            {totalQueuedVideos > 0 && (
              <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-xs font-semibold leading-none tabular-nums text-amber-700 dark:text-amber-300">
                {totalQueuedVideos.toLocaleString()}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'playlists'}
            onClick={() => setTab('playlists')}
            className={getSubTabButtonClass(tab === 'playlists')}
          >
            <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h12M4 14h8m6 0l4 2.5-4 2.5v-5z" />
            </svg>
            <span>{t('ytTabPlaylists')}</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-xs font-semibold leading-none tabular-nums ${
                tab === 'playlists'
                  ? 'bg-[var(--gd-primary)]/15 text-[var(--gd-primary)]'
                  : 'bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]'
              }`}
            >
              {(snapshot?.playlists?.length || 0).toLocaleString()}
            </span>
          </button>
        </div>

        {/* Right: Single Priority Control + Settings Gear */}
        <div className="flex shrink-0 items-center gap-2">
          {displayJob && isPausedState && (
            <button
              type="button"
              onClick={() => send({ type: 'resume' })}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/15 px-3.5 text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-500/25 dark:text-amber-300"
            >
              <svg className="h-4 w-4 shrink-0 fill-current" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" />
              </svg>
              <span>{t('ytResume')}</span>
            </button>
          )}

          {displayJob && !isPausedState && (
            <button
              type="button"
              disabled={displayJob.status === 'pausing'}
              onClick={() => send({ type: 'pause' })}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] px-3.5 text-xs font-semibold text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)] disabled:opacity-50"
            >
              <svg className="h-4 w-4 shrink-0 fill-current" viewBox="0 0 24 24">
                <rect x="6" y="5" width="4" height="14" rx="1.25" />
                <rect x="14" y="5" width="4" height="14" rx="1.25" />
              </svg>
              <span>{displayJob.status === 'pausing' ? t('ytStatusPausing') : t('ytPause')}</span>
            </button>
          )}

          {!displayJob && tab === 'playlists' && (
            <button
              type="button"
              onClick={handleAddFromPlaylists}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--gd-primary)] px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--gd-primary-hover)]"
            >
              <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
              </svg>
              <span>{t('ytAddLink')}</span>
            </button>
          )}

          <TooltipButton
            type="button"
            onClick={() => setSettingsDrawerOpen(true)}
            tooltip={t('ytSettingsDrawerTooltip')}
            aria-label={t('ytSettingsDrawerTooltip')}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)]"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </TooltipButton>
        </div>
      </WorkspaceSubHeader>

      {/* Live Activity Strip */}
      <YoutubeLiveActivityStrip
        job={displayJob}
        activeJobs={snapshot?.activeJobs || null}
        progress={snapshot?.progress || null}
        progressByVideoId={snapshot?.progressByVideoId || null}
        isPaused={isPausedState}
        onCancel={handleCancelJob}
      />

      {/* Main Workspace Area */}
      <div className="flex flex-1 min-h-0 flex-col overflow-hidden px-3 pb-2.5 pt-1.5">
        {tab === 'sync' ? (
          <SyncTab
            snapshot={snapshot}
            vaultOptions={vaultOptions}
            draftUrl={draftUrl}
            setDraftUrl={setDraftUrl}
            mixedScope={mixedScope}
            setMixedScope={setMixedScope}
            activityMode={activityMode}
            setActivityMode={setActivityMode}
            urlInputRef={urlInputRef}
            highlightJobId={highlightJobId}
            onClearHighlight={() => setHighlightJobId(null)}
            onOpenPrefsDrawer={() => setSettingsDrawerOpen(true)}
            onOpenVaultFolder={onOpenVaultFolder}
            onInspectPlaylistJob={handleInspectJob}
            onCancelJob={handleCancelJob}
            autoQueueEnabled={autoQueueEnabled}
            setAutoQueueEnabled={setAutoQueueEnabled}
            autoQueuePendingCount={autoQueuePendingCount}
            onEnqueueBatch={enqueueBatchSources}
            markClipboardHandled={markClipboardHandled}
            send={send}
            error={error}
            onNotify={notify}
          />
        ) : (
          <PlaylistTab
            snapshot={snapshot}
            vaultOptions={vaultOptions}
            query={query}
            setQuery={setQuery}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            sortMode={sortMode}
            setSortMode={setSortMode}
            onInspect={handleInspectJob}
            onEdit={(row) => setEditingPlaylist(row)}
            onOpenVaultFolder={onOpenVaultFolder}
            send={send}
            onNotify={notify}
          />
        )}
      </div>

      {/* Slide-over Default Settings Drawer (matching GDriveSettingsDrawer) */}
      <YoutubeSettingsDrawer
        isOpen={settingsDrawerOpen}
        onClose={() => setSettingsDrawerOpen(false)}
        initialConfig={snapshot?.prefs}
        vaultOptions={vaultOptions}
        toolsStatus={snapshot?.toolsStatus}
        onSave={handleSavePrefs}
      />

      {/* Individual Playlist Config Dialog */}
      <ConfigDialog
        isOpen={Boolean(editingPlaylist)}
        mode="playlist"
        playlistId={editingPlaylist?.id || null}
        title={editingPlaylist?.title}
        initialConfig={editingPlaylist?.config}
        originalConfig={editingPlaylist?.config}
        vaultOptions={vaultOptions}
        onClose={() => setEditingPlaylist(null)}
        onSave={handleSavePlaylistConfig}
        onNotify={notify}
      />
    </div>
  );
}
