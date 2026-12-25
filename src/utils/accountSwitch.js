/**
 * Determine whether switching from `activeAccountId` to `targetAccountId`
 * should prompt the user for confirmation.
 *
 * @param {string | number | null | undefined} activeAccountId
 * @param {string | number | null | undefined} targetAccountId
 * @returns {boolean}
 */
export function shouldConfirmAccountSwitch(activeAccountId, targetAccountId) {
  if (targetAccountId == null || targetAccountId === '') return false;
  return String(activeAccountId ?? '') !== String(targetAccountId);
}
