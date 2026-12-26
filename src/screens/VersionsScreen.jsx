import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconRefresh, IconDownload, IconRestore, IconDeleteForever } from '../components/DriveIcons';
import { SettingsSelect } from '../components/SettingsSelect';
import { TooltipButton } from '../components/TooltipButton';
import { useDialog } from '../context/DialogContext';
import { useToast } from '../context/ToastContext';
import { useI18n } from '../context/I18nContext';
import { formatDate, formatSize } from '../utils/format';

const button = 'inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium cursor-pointer hover:bg-[var(--gd-hover)] disabled:opacity-40 disabled:cursor-default';
const input = 'h-9 rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] px-3 text-sm text-[var(--gd-text)] focus:border-[var(--gd-primary)] focus:outline-none';
const reasons = ['changed', 'deleted', 'rollback', 'pending'];

export function VersionsScreen({ memory, active = true, vault, path, onClear, expectedChatId }) {
  const { t } = useI18n();
  const { confirm, alert } = useDialog();
  const { showToast } = useToast();
  const [data, setData] = useState(null);
  // The parent remounts this screen when the owned vault or file path changes.
  const [saved] = useState(() => memory?.current?.path === path ? memory?.current : null);
  const [query, setQuery] = useState(saved?.query ?? '');
  const [source, setSource] = useState(saved?.source ?? '');
  const [reason, setReason] = useState(saved?.reason ?? '');
  const [date, setDate] = useState(saved?.date ?? '');
  const [limit, setLimit] = useState(saved?.limit ?? 100);
  const [selected, setSelected] = useState(() => saved?.selected ?? new Set());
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
    return () => { request.current++; clearTimeout(timer); unsubscribe?.(); };
  }, [active, api, load]);

  const rows = useMemo(() => {
    const text = query.trim().toLowerCase();
    const start = date ? new Date(date + 'T00:00:00').getTime() : 0;
    return (data?.rows || []).filter(row => (!source || row.source === source)
      && (!reason || row.reason === reason) && row.archivedAt >= start
      && row.original.toLowerCase().includes(text));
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
    setSelected(previous => {
      if (!previous.size) return previous;
      const ids = new Set(data.rows.map(row => row.messageId));
      const remaining = [...previous].filter(id => ids.has(id));
      return remaining.length === previous.size ? previous : new Set(remaining);
    });
  }, [data]);
  // New versions can push checked rows beyond the current page during sync.
  const visible = selected.size
    ? rows.filter((row, index) => index < limit || selected.has(row.messageId))
    : rows.slice(0, limit);
  const chosen = visible.filter(row => selected.has(row.messageId));
  const duplicate = new Set(chosen.map(row => row.original)).size !== chosen.length;

  async function apply(action, items) {
    if (busy || !items.length) return;
    const restoring = action === 'restore';
    const label = t(restoring ? 'restore' : 'deleteForever');
    const count = items.length;
    const message = t(restoring ? 'versionsRestore' : 'versionsRemove', {
      count, displaced: items.filter(row => row.currentId).length,
    });
    let result;
    setBusy(true);
    try {
      await confirm(message + (count === 1 ? '\n' + items[0].original : ''), {
        title: label, confirmLabel: label, busyLabel: t('processing'),
        variant: restoring ? 'primary' : 'danger', icon: restoring ? 'restore' : null,
        onConfirm: async () => {
          try { result = await api.applyVersions(data.chatId, items, action); }
          catch { result = { ok: false }; }
          finally { await Promise.allSettled([load(), vault.refresh()]); }
        },
      });
      if (result?.ok) {
        setSelected(new Set());
        showToast(t('versionsDone', { count }));
      } else if (result) alert(label, result.busy ? t('versionsBusy') : t('versionsFailed', { count, done: result.completed || 0 }));
    } finally { setBusy(false); }
  }

  async function download(row) {
    try {
      const result = await api.downloadVersion(data.chatId, row);
      if (result.cancelled) return;
      if (!result.ok) throw new Error();
      showToast(t('downloadDone', { path: result.path }));
    } catch { alert(t('download'), t('errorGeneric')); }
  }

  function tool(key, Icon, click, danger = false) {
    return <TooltipButton tooltip={t(key)} aria-label={t(key)} disabled={busy} onClick={click}
      className={button + ' w-9 px-0 ' + (danger ? 'text-red-500' : 'text-[var(--gd-primary)]')}>
      <Icon className="size-4 shrink-0" />
    </TooltipButton>;
  }
  const sourceName = value => t(value === 'local' ? 'syncLocalTitle' : 'gdriveSection');
  return (
    <section className="flex min-h-0 w-full flex-1 flex-col text-[var(--gd-text)]">
      <div className="space-y-3 border-b border-[var(--gd-border)] p-4">
        {path && <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <p className="break-all font-medium">{path}</p>
            {data?.current && <p className="text-xs">{t('versionsCurrent')} · {formatSize(data.current.size)} · {formatDate(data.current.mtime)}</p>}
            {data?.aliases?.map(name => <p className="break-all text-xs" key={name}>{t('versionsPrevious')} · {name}</p>)}
          </div>
          <button className={button + ' shrink-0 text-[var(--gd-primary)]'} onClick={onClear}>{t('versionsAll')}</button>
        </div>}
        <p className="text-sm text-[var(--gd-text-secondary)]">{t('versionsHint')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className={input + ' min-w-40 flex-1'} aria-label={t('versionsSearch')} placeholder={t('versionsSearch')} value={query} onChange={e => changeFilter(setQuery, e.target.value)} />
          <SettingsSelect size="sm" style={{ width: 166 }} value={source} onChange={value => changeFilter(setSource, value)} ariaLabel={t('versionsSource')} options={['', 'local', 'gdrive'].map(value => ({ value, label: value ? sourceName(value) : t('versionsSource') }))} />
          <SettingsSelect size="sm" style={{ width: 185 }} value={reason} onChange={value => changeFilter(setReason, value)} ariaLabel={t('versionsReason')} options={['', ...reasons].map(value => ({ value, label: t(value ? 'version_' + value : 'versionsReason') }))} />
          <label className="flex items-center gap-2 text-xs">{t('versionsFrom')}<input type="date" className={input} value={date} onChange={e => changeFilter(setDate, e.target.value)} /></label>
          {tool('versionsRefresh', IconRefresh, load)}
        </div>
      </div>
      {!data ? <p className="p-6">{t('loading')}</p> : !data.ok ? <p role="alert" className="p-6">{t('errorGeneric')}</p> :
        !rows.length ? <p className="p-10 text-center text-sm text-[var(--gd-text-secondary)]">{t('versionsEmpty')}</p> :
        <>
          <div className="flex min-h-12 flex-wrap items-center gap-3 border-b border-[var(--gd-border)] px-4 py-1 text-sm">
            <input type="checkbox" aria-label={t('versionsSelect')} checked={chosen.length === visible.length}
              onChange={e => setSelected(new Set(e.target.checked ? visible.map(row => row.messageId) : []))} />
            <span className="mr-auto">{t('versionsCount', { selected: chosen.length, total: rows.length })}</span>
            {duplicate && <span className="text-xs">{t('versionsOne')}</span>}
            {!!chosen.length && <>
              <button className={button + ' bg-[var(--gd-primary)] text-white'} disabled={busy || duplicate} onClick={() => apply('restore', chosen)}>{t('restore')}</button>
              <button className={button + ' text-red-500'} disabled={busy} onClick={() => apply('remove', chosen)}>{t('deleteForever')}</button>
            </>}
          </div>
          <div ref={listRef} className="min-h-0 flex-1 overflow-auto" onScroll={event => {
            top.current = event.currentTarget.scrollTop;
            if (memory?.current) memory.current.top = top.current;
          }}>
            {visible.map(row => <div key={row.messageId} className={'flex items-center gap-3 border-b border-[var(--gd-border)] px-4 py-3 ' + (selected.has(row.messageId) ? 'bg-[var(--gd-selected)]' : '')}>
              <input type="checkbox" aria-label={row.original} checked={selected.has(row.messageId)} onChange={() => {
                const next = new Set(selected);
                if (next.has(row.messageId)) next.delete(row.messageId); else next.add(row.messageId);
                setSelected(next);
              }} />
              <div className="min-w-0 flex-1 text-xs text-[var(--gd-text-secondary)]">
                <details>
                  <summary className="cursor-pointer break-all text-sm font-medium text-[var(--gd-text)]">{row.original}</summary>
                  <p className="mt-1 break-all">{t('versionsFileDate')} · {formatDate(row.mtime)}</p>
                  <p className="break-all font-mono">{t('versionsHash')} · {row.sha256}</p>
                </details>
                <p className="mt-1">{formatDate(row.archivedAt)} · {sourceName(row.source)} · {t('version_' + row.reason)} · {formatSize(row.size)}</p>
              </div>
              <div className="flex shrink-0">
                {tool('download', IconDownload, () => download(row))}
                {tool('restore', IconRestore, () => apply('restore', [row]))}
                {tool('deleteForever', IconDeleteForever, () => apply('remove', [row]), true)}
              </div>
            </div>)}
            {visible.length < rows.length && <button className={button + ' mx-auto my-3 block'} onClick={() => setLimit(limit + 100)}>{t('versionsMore')}</button>}
          </div>
        </>}
    </section>
  );
}
