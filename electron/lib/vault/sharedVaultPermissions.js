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

function isCreatorSupergroupStatus(status) {
  if (!status || typeof status !== 'object') return false;
  return status._ === 'chatMemberStatusCreator';
}

const TRANSIENT_ERROR_PATTERNS = [
  'timeout',
  'timed out',
  'network',
  'econn',
  'etimedout',
  'enotfound',
  'flood',
  'too many requests',
];

const PERMANENT_INACCESSIBLE_PATTERNS = [
  'chat not found',
  'chat_id_invalid',
  'channel_invalid',
  'channel_private',
  'channel_accessible',
  'user_not_participant',
  'peer_id_invalid',
  'supergroup_id_invalid',
  'not found',
  'forbidden',
  'kicked',
  'banned',
  'have no access',
];

function isPermanentChatInaccessibleError(err) {
  if (!err) return false;
  const code = Number(err?.code);
  const msg = String(err?.message || err || '').toLowerCase();
  if (code === 429 || (code >= 500 && code < 600)) return false;
  if (TRANSIENT_ERROR_PATTERNS.some((pattern) => msg.includes(pattern))) return false;
  if (code === 400 || code === 403 || code === 404) return true;
  return PERMANENT_INACCESSIBLE_PATTERNS.some((pattern) => msg.includes(pattern));
}

module.exports = {
  isWritableSupergroupStatus,
  isRemovedSupergroupStatus,
  isCreatorSupergroupStatus,
  isPermanentChatInaccessibleError,
};
