import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTelegramUsername,
  getSidebarAccountSubtitle,
} from '../accountDisplay.js';

describe('formatTelegramUsername', () => {
  it('adds a single leading @ for plain usernames', () => {
    assert.equal(formatTelegramUsername('alice'), '@alice');
  });

  it('does not duplicate leading @ characters', () => {
    assert.equal(formatTelegramUsername('@alice'), '@alice');
    assert.equal(formatTelegramUsername('  @@alice  '), '@alice');
  });

  it('returns empty string for empty, whitespace, null, or undefined inputs', () => {
    assert.equal(formatTelegramUsername(''), '');
    assert.equal(formatTelegramUsername('   '), '');
    assert.equal(formatTelegramUsername('@@'), '');
    assert.equal(formatTelegramUsername(null), '');
    assert.equal(formatTelegramUsername(undefined), '');
  });
});

describe('getSidebarAccountSubtitle', () => {
  const t = (key, params = {}) => {
    if (key === 'telegramWaiting') return `Wait ${params.n}`;
    if (key === 'telegramRestricted') return 'Restricted';
    if (key === 'telegramReady') return 'Ready';
    return key;
  };
  const formatWait = (sec, isVi) => `${sec}${isVi ? 'g' : 's'}`;

  it('prioritizes floodWaitSec over username and restrictionReason', () => {
    const result = getSidebarAccountSubtitle({
      account: { username: 'alice', restrictionReason: 'spam' },
      floodWaitSec: 30,
      formatWait,
      t,
      locale: 'en',
    });
    assert.deepEqual(result, {
      text: 'Wait 30s',
      tone: 'warning',
      isUsername: false,
    });
  });

  it('prioritizes restrictionReason over username when not flood-waiting', () => {
    const result = getSidebarAccountSubtitle({
      account: { username: 'alice', restrictionReason: 'spam' },
      floodWaitSec: 0,
      formatWait,
      t,
      locale: 'vi',
    });
    assert.deepEqual(result, {
      text: 'Restricted',
      tone: 'danger',
      isUsername: false,
    });
  });

  it('shows formatted @username when account is healthy and has a username', () => {
    const result = getSidebarAccountSubtitle({
      account: { username: 'alice_dev' },
      floodWaitSec: 0,
      formatWait,
      t,
      locale: 'vi',
    });
    assert.deepEqual(result, {
      text: '@alice_dev',
      tone: 'muted',
      isUsername: true,
    });
  });

  it('falls back to telegramReady when account has no username', () => {
    const result = getSidebarAccountSubtitle({
      account: { username: '' },
      floodWaitSec: 0,
      formatWait,
      t,
      locale: 'en',
    });
    assert.deepEqual(result, {
      text: 'Ready',
      tone: 'muted',
      isUsername: false,
    });
  });
});
