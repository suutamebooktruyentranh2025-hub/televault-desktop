function normalizeUsername(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^@+/, '').trim();
}

/**
 * Extract the primary Telegram username from a TDLib `user` object (`getMe`).
 * Supports TDLib 1.8+ `usernames` (`active_usernames` / `editable_username`)
 * and falls back to legacy `username`. Returns `''` when none is set so stale
 * cached values get cleared when an account removes its username.
 *
 * @param {object | null | undefined} me
 * @returns {string}
 */
function extractTelegramUsername(me) {
  if (!me || typeof me !== 'object') return '';

  const activeUsernames = me.usernames?.active_usernames;
  if (Array.isArray(activeUsernames)) {
    for (const candidate of activeUsernames) {
      const normalized = normalizeUsername(candidate);
      if (normalized) return normalized;
    }
  }

  const editable = normalizeUsername(me.usernames?.editable_username);
  if (editable) return editable;

  return normalizeUsername(me.username);
}

/**
 * Normalize TDLib `getMe` response into persisted account metadata.
 *
 * @param {object | null | undefined} me
 * @returns {{ name: string, phone: string, username: string, restrictionReason: string | null, isPremium: boolean }}
 */
function extractTelegramAccountInfo(me) {
  const user = me && typeof me === 'object' ? me : {};
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || 'User';
  const rawPhone = typeof user.phone_number === 'string' ? user.phone_number.trim() : '';
  const phone = rawPhone ? (rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`) : '';
  const username = extractTelegramUsername(user);
  const restrictionReason = user.restriction_reason || null;
  const isPremium = Boolean(user.is_premium);

  return { name, phone, username, restrictionReason, isPremium };
}

module.exports = {
  extractTelegramUsername,
  extractTelegramAccountInfo,
};
