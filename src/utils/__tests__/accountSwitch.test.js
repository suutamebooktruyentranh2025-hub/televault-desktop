import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { shouldConfirmAccountSwitch } from '../accountSwitch.js';

describe('shouldConfirmAccountSwitch', () => {
  it('returns false when target is missing or matches active account', () => {
    assert.equal(shouldConfirmAccountSwitch('acc-1', 'acc-1'), false);
    assert.equal(shouldConfirmAccountSwitch(123, '123'), false);
    assert.equal(shouldConfirmAccountSwitch('acc-1', ''), false);
    assert.equal(shouldConfirmAccountSwitch('acc-1', null), false);
    assert.equal(shouldConfirmAccountSwitch('acc-1', undefined), false);
  });

  it('returns true when switching to a different account', () => {
    assert.equal(shouldConfirmAccountSwitch('acc-1', 'acc-2'), true);
    assert.equal(shouldConfirmAccountSwitch(null, 'acc-2'), true);
  });
});
