import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_MAX_CONCURRENT,
  HARD_MAX_CONCURRENT,
  buildConcurrentTransferOptions,
} from '../transferConcurrency.js';

test('buildConcurrentTransferOptions keeps base max of 5 when enabled bots <= 5', () => {
  const zeroBots = buildConcurrentTransferOptions({ enabledBotCount: 0, currentValue: 2 });
  assert.equal(zeroBots.dynamicMax, BASE_MAX_CONCURRENT);
  assert.equal(zeroBots.maxOption, 5);
  assert.deepEqual(
    zeroBots.options.map((o) => o.value),
    ['1', '2', '3', '4', '5'],
  );

  const threeBots = buildConcurrentTransferOptions({ enabledBotCount: 3, currentValue: 2 });
  assert.equal(threeBots.dynamicMax, 5);
  assert.equal(threeBots.maxOption, 5);
});

test('buildConcurrentTransferOptions scales up to enabled bot count and clamps to hard max', () => {
  const eightBots = buildConcurrentTransferOptions({ enabledBotCount: 8, currentValue: 2 });
  assert.equal(eightBots.dynamicMax, 8);
  assert.equal(eightBots.maxOption, 8);
  assert.equal(eightBots.options.length, 8);
  assert.equal(eightBots.options[7].value, '8');

  const manyBots = buildConcurrentTransferOptions({ enabledBotCount: 25, currentValue: 2 });
  assert.equal(manyBots.dynamicMax, HARD_MAX_CONCURRENT);
  assert.equal(manyBots.maxOption, HARD_MAX_CONCURRENT);
  assert.equal(manyBots.options.length, HARD_MAX_CONCURRENT);
});

test('buildConcurrentTransferOptions preserves currentValue as selectable when bot count drops', () => {
  const res = buildConcurrentTransferOptions({ enabledBotCount: 2, currentValue: 8 });
  assert.equal(res.dynamicMax, 5);
  assert.equal(res.maxOption, 8);
  assert.equal(res.options.length, 8);
  assert.equal(res.options[7].value, '8');
});
