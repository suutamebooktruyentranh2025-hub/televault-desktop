import test from 'node:test';
import assert from 'node:assert/strict';
import { getMenuPosition } from '../menuPosition.js';

const viewport = { width: 900, height: 600 };
const menu = { width: 256, height: 210 };
const anchor = { left: 735, right: 789, top: 16, bottom: 52 };

test('Left-aligned menu stays inside the right edge', () => {
  const pos = getMenuPosition({ viewport, menu, anchor });
  assert.equal(pos.left, 636);
  assert.equal(pos.top, 58);
});

test('right alignment and top preference flip near the upper left corner', () => {
  const pos = getMenuPosition({ viewport, menu, anchor: { ...anchor, right: 50, left: 6 }, align: 'right', placement: 'top' });
  assert.equal(pos.left, 8);
  assert.equal(pos.top, 58);
});

test('opens above a low trigger and scrolls on the larger side when short', () => {
  const low = { ...anchor, top: 530, bottom: 566 };
  assert.equal(getMenuPosition({ viewport, menu, anchor: low }).top, 314);
  const pos = getMenuPosition({ viewport, menu: { ...menu, height: 700 }, anchor: low });
  assert.equal(pos.top, 8);
  assert.equal(pos.maxHeight, 516);
});

test('point menu uses measured width and clamps oversized content', () => {
  const pos = getMenuPosition({ viewport, menu: { width: 335, height: 800 }, x: 899, y: 590 });
  assert.deepEqual(pos, { left: 557, top: 8, maxHeight: 584 });
});

test('Trash view aligns to the right edge of the trigger', () => {
  const pos = getMenuPosition({ viewport, menu, anchor, align: 'right' });
  assert.equal(pos.left + menu.width, anchor.right);
  assert.equal(pos.top, anchor.bottom + 6);
});

test('deep breadcrumb menu leaves the ellipsis visible after a resize', () => {
  const button = { left: 38, right: 58, top: 305, bottom: 325 };
  const pos = getMenuPosition({
    viewport: { width: 480, height: 330 },
    menu: { width: 220, height: 980 },
    anchor: button,
    gap: 4,
  });
  assert.equal(pos.left, button.left);
  assert.equal(pos.top + pos.maxHeight, button.top - 4);
});
