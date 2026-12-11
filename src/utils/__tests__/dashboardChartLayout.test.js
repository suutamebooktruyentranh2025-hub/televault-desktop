import test from 'node:test';
import assert from 'node:assert/strict';
import { computeChartLayout } from '../dashboardChartLayout.js';

test('computeChartLayout clamps width and keeps compact fixed height', () => {
  const layout = computeChartLayout({
    points: [
      { date: '2026-12-01', fileCount: 0, bytes: 0 },
      { date: '2026-12-02', fileCount: 10, bytes: 1024 },
    ],
    mode: 'count',
    containerWidth: 960,
    height: 128,
  });

  assert.equal(layout.width, 960);
  assert.equal(layout.height, 128);
  assert.equal(layout.max, 10);
  assert.equal(layout.hasData, true);
  assert.equal(layout.coords.length, 2);
  assert.ok(layout.coords[0].x < layout.coords[1].x);
  assert.ok(layout.coords[0].y > layout.coords[1].y);
  assert.ok(layout.polyline.length > 0);
  assert.ok(layout.areaPolygon.length > 0);

  const narrow = computeChartLayout({
    points: [{ date: '2026-12-01', fileCount: 5, bytes: 500 }],
    mode: 'bytes',
    containerWidth: 120,
  });
  assert.equal(narrow.width, 280);
  assert.equal(narrow.height, 128);
  assert.equal(narrow.max, 500);
});

test('computeChartLayout handles empty and all-zero points safely', () => {
  const empty = computeChartLayout({ points: [], mode: 'count', containerWidth: 640 });
  assert.equal(empty.hasData, false);
  assert.equal(empty.coords.length, 0);
  assert.equal(empty.polyline, '');
  assert.equal(empty.areaPolygon, '');

  const zeros = computeChartLayout({
    points: [
      { date: '2026-12-01', fileCount: 0, bytes: 0 },
      { date: '2026-12-02', fileCount: 0, bytes: 0 },
    ],
    mode: 'count',
    containerWidth: 640,
  });
  assert.equal(zeros.hasData, false);
  assert.equal(zeros.max, 1);
  assert.ok(zeros.coords.every((c) => Number.isFinite(c.x) && Number.isFinite(c.y)));
});
