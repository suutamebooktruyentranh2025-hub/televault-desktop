import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconRefresh, IconDownload, IconRestore, IconDeleteForever } from '../components/DriveIcons';
import { SettingsSelect } from '../components/SettingsSelect';
import { TooltipButton } from '../components/TooltipButton';
import { WorkspaceSubHeader } from '../components/WorkspaceSubHeader';
import { BulkSelectionStrip } from '../components/BulkSelectionStrip';
import { useDialog } from '../context/DialogContext';
import { useToast } from '../context/ToastContext';
import { useI18n } from '../context/I18nContext';
import { formatDate, formatSize } from '../utils/format';
import { applyConditionalTruncationTitle } from '../utils/coverUrl';
import { getActionButtonClass, splitFileDisplayPath } from '../utils/workspaceUi';

const reasons = ['changed', 'deleted', 'rollback', 'pending'];

export function VersionsScreen({ memory, active = true, vault, path, onClear, expectedChatId }) {
  const { t } = useI18n();
  const { confirm, alert } = useDialog();
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  // The parent remounts this screen when the owned vault or file path changes.
  const [saved] = useState(() => (memory?.current?.path === path ? memory?.current : null));
  const [query, setQuery] = useState(saved?.query ?? '');
  const [source, setSource] = useState(saved?.source ?? '');
  const [reason, setReason] = useState(saved?.reason ?? '');
  const [date, setDate] = useState(saved?.date ?? '');
  const [limit, setLimit] = useState(saved?.limit ?? 100);
  const [selected, setSelected] = useState(() => saved?.selected ?? new Set());
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const api = window.televault.vault;

  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const result = await api.versions(path);
      if (id !== request.current) return;
      if (Number(expectedChatId) && Number(expectedChatId) !== Number(result.chatId)) throw new Error();
      setData(result);
    } catch {
      if (id === request.current) setData({ ok: false });
    }
  }, [api, path, expectedChatId]);

  useEffect(() => {
    if (!active) return;
    void load();
    let timer;
    const unsubscribe = api.onChanged(() => {
      clearTimeout(timer);
      timer = setTimeout(load, 400);
    });
    return () => {
      request.current++;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [active, api, load]);

  const rows = useMemo(() => {
    const text = query.trim().toLowerCase();
    const start = date ? new Date(date + 'T00:00:00').getTime() : 0;
    return (data?.rows || []).filter(
      (row) =>
        (!source || row.source === source) &&
        (!reason || row.reason === reason) &&
        row.archivedAt >= start &&
        row.original.toLowerCase().includes(text),
    );
  }, [data, query, source, reason, date]);

  const listRef = useRef(null);
  const top = useRef(saved?.top ?? 0);
  useLayoutEffect(() => {
    if (memory) memory.current = { path, query, source, reason, date, limit, selected, top: top.current };
  }, [memory, path, query, source, reason, date, limit, selected]);
  useLayoutEffect(() => {
    if (active && listRef.current) listRef.current.scrollTop = top.current;
  }, [active, data?.ok]);

  function changeFilter(setFilter, value) {
    setFilter(value);
    setSelected(new Set());
    setLimit(100);
    top.current = 0;
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  useEffect(() => {
    if (!data?.ok) return;
    setSelected((previous) => {
      if (!previous.size) return previous;
      const ids = new Set(data.rows.map((row) => row.messageId));
      const remaining = [...previous].filter((id) => ids.has(id));
      return remaining.length === previous.size ? previous : new Set(remaining);
    });
  }, [data]);

  // New versions can push checked rows beyond the current page during sync.
  const visible = selected.size
    ? rows.filter((row, index) => index < limit || selected.has(row.messageId))
    : rows.slice(0, limit);
  const chosen = visible.filter((row) => selected.has(row.messageId));
  const duplicate = new Set(chosen.map((row) => row.original)).size !== chosen.length;

  async function apply(action, items) {
    if (busy || !items.length) return;
    const restoring = action === 'restore';
    const label = t(restoring ? 'restore' : 'deleteForever');
    const count = items.length;
    const message = t(restoring ? 'versionsRestore' : 'versionsRemove', {
      count,
      displaced: items.filter((row) => row.currentId).length,
    });
    let result;
    setBusy(true);
    try {
      await confirm(message + (count === 1 ? '\n' + items[0].original : ''), {
        title: label,
        confirmLabel: label,
        busyLabel: t('processing'),
        variant: restoring ? 'primary' : 'danger',
        icon: restoring ? 'restore' : null,
        onConfirm: async () => {
          try {
            result = await api.applyVersions(data.chatId, items, action);
          } catch {
            result = { ok: false };
          } finally {
            await Promise.allSettled([load(), vault.refresh()]);
          }
        },
      });
      if (result?.ok) {
        setSelected(new Set());
        showToast(t('versionsDone', { count }));
      } else if (result) {
        alert(label, result.busy ? t('versionsBusy') : t('versionsFailed', { count, done: result.completed || 0 }));
      }
    } finally {
      setBusy(false);
    }
  }

  async function download(row) {
    try {
      const result = await api.downloadVersion(data.chatId, row);
      if (result.cancelled) return;
      if (!result.ok) throw new Error();
      showToast(t('downloadDone', { path: result.path }));
    } catch {
      alert(t('download'), t('errorGeneric'));
    }
  }

  function toggleRowSelection(messageId) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });
  }

  function toggleDetails(messageId) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });
  }

  const sourceName = (value) => t(value === 'local' ? 'syncLocalTitle' : 'gdriveSection');

  return (
    <section className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-[var(--gd-bg)] text-[var(--gd-text)]">
      <WorkspaceSubHeader className="flex-col items-stretch !gap-2">
        {path && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--gd-primary)]/25 bg-[var(--gd-primary-light)]/50 px-3.5 py-2 text-xs">
            <div className="min-w-0 flex-1">
              <p
                className="truncate font-semibold text-[var(--gd-text)]"
                onMouseEnter={(e) => applyConditionalTruncationTitle(e, path)}
              >
                {path}
              </p>
              {data?.current && (
                <p className="mt-0.5 text-[var(--gd-text-secondary)]">
                  {t('versionsCurrent')} · {formatSize(data.current.size)} · {formatDate(data.current.mtime)}
                </p>
              )}
              {data?.aliases?.map((name) => (
                <p
                  className="mt-0.5 truncate text-[var(--gd-text-secondary)]"
                  key={name}
                  onMouseEnter={(e) => applyConditionalTruncationTitle(e, name)}
                >
                  {t('versionsPrevious')} · {name}
                </p>
              ))}
            </div>
            <button
              type="button"
              className={getActionButtonClass('soft-primary', 'sm')}
              onClick={onClear}
            >
              {t('versionsAll')}
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0">
            <div className="tv-focus-ring relative flex h-9 min-w-[180px] flex-1 items-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)]">
              <svg
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--gd-text-secondary)]"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.8}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 100-15 7.5 7.5 0 000 15z" />
              </svg>
              <input
                type="search"
                className="h-full min-w-0 flex-1 bg-transparent pl-9 pr-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)]/70"
                aria-label={t('versionsSearch')}
                placeholder={t('versionsSearch')}
                value={query}
                onChange={(e) => changeFilter(setQuery, e.target.value)}
              />
            </div>

            <SettingsSelect
              size="sm"
              style={{ width: 168 }}
              value={source}
              onChange={(value) => changeFilter(setSource, value)}
              ariaLabel={t('versionsSource')}
              options={['', 'local', 'gdrive'].map((value) => ({
                value,
                label: value ? sourceName(value) : t('versionsSource'),
              }))}
            />

            <SettingsSelect
              size="sm"
              style={{ width: 186 }}
              value={reason}
              onChange={(value) => changeFilter(setReason, value)}
              ariaLabel={t('versionsReason')}
              options={['', ...reasons].map((value) => ({
                value,
                label: t(value ? 'version_' + value : 'versionsReason'),
              }))}
            />

            <label className="tv-focus-ring inline-flex h-9 items-center gap-2 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-xs text-[var(--gd-text-secondary)]">
              <span className="whitespace-nowrap font-medium">{t('versionsFrom')}</span>
              <input
                type="date"
                className="bg-transparent text-xs text-[var(--gd-text)]"
                value={date}
                onChange={(e) => changeFilter(setDate, e.target.value)}
              />
            </label>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden xl:inline text-xs text-[var(--gd-text-secondary)]">
              {t('versionsHint')}
            </span>
            <TooltipButton
              type="button"
              tooltip={t('versionsRefresh')}
              aria-label={t('versionsRefresh')}
              disabled={busy}
              onClick={load}
              className={getActionButtonClass('icon')}
            >
              <IconRefresh className="h-4 w-4 shrink-0" />
            </TooltipButton>
          </div>
        </div>
      </WorkspaceSubHeader>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs">
          {!data ? (
            <div className="flex flex-1 items-center justify-center p-8 text-xs text-[var(--gd-text-secondary)]">
              {t('loading')}
            </div>
          ) : !data.ok ? (
            <div role="alert" className="flex flex-1 items-center justify-center p-8 text-xs text-[var(--gd-danger)]">
              {t('errorGeneric')}
            </div>
          ) : !rows.length ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-10 text-center text-xs text-[var(--gd-text-secondary)]">
              <span>{t('versionsEmpty')}</span>
              <span className="xl:hidden opacity-80">{t('versionsHint')}</span>
            </div>
          ) : (
            <>
              {chosen.length > 0 && (
                <BulkSelectionStrip
                  checked={chosen.length === visible.length && visible.length > 0}
                  onToggleAll={(checked) =>
                    setSelected(new Set(checked ? visible.map((row) => row.messageId) : []))
                  }
                  toggleAriaLabel={t('versionsSelect')}
                  summary={t('versionsCount', { selected: chosen.length, total: rows.length })}
                  warning={duplicate ? t('versionsOne') : null}
                  actions={
                    <>
                      <button
                        type="button"
                        className={getActionButtonClass('primary', 'sm')}
                        disabled={busy || duplicate}
                        onClick={() => apply('restore', chosen)}
                      >
                        <IconRestore className="h-3.5 w-3.5 shrink-0" />
                        <span>{t('restore')}</span>
                      </button>
                      <button
                        type="button"
                        className={getActionButtonClass('danger', 'sm')}
                        disabled={busy}
                        onClick={() => apply('remove', chosen)}
                      >
                        <IconDeleteForever className="h-3.5 w-3.5 shrink-0" />
                        <span>{t('deleteForever')}</span>
                      </button>
                    </>
                  }
                />
              )}

              <div
                ref={listRef}
                className="min-h-0 flex-1 overflow-auto"
                onScroll={(event) => {
                  top.current = event.currentTarget.scrollTop;
                  if (memory?.current) memory.current.top = top.current;
                }}
              >
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--gd-surface-elevated)] text-left text-[var(--gd-text-secondary)]">
                    <tr>
                      <th className="w-11 px-3 py-2.5">
                        <input
                          type="checkbox"
                          className="gd-row-checkbox"
                          aria-label={t('versionsSelect')}
                          checked={visible.length > 0 && chosen.length === visible.length}
                          onChange={(e) =>
                            setSelected(new Set(e.target.checked ? visible.map((row) => row.messageId) : []))
                          }
                        />
                      </th>
                      <th className="px-3 py-2.5 font-medium">{t('colName')}</th>
                      <th className="hidden md:table-cell w-52 px-3 py-2.5 font-medium">{t('versionsSource')}</th>
                      <th className="hidden sm:table-cell w-44 px-3 py-2.5 font-medium">{t('colModified')}</th>
                      <th className="w-28 px-3 py-2.5 text-right font-medium">{t('colSize')}</th>
                      <th className="w-40 px-3 py-2.5 text-right font-medium" aria-hidden />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--gd-border)]">
                    {visible.map((row) => {
                      const isSelected = selected.has(row.messageId);
                      const isExpanded = expandedIds.has(row.messageId);
                      const { fileName, parentPath } = splitFileDisplayPath(row.original);

                      return (
                        <tr
                          key={row.messageId}
                          className={`transition-colors ${
                            isSelected ? 'bg-[var(--gd-selected)]' : 'hover:bg-[var(--gd-surface-hover)]'
                          }`}
                        >
                          <td className="px-3 py-2.5 align-top pt-3">
                            <input
                              type="checkbox"
                              className="gd-row-checkbox"
                              aria-label={row.original}
                              checked={isSelected}
                              onChange={() => toggleRowSelection(row.messageId)}
                            />
                          </td>
                          <td className="px-3 py-2.5 min-w-0 align-top">
                            <div
                              className="truncate text-sm font-medium text-[var(--gd-text)]"
                              onMouseEnter={(e) => applyConditionalTruncationTitle(e, fileName || row.original)}
                            >
                              {fileName || row.original}
                            </div>
                            <div
                              className="mt-0.5 truncate text-xs text-[var(--gd-text-secondary)]"
                              onMouseEnter={(e) => applyConditionalTruncationTitle(e, row.original)}
                            >
                              {parentPath}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 md:hidden">
                              <span className="inline-flex items-center rounded-full border border-[var(--gd-primary)]/25 bg-[var(--gd-primary-light)] px-2 py-0.5 text-xs font-medium text-[var(--gd-primary)]">
                                {sourceName(row.source)} · {t('version_' + row.reason)}
                              </span>
                              <span className="text-[var(--gd-text-secondary)] sm:hidden">
                                {formatDate(row.archivedAt)}
                              </span>
                            </div>
                            {isExpanded && (
                              <div className="mt-2 space-y-1 rounded-lg border border-[var(--gd-border)] bg-[var(--gd-bg)] px-2.5 py-2 text-xs text-[var(--gd-text-secondary)]">
                                <p className="break-all">
                                  <span className="font-medium text-[var(--gd-text)]">{t('versionsFileDate')}:</span>{' '}
                                  {formatDate(row.mtime)}
                                </p>
                                <p className="break-all font-mono">
                                  <span className="font-sans font-medium text-[var(--gd-text)]">{t('versionsHash')}:</span>{' '}
                                  {row.sha256}
                                </p>
                              </div>
                            )}
                          </td>
                          <td className="hidden md:table-cell px-3 py-2.5 align-top pt-3">
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                                row.source === 'gdrive'
                                  ? 'border-[var(--gd-primary)]/25 bg-[var(--gd-primary-light)] text-[var(--gd-primary)]'
                                  : 'border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-[var(--gd-text)]'
                              }`}
                            >
                              {sourceName(row.source)} · {t('version_' + row.reason)}
                            </span>
                          </td>
                          <td className="hidden sm:table-cell px-3 py-2.5 align-top pt-3 text-[var(--gd-text-secondary)] whitespace-nowrap">
                            {formatDate(row.archivedAt)}
                          </td>
                          <td className="px-3 py-2.5 align-top pt-3 text-right font-mono tabular-nums text-[var(--gd-text-secondary)] whitespace-nowrap">
                            {formatSize(row.size)}
                          </td>
                          <td className="px-3 py-2.5 align-top pt-2.5 text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => toggleDetails(row.messageId)}
                                className="h-8 rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] px-2 text-xs font-medium text-[var(--gd-text-secondary)] hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)] transition-colors"
                              >
                                {t(isExpanded ? 'versionsHideDetails' : 'versionsDetails')}
                              </button>
                              <TooltipButton
                                type="button"
                                tooltip={t('download')}
                                aria-label={t('download')}
                                disabled={busy}
                                onClick={() => download(row)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-text-secondary)] hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-primary)] transition-colors disabled:opacity-40"
                              >
                                <IconDownload className="h-4 w-4 shrink-0" />
                              </TooltipButton>
                              <TooltipButton
                                type="button"
                                tooltip={t('restore')}
                                aria-label={t('restore')}
                                disabled={busy}
                                onClick={() => apply('restore', [row])}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] transition-colors disabled:opacity-40"
                              >
                                <IconRestore className="h-4 w-4 shrink-0" />
                              </TooltipButton>
                              <TooltipButton
                                type="button"
                                tooltip={t('deleteForever')}
                                aria-label={t('deleteForever')}
                                disabled={busy}
                                onClick={() => apply('remove', [row])}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gd-danger)] hover:bg-red-500/10 transition-colors disabled:opacity-40"
                              >
                                <IconDeleteForever className="h-4 w-4 shrink-0" />
                              </TooltipButton>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {visible.length < rows.length && (
                  <div className="border-t border-[var(--gd-border)] p-3 text-center">
                    <button
                      type="button"
                      className={getActionButtonClass('secondary', 'sm')}
                      onClick={() => setLimit(limit + 100)}
                    >
                      {t('versionsMore')}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
