import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVaultRequestGuard } from '../hooks/useVaultRequestGuard';
import { restoredDuplicateGroups } from '../utils/folderNavigation';
import { IconDeleteForever, IconFolder, IconRename } from '../components/DriveIcons';
import { FolderSearchToggle } from '../components/FolderSearchToggle';
import { SettingsSelect } from '../components/SettingsSelect';
import { TooltipButton } from '../components/TooltipButton';
import { WorkspaceSubHeader } from '../components/WorkspaceSubHeader';
import { BulkSelectionStrip } from '../components/BulkSelectionStrip';
import { getActionButtonClass } from '../utils/workspaceUi';
import { applyConditionalTruncationTitle } from '../utils/coverUrl';
import {
  filterDuplicateGroups,
  groupWastedBytes,
  isOriginalSmallerThanConflict,
  sortDuplicateGroups,
} from '../utils/duplicateListView';
import { formatVaultEditError } from '../utils/vaultEditError';
import { useDialog } from '../context/DialogContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../context/ToastContext';

const vault_api = window.televault?.vault;

function parent_folder_path(file_path) {
  const path_text = String(file_path || '');
  const slash_index = path_text.lastIndexOf('/');
  if (slash_index <= 0) return '/';
  return path_text.slice(0, slash_index + 1);
}

function remove_members_from_groups(group_list, message_ids) {
  const removed_id_set = new Set(message_ids);
  const next_groups = [];
  for (const group_item of group_list) {
    const next_members = (group_item.members || []).filter(
      (member_item) => !removed_id_set.has(member_item.messageId),
    );
    if (next_members.length >= 2) {
      next_groups.push({ ...group_item, members: next_members });
    }
  }
  return next_groups;
}

function short_sha(sha_text) {
  if (!sha_text || sha_text.length < 12) return sha_text || '—';
  return `${sha_text.slice(0, 8)}…`;
}

function format_size(size_value) {
  if (!size_value) return '0 B';
  if (size_value < 1024) return `${size_value} B`;
  if (size_value < 1024 * 1024) return `${(size_value / 1024).toFixed(1)} KB`;
  return `${(size_value / (1024 * 1024)).toFixed(1)} MB`;
}

function build_summary(group_list) {
  return {
    groupCount: group_list.length,
    fileCount: group_list.reduce((total_count, group_item) => total_count + (group_item.members?.length || 0), 0),
  };
}

function get_duplicate_member_ids(group_item) {
  const member_list = group_item.members || [];
  const has_original = member_list.some((member_item) => member_item.isOriginal);
  return member_list
    .filter((member_item, member_index) =>
      has_original ? !member_item.isOriginal : member_index > 0,
    )
    .map((member_item) => member_item.messageId);
}

/** Pre-select duplicates (except original) for all groups — keep collapsed. */
function build_initial_selection_state(group_list) {
  const selected_id_set = new Set();
  for (const group_item of group_list || []) {
    for (const message_id of get_duplicate_member_ids(group_item)) {
      selected_id_set.add(message_id);
    }
  }
  return [...selected_id_set];
}

export function DuplicatesScreen({ history, onOpenFolder }) {
  const [saved] = useState(() => history.current()?.duplicateState);
  const listRef = useRef(null);
  const pendingRestore = useRef(saved);
  const scanGuard = useVaultRequestGuard(history);

  const { t } = useI18n();
  const { prompt, confirm, alert } = useDialog();
  const { showToast } = useToast();
  const [group_list, set_group_list] = useState([]);
  const [summary_state, set_summary_state] = useState({ groupCount: 0, fileCount: 0 });
  const [loading_state, set_loading_state] = useState(false);
  const [error_text, set_error_text] = useState('');
  const [expanded_group_ids, set_expanded_group_ids] = useState([]);
  const [resolving_group_id, set_resolving_group_id] = useState(null);
  const [deleting_message_ids, set_deleting_message_ids] = useState([]);
  const [delete_progress, set_delete_progress] = useState(null);
  const [selected_message_ids, set_selected_message_ids] = useState([]);
  const [search_query, set_search_query] = useState(saved?.query ?? '');
  const [foldersOnly, setFoldersOnly] = useState(saved?.foldersOnly ?? false);
  const searchLabel = t(foldersOnly ? 'searchFolderPlaceholder' : 'duplicatesSearchPlaceholder');
  const [sort_field, set_sort_field] = useState(saved?.field ?? 'wasted');
  const [sort_direction, set_sort_direction] = useState(saved?.direction ?? 'desc');

  const selected_id_set = useMemo(() => new Set(selected_message_ids), [selected_message_ids]);
  const deleting_id_set = useMemo(() => new Set(deleting_message_ids), [deleting_message_ids]);
  const expanded_id_set = useMemo(() => new Set(expanded_group_ids), [expanded_group_ids]);
  const is_deleting = deleting_message_ids.length > 0;
  const actions_busy = resolving_group_id != null || is_deleting;
  const busy_ref = useRef(false);

  useEffect(() => {
    const api = window.televault?.vault || vault_api;
    const cleanup = api?.onDeleteProgress?.((progress) => {
      set_delete_progress(progress);
    });
    return () => cleanup?.();
  }, []);

  function toggle_group_expanded(group_item) {
    const group_id = group_item.id;
    const is_closing = expanded_id_set.has(group_id);

    set_expanded_group_ids((previous_ids) => {
      if (previous_ids.includes(group_id)) {
        return previous_ids.filter((id) => id !== group_id);
      }
      return [...previous_ids, group_id];
    });

    // When opening a group, pre-select every copy except the original (first / Gốc).
    if (!is_closing) {
      const duplicate_ids = get_duplicate_member_ids(group_item);
      if (duplicate_ids.length === 0) return;
      set_selected_message_ids((previous_ids) => {
        const next_id_set = new Set(previous_ids);
        for (const message_id of duplicate_ids) next_id_set.add(message_id);
        return [...next_id_set];
      });
    }
  }

  const run_scan = useCallback(async () => {
    const isCurrent = scanGuard.begin(history);
    if (!isCurrent) return;
    set_loading_state(true);
    set_error_text('');
    try {
      const result_data = await vault_api?.scanDuplicates();
      if (!isCurrent()) return;
      if (!result_data?.ok) {
        pendingRestore.current = null;
        set_group_list([]);
        set_summary_state({ groupCount: 0, fileCount: 0 });
        set_expanded_group_ids([]);
        set_selected_message_ids([]);
        set_error_text(result_data?.error || t('duplicatesError'));
        return;
      }

      const next_groups = result_data.groups || [];
      if (!next_groups.length) pendingRestore.current = null;
      const restore = pendingRestore.current;
      set_group_list(next_groups);
      set_summary_state(result_data.summary || build_summary(next_groups));
      if (restore) {
        const members = new Set(next_groups.flatMap(group => group.members.map(member => member.messageId)));
        set_expanded_group_ids(restoredDuplicateGroups(next_groups, restore));
        set_selected_message_ids(restore.selected.filter(id => members.has(id)));
      } else {
        set_expanded_group_ids([]);
        set_selected_message_ids(build_initial_selection_state(next_groups));
      }
    } catch (error_object) {
      if (!isCurrent()) return;
      pendingRestore.current = null;
      set_group_list([]);
      set_summary_state({ groupCount: 0, fileCount: 0 });
      set_expanded_group_ids([]);
      set_selected_message_ids([]);
      set_error_text(String(error_object?.message || error_object || t('duplicatesError')));
    } finally {
      if (isCurrent()) set_loading_state(false);
    }
  }, [history, scanGuard, t]);

  useEffect(() => {
    void run_scan();
  }, [run_scan]);

  const visible_groups = useMemo(() => {
    const filtered_groups = filterDuplicateGroups(group_list, search_query, foldersOnly);
    return sortDuplicateGroups(filtered_groups, {
      field: sort_field,
      direction: sort_direction,
    });
  }, [group_list, search_query, foldersOnly, sort_field, sort_direction]);

  const visible_summary = useMemo(() => build_summary(visible_groups), [visible_groups]);

  useLayoutEffect(() => {
    const restore = pendingRestore.current;
    if (!restore || loading_state || !group_list.length || !listRef.current) return;
    const list = listRef.current;
    const anchor = Array.from(list.querySelectorAll('[data-duplicate-group]'))
      .find(node => node.dataset.duplicateGroup === restore.anchor);
    list.scrollTop = anchor
      ? list.scrollTop + anchor.getBoundingClientRect().top - list.getBoundingClientRect().top - restore.offset
      : restore.top;
    pendingRestore.current = null;
  }, [group_list, loading_state]);

  // Switching to Trash or another owned vault unmounts the duplicates panel.
  // Keep only controls and IDs. A fresh scan validates them on return.
  useLayoutEffect(() => {
    if (history.current()?.id !== 'duplicates' || pendingRestore.current) return;
    history.remember({ duplicateState: {
      query: search_query, foldersOnly, field: sort_field, direction: sort_direction,
      expanded: expanded_group_ids, selected: selected_message_ids,
      top: listRef.current?.scrollTop ?? 0,
    } });
  }, [history, search_query, foldersOnly, sort_field, sort_direction, expanded_group_ids, selected_message_ids]);

  function openFolderFromGroup(path, groupId) {
    const list = listRef.current;
    const anchor = list.querySelector('[data-duplicate-group="' + CSS.escape(String(groupId)) + '"]');
    history.remember({ duplicateState: {
      query: search_query, foldersOnly, field: sort_field, direction: sort_direction,
      expanded: expanded_group_ids, selected: selected_message_ids,
      top: list.scrollTop, anchor: String(groupId),
      offset: anchor ? anchor.getBoundingClientRect().top - list.getBoundingClientRect().top : 0,
    } });
    onOpenFolder(parent_folder_path(path));
  }

  const visible_duplicate_ids = useMemo(() => {
    const ids = [];
    for (const group_item of visible_groups) {
      for (const message_id of get_duplicate_member_ids(group_item)) {
        ids.push(message_id);
      }
    }
    return ids;
  }, [visible_groups]);

  const are_all_visible_selected = useMemo(() => {
    if (visible_duplicate_ids.length === 0) return false;
    return visible_duplicate_ids.every((id) => selected_id_set.has(id));
  }, [visible_duplicate_ids, selected_id_set]);

  function select_all_visible_duplicates() {
    set_selected_message_ids((previous_ids) => {
      const next_set = new Set(previous_ids);
      for (const message_id of visible_duplicate_ids) next_set.add(message_id);
      return [...next_set];
    });
  }

  function deselect_all_visible_duplicates() {
    set_selected_message_ids((previous_ids) => {
      const visible_set = new Set(visible_duplicate_ids);
      return previous_ids.filter((id) => !visible_set.has(id));
    });
  }

  function toggle_member_selected(message_id) {
    set_selected_message_ids((previous_ids) => {
      if (previous_ids.includes(message_id)) {
        return previous_ids.filter((id) => id !== message_id);
      }
      return [...previous_ids, message_id];
    });
  }

  function set_group_selection(group_item, should_select) {
    const member_ids = (group_item.members || []).map((member_item) => member_item.messageId);
    set_selected_message_ids((previous_ids) => {
      const previous_set = new Set(previous_ids);
      if (should_select) {
        for (const message_id of member_ids) previous_set.add(message_id);
      } else {
        for (const message_id of member_ids) previous_set.delete(message_id);
      }
      return [...previous_set];
    });
  }

  function select_keep_oldest_in_group(group_item) {
    const sorted = [...(group_item.members || [])].sort((a, b) => {
      const timeA = new Date(a.mtime).getTime() || 0;
      const timeB = new Date(b.mtime).getTime() || 0;
      if (timeA !== timeB) return timeA - timeB;
      return a.messageId - b.messageId;
    });
    const to_select = sorted.slice(1).map((m) => m.messageId);
    set_selected_message_ids((prev) => {
      const filtered = prev.filter((id) => !sorted.some((m) => m.messageId === id));
      return [...filtered, ...to_select];
    });
  }

  function select_keep_newest_in_group(group_item) {
    const sorted = [...(group_item.members || [])].sort((a, b) => {
      const timeA = new Date(a.mtime).getTime() || 0;
      const timeB = new Date(b.mtime).getTime() || 0;
      if (timeA !== timeB) return timeB - timeA;
      return b.messageId - a.messageId;
    });
    const to_select = sorted.slice(1).map((m) => m.messageId);
    set_selected_message_ids((prev) => {
      const filtered = prev.filter((id) => !sorted.some((m) => m.messageId === id));
      return [...filtered, ...to_select];
    });
  }

  async function run_rename(member_item) {
    if (actions_busy || member_item?.messageId == null) return;

    const current_name = String(member_item.path || '').split('/').pop() || '';
    const next_name = await prompt(t('newName'), current_name);
    const clean_name = String(next_name || '')
      .trim()
      .replace(/[/\\]/g, '');
    if (!clean_name || clean_name === current_name) return;

    set_error_text('');
    try {
      const result_data = await vault_api?.renameFile(member_item.messageId, clean_name);
      if (!result_data?.ok) {
        alert(t('renameResultErrorTitle'), t('renameResultFailed', {
          name: current_name,
          reason: formatVaultEditError(t, result_data?.error),
        }));
        return;
      }

      if (!result_data.changed) return;
      const next_path = result_data.path;
      set_group_list((previous_groups) =>
        previous_groups.map((group_item) => ({
          ...group_item,
          members: (group_item.members || []).map((group_member) =>
            group_member.messageId === member_item.messageId
              ? { ...group_member, path: next_path }
              : group_member,
          ),
        })),
      );
      showToast(t('renameResultSuccess'));
    } catch (error_object) {
      alert(t('renameResultErrorTitle'), t('renameResultFailed', {
        name: current_name,
        reason: formatVaultEditError(t, error_object),
      }));
    }
  }

  // Temporary: skip confirm dialogs for faster duplicate cleanup.
  async function run_keep(group_id, keep_message_id, trash_message_ids) {
    if (actions_busy) return;
    set_resolving_group_id(group_id);
    set_error_text('');

    try {
      const result_data = await vault_api?.resolveDuplicateGroup({
        keepMessageId: keep_message_id,
        trashMessageIds: trash_message_ids,
      });
      if (!result_data?.ok) {
        set_error_text(result_data?.error || t('duplicatesError'));
        return;
      }

      const removed_ids = new Set(trash_message_ids);
      set_selected_message_ids((previous_ids) => previous_ids.filter((id) => !removed_ids.has(id)));
      set_group_list((previous_groups) => {
        const next_groups = previous_groups.filter((group_item) => group_item.id !== group_id);
        set_summary_state(build_summary(next_groups));
        return next_groups;
      });
      set_expanded_group_ids((previous_ids) => previous_ids.filter((id) => id !== group_id));
      showToast(t('duplicatesKeepSuccess', { count: trash_message_ids.length }), { variant: 'default' });
    } catch (error_object) {
      set_error_text(String(error_object?.message || error_object || t('duplicatesError')));
    } finally {
      set_resolving_group_id(null);
    }
  }

  async function run_delete_forever(message_ids) {
    const unique_ids = [...new Set(message_ids)].filter((message_id) => message_id != null);
    if (unique_ids.length === 0 || actions_busy || busy_ref.current) return;

    const message = unique_ids.length > 1
      ? t('duplicatesDeleteConfirmBodyMultiple', { count: unique_ids.length })
      : t('duplicatesDeleteConfirmBody');

    await confirm(message, {
      title: t('duplicatesDeleteConfirmTitle'),
      confirmLabel: t('deleteForever'),
      busyLabel: t('duplicatesDeleting'),
      variant: 'danger',
      onConfirm: async () => {
        busy_ref.current = true;
        set_deleting_message_ids(unique_ids);
        set_delete_progress({ done: 0, total: unique_ids.length, percent: 0 });
        set_error_text('');

        try {
          const result_data = await vault_api?.deletePermanent(unique_ids, []);
          if (!result_data?.ok && (!result_data?.deletedCount || result_data.deletedCount === 0)) {
            set_error_text(result_data?.error || t('duplicatesError'));
            return;
          }

          const actually_deleted = result_data?.deletedIds || (result_data?.ok ? unique_ids : []);
          if (actually_deleted.length > 0) {
            const removed_id_set = new Set(actually_deleted);
            set_selected_message_ids((previous_ids) => previous_ids.filter((id) => !removed_id_set.has(id)));
            set_group_list((previous_groups) => {
              const next_groups = remove_members_from_groups(previous_groups, actually_deleted);
              set_summary_state(build_summary(next_groups));
              const remaining_id_set = new Set(next_groups.map((group_item) => group_item.id));
              set_expanded_group_ids((previous_ids) =>
                previous_ids.filter((id) => remaining_id_set.has(id)),
              );
              return next_groups;
            });
            showToast(t('duplicatesDeleteSuccess', { count: actually_deleted.length }), { variant: 'success' });
          }

          if (result_data?.failedCount > 0) {
            set_error_text(
              t('duplicatesDeletePartialSuccess', {
                deletedCount: result_data.deletedCount,
                total: unique_ids.length,
                failedCount: result_data.failedCount,
                error: result_data.error || t('duplicatesError'),
              }),
            );
          } else if (actually_deleted.length > 0) {
            set_delete_progress({ done: actually_deleted.length, total: unique_ids.length, percent: 100 });
          }
        } catch (error_object) {
          set_error_text(String(error_object?.message || error_object || t('duplicatesError')));
        } finally {
          busy_ref.current = false;
          set_deleting_message_ids([]);
          set_delete_progress(null);
        }
      },
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--gd-bg)] text-[var(--gd-text)]">
      <WorkspaceSubHeader>
        <div className="flex flex-1 flex-wrap items-center gap-2 min-w-0">
          <div className="@container tv-focus-ring relative flex h-9 min-w-[180px] flex-1 items-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] pr-1">
            <input
              type="search"
              value={search_query}
              onChange={(event_object) => set_search_query(event_object.target.value)}
              placeholder={searchLabel}
              className="h-full min-w-0 flex-1 bg-transparent pl-9 pr-1 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)]/70"
              aria-label={searchLabel}
            />
            <svg
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--gd-text-secondary)]"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 100-15 7.5 7.5 0 000 15z" />
            </svg>
            <FolderSearchToggle foldersOnly={foldersOnly} onChange={setFoldersOnly} />
          </div>

          <div className="inline-flex h-9 shrink-0 items-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] px-3 text-xs font-medium text-[var(--gd-text-secondary)] whitespace-nowrap tabular-nums">
            {search_query.trim()
              ? t('duplicatesSummaryFiltered', {
                  shownGroups: visible_summary.groupCount,
                  shownFiles: visible_summary.fileCount,
                  groups: summary_state.groupCount,
                  files: summary_state.fileCount,
                })
              : t('duplicatesSummary', {
                  groups: summary_state.groupCount,
                  files: summary_state.fileCount,
                })}
          </div>

          <SettingsSelect
            value={sort_field}
            onChange={(next_field) => set_sort_field(next_field)}
            options={[
              { value: 'wasted', label: t('duplicatesSortWasted') },
              { value: 'count', label: t('duplicatesSortCount') },
              { value: 'path', label: t('duplicatesSortPath') },
              { value: 'originalSmaller', label: t('duplicatesSortOriginalSmaller') },
            ]}
            className="shrink-0"
            size="sm"
            ariaLabel={t('duplicatesSortLabel')}
          />

          <TooltipButton
            type="button"
            className={getActionButtonClass('icon')}
            onClick={() =>
              set_sort_direction((previous_direction) =>
                previous_direction === 'desc' ? 'asc' : 'desc',
              )
            }
            tooltip={
              sort_direction === 'desc'
                ? t('duplicatesSortDesc')
                : t('duplicatesSortAsc')
            }
            aria-label={
              sort_direction === 'desc'
                ? t('duplicatesSortDesc')
                : t('duplicatesSortAsc')
            }
          >
            {sort_direction === 'desc' ? (
              <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9M3 12h5m10-4v12m0 0l-4-4m4 4l4-4" />
              </svg>
            ) : (
              <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9M3 12h5m10 8V8m0 0l-4 4m4-4l4 4" />
              </svg>
            )}
          </TooltipButton>

          <button
            type="button"
            className={getActionButtonClass('primary')}
            onClick={() => {
              pendingRestore.current = null;
              void run_scan();
            }}
            disabled={loading_state || actions_busy}
          >
            {loading_state ? (
              <>
                <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                <span>{t('duplicatesScanning')}</span>
              </>
            ) : (
              <>
                <svg
                  className="h-4 w-4 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                <span>{t('duplicatesScan')}</span>
              </>
            )}
          </button>
        </div>
      </WorkspaceSubHeader>

      {visible_duplicate_ids.length > 0 ? (
        <div className="px-3 pt-3 shrink-0">
          <BulkSelectionStrip
            rounded
            summary={
              selected_message_ids.length > 0
                ? t('duplicatesSelectedRatio', {
                    selected: selected_message_ids.length,
                    total: visible_duplicate_ids.length,
                  })
                : t('duplicatesNoneSelected')
            }
            actions={
              <>
                {are_all_visible_selected ? (
                  <button
                    type="button"
                    className={getActionButtonClass('secondary', 'sm')}
                    onClick={deselect_all_visible_duplicates}
                    disabled={actions_busy}
                  >
                    {t('duplicatesClearSelection')}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={getActionButtonClass('secondary', 'sm')}
                      onClick={select_all_visible_duplicates}
                      disabled={actions_busy}
                    >
                      {t('duplicatesSelectAllCopies', { n: visible_duplicate_ids.length })}
                    </button>
                    {selected_message_ids.length > 0 ? (
                      <button
                        type="button"
                        className={getActionButtonClass('secondary', 'sm')}
                        onClick={() => set_selected_message_ids([])}
                        disabled={actions_busy}
                      >
                        {t('duplicatesClearSelection')}
                      </button>
                    ) : null}
                  </>
                )}
                <button
                  type="button"
                  className={getActionButtonClass('danger', 'sm')}
                  onClick={() => void run_delete_forever(selected_message_ids)}
                  disabled={actions_busy || selected_message_ids.length === 0}
                >
                  {is_deleting
                    ? delete_progress?.total
                      ? `${delete_progress.done}/${delete_progress.total} (${delete_progress.percent}%)`
                      : t('duplicatesDeleting')
                    : t('duplicatesDeleteSelected', { n: selected_message_ids.length })}
                </button>
              </>
            }
          />
        </div>
      ) : null}

      <section
        ref={listRef}
        className="min-h-0 flex-1 overflow-auto p-3"
        onScroll={(event) => {
          const saved = history.current()?.duplicateState;
          if (saved && !pendingRestore.current) {
            history.remember({ duplicateState: { ...saved, top: event.currentTarget.scrollTop } });
          }
        }}
      >
        {error_text ? <p className="mb-3 text-xs font-medium text-[var(--gd-danger)]">{error_text}</p> : null}
        {resolving_group_id ? (
          <p className="mb-3 text-xs text-[var(--gd-text-secondary)]">{t('duplicatesResolving')}</p>
        ) : null}
        {is_deleting ? (
          <div className="mb-3 rounded-lg border border-[var(--gd-border)] bg-[var(--gd-card)] p-3 shadow-sm">
            <div className="flex items-center justify-between text-xs text-[var(--gd-text)] mb-1.5 font-medium">
              <span className="flex items-center gap-2">
                <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--gd-primary)] border-t-transparent" />
                {delete_progress?.total
                  ? t('duplicatesDeleteProgress', {
                      done: delete_progress.done,
                      total: delete_progress.total,
                      percent: delete_progress.percent,
                    })
                  : t('duplicatesDeleting')}
              </span>
              <span>{delete_progress?.percent ?? 0}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--gd-border)]">
              <div
                className="h-full bg-[var(--gd-primary)] transition-all duration-300 ease-out"
                style={{ width: `${delete_progress?.percent ?? 0}%` }}
              />
            </div>
          </div>
        ) : null}

        {loading_state && group_list.length === 0 ? (
          <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] p-8 text-center text-xs text-[var(--gd-text-secondary)]">{t('duplicatesScanning')}</div>
        ) : null}

        {!loading_state && group_list.length === 0 ? (
          <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] p-8 text-center text-xs text-[var(--gd-text-secondary)]">{t('duplicatesEmpty')}</div>
        ) : null}

        {!loading_state && group_list.length > 0 && visible_groups.length === 0 ? (
          <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] p-8 text-center text-xs text-[var(--gd-text-secondary)]">
            {t('duplicatesSearchEmpty')}
          </div>
        ) : null}

        <div className="flex flex-col gap-2.5">
          {visible_groups.map((group_item) => {
            const is_open = expanded_id_set.has(group_item.id);
            const is_resolving = resolving_group_id === group_item.id;
            const group_busy = is_resolving || is_deleting;
            const wasted_bytes = groupWastedBytes(group_item);
            const member_count = group_item.members?.length || 0;
            const group_member_ids = (group_item.members || []).map(
              (member_item) => member_item.messageId,
            );
            const selected_in_group = group_member_ids.filter((message_id) =>
              selected_id_set.has(message_id),
            ).length;
            const all_group_selected =
              group_member_ids.length > 0 && selected_in_group === group_member_ids.length;

            const has_group_selection = selected_in_group > 0;
            const original_undersized = isOriginalSmallerThanConflict(group_item);

            return (
              <div
                key={group_item.id}
                data-duplicate-group={group_item.id}
                className={`rounded-xl border bg-[var(--gd-surface)] shadow-xs overflow-hidden ${
                  original_undersized
                    ? 'border-[var(--gd-danger)]'
                    : has_group_selection
                      ? 'border-[var(--gd-primary)]'
                      : 'border-[var(--gd-border)]'
                } ${has_group_selection ? 'bg-[var(--gd-selected)]' : ''} ${
                  original_undersized && !has_group_selection
                    ? 'bg-[color-mix(in_srgb,var(--gd-danger)_10%,transparent)]'
                    : ''
                }`}
              >
                <div
                  className={`flex items-center gap-2 px-4 py-3 hover:bg-[var(--gd-surface-hover)] transition-colors ${
                    has_group_selection
                      ? 'bg-[var(--gd-selected)]'
                      : original_undersized
                        ? 'bg-[color-mix(in_srgb,var(--gd-danger)_10%,transparent)]'
                        : ''
                  }`}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center justify-between gap-4 text-left"
                    onClick={() => toggle_group_expanded(group_item)}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                            group_item.kind === 'same_hash'
                              ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20'
                              : group_item.kind === 'conflict_name'
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                                : 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border border-[var(--gd-primary)]/25'
                          }`}
                        >
                          {group_item.kind === 'same_hash'
                            ? t('duplicatesKindHash')
                            : group_item.kind === 'conflict_name'
                              ? t('duplicatesKindConflict')
                              : t('duplicatesKindExact')}
                        </span>
                        <span
                          className={`truncate text-sm font-medium ${
                            original_undersized
                              ? 'text-[var(--gd-danger)]'
                              : 'text-[var(--gd-text)]'
                          }`}
                          onMouseEnter={(e) => applyConditionalTruncationTitle(e, group_item.originalPath)}
                        >
                          {group_item.originalPath}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-[var(--gd-text-secondary)]">
                        {t('duplicatesGroupMeta', {
                          n: member_count,
                          wasted: format_size(wasted_bytes),
                        })}
                        {original_undersized ? (
                          <>
                            {' · '}
                            <span className="font-medium text-[var(--gd-danger)]">
                              {t('duplicatesOriginalSmaller')}
                            </span>
                          </>
                        ) : null}
                        {has_group_selection ? (
                          <>
                            {' · '}
                            <span className="font-medium text-[var(--gd-primary)]">
                              {t('duplicatesSelectedRatio', {
                                selected: selected_in_group,
                                total: member_count,
                              })}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-xs ${
                        has_group_selection
                          ? 'font-medium text-[var(--gd-primary)]'
                          : original_undersized
                            ? 'font-medium text-[var(--gd-danger)]'
                            : 'text-[var(--gd-text-secondary)]'
                      }`}
                    >
                      {has_group_selection
                        ? `${selected_in_group}/${member_count}`
                        : original_undersized
                          ? t('duplicatesOriginalSmaller')
                          : group_item.mixedContent
                            ? t('duplicatesMixedContent')
                            : t('duplicatesSameContent')}
                    </span>
                  </button>
                  <TooltipButton
                    type="button"
                    className="gd-row-action shrink-0"
                    tooltip={t('duplicatesOpenFolder')}
                    aria-label={t('duplicatesOpenFolder')}
                    onClick={() => openFolderFromGroup(group_item.originalPath, group_item.id)}
                  >
                    <IconFolder className="h-5 w-5" />
                  </TooltipButton>
                </div>

                {is_open ? (
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-b border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] px-4 py-2 text-xs text-[var(--gd-text-secondary)]">
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            className="gd-row-checkbox"
                            checked={all_group_selected}
                            onChange={(event_object) =>
                              set_group_selection(group_item, event_object.target.checked)
                            }
                            disabled={group_busy || group_member_ids.length === 0}
                          />
                          <span>{t('duplicatesSelectAllInGroup')}</span>
                        </label>
                        {group_item.kind === 'same_hash' && (group_item.members?.length || 0) > 1 ? (
                          <div className="flex items-center gap-1 border-l border-[var(--gd-border)] pl-3">
                            <button
                              type="button"
                              className="rounded-md px-2 py-0.5 text-xs font-medium text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] transition-colors"
                              onClick={() => select_keep_oldest_in_group(group_item)}
                              disabled={group_busy}
                            >
                              {t('duplicatesKeepOldest')}
                            </button>
                            <span className="text-[var(--gd-border)]">·</span>
                            <button
                              type="button"
                              className="rounded-md px-2 py-0.5 text-xs font-medium text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] transition-colors"
                              onClick={() => select_keep_newest_in_group(group_item)}
                              disabled={group_busy}
                            >
                              {t('duplicatesKeepNewest')}
                            </button>
                          </div>
                        ) : null}
                      </div>
                      {selected_in_group > 0 ? (
                        <span>{t('duplicatesSelectedInGroup', { n: selected_in_group })}</span>
                      ) : null}
                    </div>
                    <ul className="divide-y divide-[var(--gd-border)]">
                      {(group_item.members || []).map((member_item) => {
                        const trash_message_ids = (group_item.members || [])
                          .map((group_member) => group_member.messageId)
                          .filter((message_id) => message_id !== member_item.messageId);
                        const can_keep = trash_message_ids.length > 0;
                        const member_selected = selected_id_set.has(member_item.messageId);
                        const member_deleting = deleting_id_set.has(member_item.messageId);
                        const is_undersized_original =
                          original_undersized &&
                          (member_item.isOriginal ||
                            (!(group_item.members || []).some((group_member) => group_member.isOriginal) &&
                              member_item.messageId === (group_item.members || [])[0]?.messageId));

                        return (
                          <li
                            key={member_item.messageId}
                            className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--gd-surface-hover)] transition-colors ${
                              is_undersized_original
                                ? 'bg-[color-mix(in_srgb,var(--gd-danger)_12%,transparent)]'
                                : member_selected
                                  ? 'bg-[var(--gd-selected)]'
                                  : ''
                            }`}
                            onClick={() => {
                              if (!group_busy) toggle_member_selected(member_item.messageId);
                            }}
                          >
                            <div className="flex min-w-0 items-start gap-3">
                              <input
                                type="checkbox"
                                className="gd-row-checkbox mt-1"
                                checked={member_selected}
                                onChange={() => toggle_member_selected(member_item.messageId)}
                                onClick={(event_object) => event_object.stopPropagation()}
                                disabled={group_busy}
                                aria-label={t('duplicatesSelectMember')}
                              />
                              <div className="min-w-0">
                                <div
                                  className={`truncate text-sm font-medium ${
                                    is_undersized_original
                                      ? 'text-[var(--gd-danger)]'
                                      : 'text-[var(--gd-text)]'
                                  }`}
                                  onMouseEnter={(e) =>
                                    applyConditionalTruncationTitle(
                                      e,
                                      member_item.path?.split('/').pop() || member_item.path,
                                    )
                                  }
                                >
                                  {member_item.path?.split('/').pop() || member_item.path}
                                </div>
                                <div
                                  className={`mt-1 text-xs ${
                                    is_undersized_original
                                      ? 'text-[var(--gd-danger)]'
                                      : 'text-[var(--gd-text-secondary)]'
                                  }`}
                                >
                                  <div
                                    className="truncate"
                                    onMouseEnter={(e) => applyConditionalTruncationTitle(e, member_item.path)}
                                  >
                                    {member_item.path}
                                  </div>
                                  <div className="mt-0.5">
                                    {format_size(member_item.size)} · {short_sha(member_item.sha256)}
                                    {member_item.isOriginal ? ` · ${t('duplicatesBadgeOriginal')}` : ''}
                                    {member_item.isConflictName
                                      ? ` · ${t('duplicatesBadgeConflict')}`
                                      : ''}
                                    {is_undersized_original
                                      ? ` · ${t('duplicatesOriginalSmaller')}`
                                      : ''}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div
                              className="flex shrink-0 items-center gap-1.5"
                              onClick={(event_object) => event_object.stopPropagation()}
                            >
                              {group_item.kind === 'same_hash' ? (
                                <TooltipButton
                                  type="button"
                                  className="gd-row-action"
                                  tooltip={t('duplicatesOpenFolder')}
                                  aria-label={t('duplicatesOpenFolder')}
                                  onClick={() => openFolderFromGroup(member_item.path, group_item.id)}
                                  disabled={group_busy}
                                >
                                  <IconFolder className="h-4 w-4" />
                                </TooltipButton>
                              ) : null}
                              <TooltipButton
                                type="button"
                                className="gd-row-action"
                                tooltip={t('rename')}
                                aria-label={t('rename')}
                                onClick={() => void run_rename(member_item)}
                                disabled={group_busy}
                              >
                                <IconRename className="h-4 w-4" />
                              </TooltipButton>
                              <TooltipButton
                                type="button"
                                className="gd-row-action text-[var(--gd-danger)]"
                                tooltip={t('duplicatesDeleteForever')}
                                aria-label={t('duplicatesDeleteForever')}
                                onClick={() => void run_delete_forever([member_item.messageId])}
                                disabled={group_busy}
                              >
                                {member_deleting ? (
                                  <span
                                    className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                                    role="status"
                                  />
                                ) : (
                                  <IconDeleteForever className="h-4 w-4" />
                                )}
                              </TooltipButton>
                              {can_keep ? (
                                <button
                                  type="button"
                                  className={getActionButtonClass('soft-primary', 'sm')}
                                  onClick={() =>
                                    void run_keep(
                                      group_item.id,
                                      member_item.messageId,
                                      trash_message_ids,
                                    )
                                  }
                                  disabled={group_busy}
                                >
                                  {t('duplicatesKeep')}
                                </button>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
