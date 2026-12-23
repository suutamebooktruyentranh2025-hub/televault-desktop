const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  extractTelegramUsername,
  extractTelegramAccountInfo,
} = require('../telegramUserInfo');

describe('extractTelegramUsername', () => {
  it('prefers TDLib usernames.active_usernames[0] over editable_username and legacy username', () => {
    const me = {
      usernames: {
        active_usernames: ['collectible_name', 'other_name'],
        editable_username: 'editable_name',
      },
      username: 'legacy_name',
    };
    assert.equal(extractTelegramUsername(me), 'collectible_name');
  });

  it('uses active_usernames[0] when editable_username is empty (collectible-only)', () => {
    const me = {
      usernames: {
        active_usernames: ['rare_handle'],
        editable_username: '',
      },
    };
    assert.equal(extractTelegramUsername(me), 'rare_handle');
  });

  it('falls back to editable_username when active_usernames is empty or missing', () => {
    assert.equal(
      extractTelegramUsername({ usernames: { active_usernames: [], editable_username: 'alice_dev' } }),
      'alice_dev',
    );
    assert.equal(
      extractTelegramUsername({ usernames: { editable_username: 'bob_dev' } }),
      'bob_dev',
    );
  });

  it('falls back to legacy me.username when me.usernames is absent', () => {
    assert.equal(extractTelegramUsername({ username: 'legacy_user' }), 'legacy_user');
  });

  it('trims whitespace and strips leading @ characters', () => {
    assert.equal(extractTelegramUsername({ username: '@alice' }), 'alice');
    assert.equal(extractTelegramUsername({ username: '  @@bob  ' }), 'bob');
    assert.equal(
      extractTelegramUsername({ usernames: { active_usernames: ['  @charlie '] } }),
      'charlie',
    );
  });

  it('skips blank entries in active_usernames and falls back cleanly', () => {
    const me = {
      usernames: {
        active_usernames: ['   ', 'valid_handle'],
      },
    };
    assert.equal(extractTelegramUsername(me), 'valid_handle');
  });

  it('returns empty string when me is null, undefined, or has no username', () => {
    assert.equal(extractTelegramUsername(null), '');
    assert.equal(extractTelegramUsername(undefined), '');
    assert.equal(extractTelegramUsername({}), '');
    assert.equal(extractTelegramUsername({ usernames: { active_usernames: [], editable_username: '' } }), '');
  });
});

describe('extractTelegramAccountInfo', () => {
  it('extracts name, phone, username, restrictionReason, and isPremium', () => {
    const info = extractTelegramAccountInfo({
      first_name: 'Nguyen',
      last_name: 'An',
      phone_number: '84901234567',
      usernames: { active_usernames: ['@nguyenan'] },
      restriction_reason: 'spam',
      is_premium: true,
    });
    assert.deepEqual(info, {
      name: 'Nguyen An',
      phone: '+84901234567',
      username: 'nguyenan',
      restrictionReason: 'spam',
      isPremium: true,
    });
  });

  it('does not double-prefix phone numbers that already start with +', () => {
    const info = extractTelegramAccountInfo({
      first_name: 'An',
      phone_number: '+84901234567',
    });
    assert.equal(info.phone, '+84901234567');
  });

  it('defaults name to User, phone/username to empty string, restrictionReason to null, isPremium to false', () => {
    const info = extractTelegramAccountInfo({});
    assert.deepEqual(info, {
      name: 'User',
      phone: '',
      username: '',
      restrictionReason: null,
      isPremium: false,
    });
  });

  it('returns empty username so previously cached username is cleared when removed', () => {
    const info = extractTelegramAccountInfo({
      first_name: 'An',
      phone_number: '84901234567',
      usernames: { active_usernames: [], editable_username: '' },
    });
    assert.equal(info.username, '');
  });
});
