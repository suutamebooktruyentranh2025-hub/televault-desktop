const NO_RIGHTS_PATTERNS = [
  'not enough rights',
  'have enough rights',
  'chat_write_forbidden',
  'cannot access this channel',
  'need administrator rights',
  'channel_private',
  'user_not_participant',
  'bot was kicked',
  'forbidden',
];

const FLOOD_WAIT_RE = /flood_wait_(\d+)/i;
const RETRY_AFTER_RE = /retry after (\d+)/i;

/**
 * Translate a raw Telegram/TDLib bot worker error into a clear, actionable
 * message using the provided i18n translator function `t`.
 *
 * @param {string | null | undefined} rawError
 * @param {(key: string, params?: Record<string, unknown>) => string} t
 * @returns {string | null}
 */
export function formatBotLastError(rawError, t) {
  const trimmed = String(rawError ?? '').trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();

  if (NO_RIGHTS_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return t('uploadBoostBotErrNoRights');
  }

  const floodMatch = trimmed.match(FLOOD_WAIT_RE) || trimmed.match(RETRY_AFTER_RE);
  if (floodMatch) {
    return t('uploadBoostBotErrFloodWait', { sec: Number(floodMatch[1]) });
  }

  if (
    lower.includes('unauthorized')
    || (lower.includes('invalid') && lower.includes('token'))
    || lower.includes('authentication')
    || lower.includes('bot token')
    || lower.includes('access_token')
  ) {
    return t('uploadBoostBotErrAuth');
  }

  return trimmed;
}
