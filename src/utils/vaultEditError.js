const errorLabels = new Map([
  ['move_source_missing', 'moveSourceMissing'],
  ['into_descendant', 'moveIntoDescendantError'],
  ['move_telegram_message_missing', 'moveTelegramMessageMissing'],
  ['move_telegram_not_editable', 'moveTelegramNotEditable'],
  ['move_telegram_edit_unavailable', 'moveTelegramEditUnavailable'],
  ['rename_source_changed', 'gdriveRepairStale'],
  ['rename_source_missing', 'renameSourceMissing'],
  ['rename_target_exists', 'renameTargetExists'],
  ['rename_invalid_name', 'renameInvalidName'],
]);

export function formatVaultEditError(t, error) {
  const reason = error?.message || error;
  const key = errorLabels.get(reason);
  return key ? t(key) : String(reason || t('errorGeneric'));
}
