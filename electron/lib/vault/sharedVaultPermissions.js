/**
 * Determine whether a TDLib supergroup member status grants write/post access
 * to a Shared Vault channel.
 *
 * @param {{ _?: string, rights?: { can_post_messages?: boolean } } | null | undefined} status
 * @returns {boolean}
 */
function isWritableSupergroupStatus(status) {
  if (!status || typeof status !== 'object') return false;
  if (status._ === 'chatMemberStatusCreator') return true;
  if (status._ === 'chatMemberStatusAdministrator') {
    return status.rights?.can_post_messages === true;
  }
  return false;
}

function isRemovedSupergroupStatus(status) {
  if (!status || typeof status !== 'object') return false;
  return status._ === 'chatMemberStatusLeft' || status._ === 'chatMemberStatusBanned';
}

module.exports = { isWritableSupergroupStatus, isRemovedSupergroupStatus };
