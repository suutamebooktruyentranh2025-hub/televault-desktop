import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBotLastError } from '../botErrorDisplay.js';

const mockT = (key, params) => {
  if (!params) return `[${key}]`;
  return `[${key}:${JSON.stringify(params)}]`;
};

test('formatBotLastError returns null for empty or whitespace input', () => {
  assert.equal(formatBotLastError(null, mockT), null);
  assert.equal(formatBotLastError(undefined, mockT), null);
  assert.equal(formatBotLastError('', mockT), null);
  assert.equal(formatBotLastError('   ', mockT), null);
});

test('formatBotLastError maps permission and access errors to uploadBoostBotErrNoRights', () => {
  const samples = [
    'Not enough rights to send documents to the chat',
    'CHAT_WRITE_FORBIDDEN',
    'Bot cannot access this channel (add bot as channel Admin)',
    'Have enough rights missing',
    'Need administrator rights in the channel chat',
    'CHANNEL_PRIVATE',
    'USER_NOT_PARTICIPANT',
    'Bot was kicked from the channel chat',
    '403 Forbidden',
  ];
  for (const msg of samples) {
    assert.equal(formatBotLastError(msg, mockT), '[uploadBoostBotErrNoRights]', `failed for: ${msg}`);
  }
});

test('formatBotLastError maps flood wait errors with seconds parameter', () => {
  assert.equal(
    formatBotLastError('FLOOD_WAIT_45', mockT),
    '[uploadBoostBotErrFloodWait:{"sec":45}]',
  );
  assert.equal(
    formatBotLastError('Too Many Requests: retry after 12', mockT),
    '[uploadBoostBotErrFloodWait:{"sec":12}]',
  );
});

test('formatBotLastError maps authentication and token errors to uploadBoostBotErrAuth', () => {
  const samples = [
    'Bot authentication timed out',
    '401 Unauthorized',
    'Invalid Telegram bot token format',
    'Invalid bot token',
    'ACCESS_TOKEN_INVALID',
  ];
  for (const msg of samples) {
    assert.equal(formatBotLastError(msg, mockT), '[uploadBoostBotErrAuth]', `failed for: ${msg}`);
  }
});

test('formatBotLastError falls back to trimmed raw error for unknown errors', () => {
  assert.equal(formatBotLastError('  Something unexpected happened  ', mockT), 'Something unexpected happened');
});
