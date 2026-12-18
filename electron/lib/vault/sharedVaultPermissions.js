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
    return status.rights?.can_post_messages !== false;
  }
  return false;
}

module.exports = { isWritableSupergroupStatus };
