export const SETTINGS_TAB_IDS = ['appearance', 'storage', 'backup', 'account'];

/**
 * Normalize a settings tab identifier to a valid tab id.
 *
 * @param {string | null | undefined} tab
 * @returns {'appearance' | 'storage' | 'backup' | 'account'}
 */
export function normalizeSettingsTab(tab) {
  return SETTINGS_TAB_IDS.includes(tab) ? tab : 'appearance';
}
