/**
 * Resolve the display label for the currently selected Telegram target Vault.
 *
 * @param {string | number | null | undefined} syncTargetChatId
 * @param {Array<{ chatId?: string | number, isPersonal?: boolean, label?: string }>} syncTargets
 * @param {string} personalLabel
 * @returns {string}
 */
export function resolveGDriveTargetLabel(syncTargetChatId, syncTargets, personalLabel) {
  const idStr = syncTargetChatId == null ? '' : String(syncTargetChatId).trim();
  if (!idStr) return personalLabel;
  const list = Array.isArray(syncTargets) ? syncTargets : [];
  const match = list.find((t) => String(t?.chatId ?? '').trim() === idStr);
  if (!match) return idStr;
  if (match.isPersonal) return personalLabel;
  return match.label || String(match.chatId);
}

/**
 * Determine the single primary header action mode so at most one solid Tier-1
 * CTA is rendered on screen at any time.
 *
 * @param {{ isScanning?: boolean, isSyncing?: boolean, isPaused?: boolean, queueLength?: number }} state
 * @returns {'stop-scan' | 'resume' | 'pause' | 'start-sync' | 'scan'}
 */
export function resolveGDriveHeaderMode({ isScanning, isSyncing, isPaused, queueLength = 0 }) {
  if (isScanning) return 'stop-scan';
  if (isPaused) return 'resume';
  if (isSyncing) return 'pause';
  if (queueLength > 0) return 'start-sync';
  return 'scan';
}

/**
 * Map legacy 5-tab identifiers into the Option A Workspace + Activity Drawer model.
 *
 * @param {string} tab
 * @returns {{ workspaceTab: 'cache' | 'activity', activitySubTab: 'queue' | 'errors' | 'history' | null, openSettings?: boolean }}
 */
export function mapTabToWorkspace(tab) {
  if (tab === 'queue' || tab === 'errors' || tab === 'history') {
    return { workspaceTab: 'activity', activitySubTab: tab };
  }
  if (tab === 'settings') {
    return { workspaceTab: 'cache', activitySubTab: null, openSettings: true };
  }
  return { workspaceTab: 'cache', activitySubTab: null };
}

/**
 * Return container classes for GDriveLiveActivityStrip depending on whether it
 * is rendered inline in the top DriveTopBar or as a standalone strip below.
 *
 * @param {boolean} inlineHeader
 * @returns {string}
 */
export function getGDriveActivityStripContainerClass(inlineHeader) {
  if (inlineHeader) {
    return 'px-3 py-1 rounded-full border border-[var(--gd-border)] bg-[var(--gd-surface-container)] text-xs flex items-center gap-2.5 min-w-0 max-w-full';
  }
  return 'shrink-0 px-4 py-2 border-b border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-xs flex flex-wrap items-center justify-between gap-3';
}

/**
 * Safely resolve the DOM slot element used to portal the GDrive status pill
 * into the top DriveTopBar.
 *
 * @param {Document | null | undefined} doc
 * @param {string} [slotId]
 * @returns {HTMLElement | null}
 */
export function resolveGDriveHeaderSlot(doc, slotId = 'tv-gdrive-header-slot') {
  if (!doc || typeof doc.getElementById !== 'function' || !slotId) return null;
  return doc.getElementById(slotId) || null;
}

/**
 * Resolve the currently connected DOM header slot element, automatically
 * rebinding when a cached node becomes detached (e.g. after tab switches).
 *
 * @param {HTMLElement | null | undefined} currentEl
 * @param {Document | null | undefined} doc
 * @param {string} [slotId]
 * @returns {HTMLElement | null}
 */
export function resolveLiveGDriveHeaderSlot(currentEl, doc, slotId = 'tv-gdrive-header-slot') {
  const live = resolveGDriveHeaderSlot(doc, slotId);
  if (!live || live.isConnected === false) return null;
  if (currentEl && currentEl === live && currentEl.isConnected !== false) {
    return currentEl;
  }
  return live;
}

/**
 * Return a normalized progress percentage (0-100) for the active Google Drive scan phase.
 *
 * @param {string | null | undefined} phase
 * @param {{ checked?: number, total?: number }} [info]
 * @returns {number}
 */
export function getScanPhaseProgress(phase, info) {
  const fraction = info?.total > 0 ? Math.min(1, (info.checked || 0) / info.total) : 0;
  if (phase === 'finalizing') return 99;
  if (phase === 'comparing') return 93;
  if (phase === 'vault-index') return 91 + 2 * fraction;
  if (phase === 'applying' || phase === 'stopping') return 89 + 2 * fraction;
  if (phase === 'reconciling') return 85 + 4 * fraction;
  if (phase === 'saving') return 83;
  if (phase === 'materializing') return 80;
  if (phase === 'fetching') return 55;
  return 30;
}

export function getDriveChangeWait(info, now) {
  const seconds = Math.max(0, Math.floor((now - info.startedAt) / 1000));
  return { seconds, slow: seconds >= 10, remaining: Math.max(0, info.total - info.checked) };
}

/**
 * Filter live-scanned Google Drive items by type ('all' | 'files' | 'folders')
 * and case-insensitive trimmed substring match on item name.
 *
 * @param {Array<{ name?: string, isFolder?: boolean }>} items
 * @param {{ query?: string, typeFilter?: 'all' | 'files' | 'folders' }} [options]
 * @returns {Array<{ name?: string, isFolder?: boolean }>}
 */
export function filterLiveScanItems(items, { query = '', typeFilter = 'all' } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const q = String(query || '').trim().toLowerCase();

  return list.filter((item) => {
    if (typeFilter === 'files' && item?.isFolder) return false;
    if (typeFilter === 'folders' && !item?.isFolder) return false;
    if (q && !String(item?.name || '').toLowerCase().includes(q)) return false;
    return true;
  });
}

// The feed contains a rolling sample, not the full Drive inventory.
export function getLiveScanPage(items, { query, typeFilter, page = 1 } = {}) {
  const matches = filterLiveScanItems(items, { query, typeFilter });
  const pageSize = 20;
  const totalPages = Math.max(1, Math.ceil(matches.length / pageSize));
  const current = Math.max(1, Math.min(page, totalPages));
  const offset = (current - 1) * pageSize;
  const rows = matches.slice(offset, offset + pageSize);
  return {
    rows, page: current, totalPages, count: matches.length,
    start: rows.length ? offset + 1 : 0,
    end: offset + rows.length,
  };
}

/**
 * Decide how `handleScanNow` should react to the optional pre-scan Unicode
 * path-repair check (`window.televault.gdrive.repairPaths()`).
 *
 * @param {{ skipped?: boolean, busy?: boolean, reason?: string, count?: number } | null | undefined} plan
 * @returns {{ action: 'proceed' | 'prompt' } | { action: 'abort', toastKey: string }}
 */
export function resolvePreScanRepairAction(plan) {
  if (!plan || plan.skipped || (!plan.busy && !plan.count)) {
    return { action: 'proceed' };
  }
  if (plan.busy) {
    return {
      action: 'abort',
      toastKey: plan.reason === 'repairing' ? 'gdriveRepairBusy' : 'gdriveScanDisabledSyncing',
    };
  }
  return { action: 'prompt' };
}

/**
 * Determine whether the sync destination vault dropdown should be shown and
 * which shared vault options are selectable.
 *
 * @param {string | number | null | undefined} syncTargetChatId
 * @param {Array<{ chatId?: string | number, isPersonal?: boolean, label?: string, canWrite?: boolean }>} syncTargets
 * @returns {{ showSelector: boolean, selectableSharedTargets: Array<object>, selectedTargetId: string }}
 */
export function resolveGDriveSyncTargetSelector(syncTargetChatId, syncTargets) {
  const selectedTargetId = syncTargetChatId == null ? '' : String(syncTargetChatId).trim();
  const list = Array.isArray(syncTargets) ? syncTargets : [];
  const selectableSharedTargets = list.filter((target) => {
    if (!target || target.isPersonal) return false;
    const idStr = String(target.chatId ?? '').trim();
    if (selectedTargetId && idStr === selectedTargetId) return true;
    return target.canWrite !== false;
  });
  return {
    showSelector: selectableSharedTargets.length > 0 || selectedTargetId.length > 0,
    selectableSharedTargets,
    selectedTargetId,
  };
}

/**
 * Return other accessible (personal or writable shared) sync targets that
 * already have a connected Google Drive session and can be reused on the
 * disconnected auth screen without repeating OAuth.
 *
 * @param {string | number | null | undefined} syncTargetChatId
 * @param {Array<{ chatId?: string | number, isPersonal?: boolean, label?: string, canWrite?: boolean, gdriveConnected?: boolean, gdriveEmail?: string }>} syncTargets
 * @param {string} personalLabel
 * @returns {Array<{ sourceChatId: string, label: string, email: string, isPersonal: boolean }>}
 */
export function resolveReusableGDriveSessions(syncTargetChatId, syncTargets, personalLabel) {
  const currentId = syncTargetChatId == null ? '' : String(syncTargetChatId).trim();
  const list = Array.isArray(syncTargets) ? syncTargets : [];
  const sessions = [];
  for (const target of list) {
    if (!target || !target.gdriveConnected) continue;
    if (!target.isPersonal && target.canWrite === false) continue;
    const sourceChatId = target.isPersonal ? '' : String(target.chatId ?? '').trim();
    if (sourceChatId === currentId) continue;
    if (target.isPersonal && target.personalChatId != null && String(target.personalChatId).trim() === currentId) {
      continue;
    }
    sessions.push({
      sourceChatId,
      label: target.isPersonal ? personalLabel : (target.label || sourceChatId),
      email: String(target.gdriveEmail || '').trim(),
      isPersonal: Boolean(target.isPersonal),
    });
  }
  return sessions;
}

/**
 * Format a sync destination vault dropdown option label, appending read-only
 * state when applicable without redundant email suffixes.
 *
 * @param {{ chatId?: string | number, isPersonal?: boolean, label?: string, canWrite?: boolean }} target
 * @param {{ personalLabel: string, readOnlyLabel: string }} labels
 * @returns {string}
 */
export function formatGDriveTargetOptionLabel(target, { personalLabel, readOnlyLabel }) {
  const baseLabel = target?.isPersonal
    ? personalLabel
    : (target?.label || String(target?.chatId ?? ''));
  if (!target?.isPersonal && target?.canWrite === false) {
    return `${baseLabel} (${readOnlyLabel})`;
  }
  return baseLabel;
}

/**
 * Compute sync progress percentage without falsely rounding up to 100% while
 * files are still pending, active, or less than totalCount.
 *
 * @param {{ syncedCount?: number, totalCount?: number, pendingCount?: number, activeCount?: number }} [counts]
 * @returns {number} Integer in [0, 100]
 */
export function computeSyncProgressPercent({
  syncedCount = 0,
  totalCount = 0,
  pendingCount = 0,
  activeCount = 0,
} = {}) {
  const synced = Math.max(0, Number(syncedCount) || 0);
  const total = Math.max(0, Number(totalCount) || 0);
  const pending = Math.max(0, Number(pendingCount) || 0);
  const active = Math.max(0, Number(activeCount) || 0);

  if (total <= 0) return 0;

  const hasRemaining = pending > 0 || active > 0 || synced < total;
  if (!hasRemaining) return 100;

  return Math.max(0, Math.min(99, Math.floor((synced / total) * 100)));
}
