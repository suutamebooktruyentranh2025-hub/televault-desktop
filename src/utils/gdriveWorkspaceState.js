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
