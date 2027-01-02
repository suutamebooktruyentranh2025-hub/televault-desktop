import { useMemo, useState } from 'react';
import { useI18n } from '../../context/I18nContext';
import { useDialog } from '../../context/DialogContext';
import { IconClose, IconSearch } from '../../components/DriveIcons';
import { SettingsSelect } from '../../components/SettingsSelect';
import { TooltipButton } from '../../components/TooltipButton';
import { selectPlaylists, actionsFor } from './playlistModel.js';
import { translateYoutubeStatus, translateYoutubeError } from './SyncTab.jsx';
import { YoutubeThumbnail } from './YoutubeThumbnail.jsx';

function statusBadgeClass(status) {
  if (status === 'completed') return 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  if (status === 'failed' || status === 'partial' || status === 'blocked') return 'border border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300';
  if (status === 'running' || status === 'scanning' || status === 'pausing') return 'border border-[var(--gd-primary)]/30 bg-[var(--gd-primary-light)] text-[var(--gd-primary)]';
  return 'border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]';
}

export function PlaylistTab({
  snapshot,
  vaultOptions = [],
  query,
  setQuery,
  statusFilter,
  setStatusFilter,
  sortMode,
  setSortMode,
  onInspect,
  onEdit,
  onOpenVaultFolder = null,
  send,
  onNotify,
}) {
  const { t, locale } = useI18n();
  const { confirm } = useDialog();
  const [refreshingId, setRefreshingId] = useState(null);

  const allRows = snapshot?.playlists || [];
  const filteredRows = useMemo(
    () => selectPlaylists(allRows, { query, status: statusFilter, sort: sortMode, locale }),
    [allRows, query, statusFilter, sortMode, locale],
  );

  const vaultName = (chatId) => {
    const found = vaultOptions.find((v) => String(v.chatId) === String(chatId));
    return found ? found.title : String(chatId || '');
  };

  function formatSyncTime(iso) {
    if (!iso) return t('ytNeverSynced');
    try {
      return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'vi-VN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  }

  async function handleRefresh(row) {
    if (refreshingId) return;
    setRefreshingId(row.id);
    try {
      const res = await send({ type: 'refreshPlaylist', playlistId: row.id });
      if (res?.ok) {
        if (res.newCount > 0) {
          onNotify?.(t('ytRefreshFoundNew', { count: res.newCount }));
        } else {
          onNotify?.(t('ytRefreshUpToDate'));
        }
      } else if (res?.errorCode) {
        onNotify?.(translateYoutubeError(res.errorCode, t), 'error');
      }
    } finally {
      setRefreshingId(null);
    }
  }

  async function handleSync(row) {
    const res = await send({ type: 'syncPlaylist', playlistId: row.id });
    if (res?.ok) {
      onNotify?.(t('ytToastAddedToQueue'));
    } else if (res?.errorCode) {
      onNotify?.(translateYoutubeError(res.errorCode, t), 'error');
    }
  }

  async function handleRetry(row, jobId) {
    await confirm(t('ytRetryConfirmBody', { dest: `${vaultName(row.config.chatId)} · ${row.config.folder}`, count: 0 }), {
      title: t('ytRetryConfirmTitle'),
      confirmLabel: t('ytRetryAction'),
      busyLabel: t('processing'),
      variant: 'primary',
      onConfirm: async () => {
        const res = await send({ type: 'retry', jobId });
        if (res?.ok) {
          onNotify?.(t('ytToastAddedToQueue'));
          if (res.jobId) onInspect?.(res.jobId);
        }
      },
    });
  }

  async function handleRemove(row) {
    await confirm(t('ytRemovePlaylistConfirmBody', { name: row.title }), {
      title: t('ytRemovePlaylistConfirmTitle'),
      confirmLabel: t('ytRemovePlaylistAction'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        const res = await send({ type: 'removePlaylist', playlistId: row.id });
        if (!res?.ok && res?.errorCode) {
          onNotify?.(translateYoutubeError(res.errorCode, t), 'error');
        }
      },
    });
  }

  const statusOptions = [
    { value: 'all', label: t('ytFilterAllStatuses') },
    { value: 'running', label: t('ytStatusRunning') },
    { value: 'queued', label: t('ytStatusQueued') },
    { value: 'paused', label: t('ytStatusPaused') },
    { value: 'interrupted', label: t('ytStatusInterrupted') },
    { value: 'completed', label: t('ytStatusCompleted') },
    { value: 'partial', label: t('ytStatusPartial') },
    { value: 'failed', label: t('ytStatusFailed') },
    { value: 'cancelled', label: t('ytStatusCancelled') },
    { value: 'never_synced', label: t('ytStatusNeverSynced') },
  ];

  const sortOptions = [
    { value: 'recent', label: t('ytSortRecent') },
    { value: 'name', label: t('ytSortName') },
  ];

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs">
      {/* Contextual Search & Filter Bar (matching GDrive ActivityWorkspaceCard) */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[var(--gd-border)]/70 bg-[var(--gd-surface-elevated)]/65 px-3.5 py-2 text-xs">
        <div className="relative min-w-[200px] max-w-md flex-1">
          <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gd-text-secondary)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('ytSearchPlaylistPlaceholder')}
            aria-label={t('ytSearchPlaylistPlaceholder')}
            className="h-8 w-full rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] pl-8 pr-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)] outline-none focus:border-[var(--gd-primary)] focus:ring-2 focus:ring-[var(--gd-primary)]/20"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SettingsSelect
            value={statusFilter}
            onChange={(val) => setStatusFilter(String(val))}
            options={statusOptions}
            ariaLabel={t('ytColStatus')}
            size="sm"
            style={{ width: '175px' }}
          />
          <SettingsSelect
            value={sortMode}
            onChange={(val) => setSortMode(String(val))}
            options={sortOptions}
            ariaLabel={t('ytSortRecent')}
            size="sm"
            style={{ width: '165px' }}
          />
        </div>
      </div>

      {/* Scrollable Table */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
        <table className="w-full min-w-[780px] border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-[var(--gd-surface)]">
            <tr className="border-b border-[var(--gd-border)] font-semibold text-[var(--gd-text-secondary)]">
              <th className="px-3.5 py-2.5">{t('ytColPlaylist')}</th>
              <th className="w-36 px-3 py-2.5 whitespace-nowrap">{t('ytColSynced')}</th>
              <th className="w-40 px-3 py-2.5 whitespace-nowrap">{t('ytColLastSync')}</th>
              <th className="w-36 px-3 py-2.5 whitespace-nowrap">{t('ytColStatus')}</th>
              <th className="w-48 px-3.5 py-2.5 text-right whitespace-nowrap">{t('ytColActions')}</th>
            </tr>
          </thead>
          <tbody>
            {allRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3.5 py-10 text-center text-[var(--gd-text-secondary)]">
                  {t('ytPlaylistsEmpty')}
                </td>
              </tr>
            ) : filteredRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3.5 py-10 text-center text-[var(--gd-text-secondary)]">
                  {t('ytPlaylistsNoMatch')}
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const { locked, jobId, canRetry } = actionsFor(row, snapshot);
                const hasNewOrUnscanned = row.total == null || row.total > (row.synced || 0);
                const canOpenVault = Boolean(onOpenVaultFolder && row.config?.chatId && row.config?.folder);
                return (
                  <tr
                    key={row.id}
                    onClick={canOpenVault ? () => onOpenVaultFolder(row.config.chatId, row.config.folder) : undefined}
                    className={`border-b border-[var(--gd-border)] transition-colors hover:bg-[var(--gd-surface-hover)]/60 ${
                      canOpenVault ? 'cursor-pointer' : ''
                    }`}
                  >
                    <td className="px-3.5 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <YoutubeThumbnail
                          url={row.thumbnailUrl}
                          videoId={row.firstVideoId}
                          alt={row.title}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-[var(--gd-text)]">{row.title}</div>
                          <div className="mt-0.5 truncate text-[11px] text-[var(--gd-text-secondary)]">
                            {vaultName(row.config?.chatId)} · {row.config?.folder} · {row.config?.quality}p
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="w-36 px-3 py-3 text-[var(--gd-text)]">
                      {row.total == null ? t('ytNotScannedYet') : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium tabular-nums">{row.synced || 0} / {row.total}</span>
                          {row.total > (row.synced || 0) && (
                            <span className="inline-flex items-center rounded-full bg-[var(--gd-primary-light)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--gd-primary)]">
                              {t('ytNewVideosBadge', { count: row.total - (row.synced || 0) })}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="w-40 px-3 py-3 text-[var(--gd-text-secondary)] whitespace-nowrap">
                      {formatSyncTime(row.lastSyncAt)}
                    </td>
                    <td className="w-36 px-3 py-3 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(row.status)}`}>
                        {(row.status === 'running' || row.status === 'scanning') && (
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--gd-primary)]" />
                        )}
                        {translateYoutubeStatus(row.status, t)}
                      </span>
                    </td>
                    <td
                      className="w-48 px-3.5 py-3 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center justify-end gap-1">
                        {locked && jobId ? (
                          <button
                            type="button"
                            onClick={() => onInspect?.(jobId)}
                            className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-lg border border-[var(--gd-primary)]/30 bg-[var(--gd-primary-light)] px-3 text-xs font-semibold text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary)]/20"
                          >
                            {t('ytViewProgress')}
                          </button>
                        ) : (
                          <>
                            <TooltipButton
                              type="button"
                              disabled={refreshingId === row.id}
                              onClick={() => handleRefresh(row)}
                              tooltip={refreshingId === row.id ? t('ytInspectingShort') : t('ytRefreshAction')}
                              aria-label={t('ytRefreshAction')}
                              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <svg
                                className={`h-4 w-4 ${refreshingId === row.id ? 'animate-spin text-[var(--gd-primary)]' : ''}`}
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                strokeWidth={1.8}
                              >
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                              </svg>
                            </TooltipButton>

                            <TooltipButton
                              type="button"
                              onClick={() => onEdit?.(row)}
                              tooltip={t('ytEditAction')}
                              aria-label={t('ytEditAction')}
                              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-primary)]/10 hover:text-[var(--gd-primary)]"
                            >
                              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                            </TooltipButton>

                            {canRetry && jobId && (
                              <TooltipButton
                                type="button"
                                onClick={() => handleRetry(row, jobId)}
                                tooltip={t('ytRetryAction')}
                                aria-label={t('ytRetryAction')}
                                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-amber-500/10 hover:text-amber-600 dark:hover:text-amber-400"
                              >
                                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8" />
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 3v5h5" />
                                </svg>
                              </TooltipButton>
                            )}

                            {hasNewOrUnscanned && (
                              <button
                                type="button"
                                onClick={() => handleSync(row)}
                                className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[var(--gd-primary)]/30 bg-[var(--gd-primary-light)] px-2.5 text-xs font-semibold text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary)]/20"
                              >
                                <svg className="h-3.5 w-3.5 shrink-0 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                                  <path d="M8 5v14l11-7z" />
                                </svg>
                                <span>{t('ytSyncAction')}</span>
                              </button>
                            )}

                            <TooltipButton
                              type="button"
                              onClick={() => handleRemove(row)}
                              tooltip={t('ytRemovePlaylistAction')}
                              aria-label={t('ytRemovePlaylistAction')}
                              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-red-500/10 hover:text-red-500"
                            >
                              <IconClose className="h-4 w-4" />
                            </TooltipButton>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--gd-border)] bg-[var(--gd-surface)] px-3.5 py-2 text-xs text-[var(--gd-text-secondary)]">
        <span>{t('ytPlaylistsFooterCount', { count: filteredRows.length })}</span>
      </div>
    </div>
  );
}
