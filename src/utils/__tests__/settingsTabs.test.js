import test from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_TAB_IDS, normalizeSettingsTab } from '../settingsTabs.js';

test('SETTINGS_TAB_IDS exposes the 4 unified settings tabs in order', () => {
  assert.deepEqual(SETTINGS_TAB_IDS, ['appearance', 'storage', 'backup', 'account']);
});

test('normalizeSettingsTab keeps valid tab ids and defaults invalid values to appearance', () => {
  for (const id of SETTINGS_TAB_IDS) {
    assert.equal(normalizeSettingsTab(id), id);
  }
  assert.equal(normalizeSettingsTab('unknown'), 'appearance');
  assert.equal(normalizeSettingsTab(null), 'appearance');
  assert.equal(normalizeSettingsTab(''), 'appearance');
});
