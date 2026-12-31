import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseChangelogEntry,
  parseInlineBoldSegments,
  filterChangelogItems,
  computeChangelogCounts,
} from '../updateChangelog.js';

test('parseChangelogEntry extracts leading **Title.** and body cleanly', () => {
  const entry = parseChangelogEntry({
    type: 'new',
    text: '**Phiên bản cũ.** Khi đồng bộ thay thế tệp, TeleVault giữ lại bản trước.',
  });

  assert.equal(entry.type, 'new');
  assert.equal(entry.title, 'Phiên bản cũ');
  assert.equal(entry.body, 'Khi đồng bộ thay thế tệp, TeleVault giữ lại bản trước.');
});

test('parseChangelogEntry extracts leading **Title:** and handles plain text without title', () => {
  const withColon = parseChangelogEntry({
    type: 'fix',
    text: '**Drive sync:** Fixed nested folder matching.',
  });
  assert.equal(withColon.title, 'Drive sync');
  assert.equal(withColon.body, 'Fixed nested folder matching.');

  const plain = parseChangelogEntry({
    type: 'improve',
    text: 'Hiển thị tiến độ từng bước khi xuất bản sao lưu.',
  });
  assert.equal(plain.title, null);
  assert.equal(plain.body, 'Hiển thị tiến độ từng bước khi xuất bản sao lưu.');
});

test('parseChangelogEntry normalizes unknown or missing types to other', () => {
  const entry = parseChangelogEntry({ text: 'Some note' });
  assert.equal(entry.type, 'other');
  assert.equal(entry.body, 'Some note');
});

test('parseInlineBoldSegments splits inline **bold** text without leaving raw asterisks', () => {
  const segments = parseInlineBoldSegments('Hỗ trợ **lùi và tiến** trên chuột khi **duyệt thư mục**.');
  assert.deepEqual(segments, [
    { text: 'Hỗ trợ ', bold: false },
    { text: 'lùi và tiến', bold: true },
    { text: ' trên chuột khi ', bold: false },
    { text: 'duyệt thư mục', bold: true },
    { text: '.', bold: false },
  ]);
});

test('parseInlineBoldSegments parses inline `code` without leaving raw backticks', () => {
  const segments = parseInlineBoldSegments('Tương thích `TVENC1` và giữ nguyên `.tvenc` khi **Đang khoá**.');
  assert.deepEqual(segments, [
    { text: 'Tương thích ', bold: false },
    { text: 'TVENC1', bold: false, code: true },
    { text: ' và giữ nguyên ', bold: false },
    { text: '.tvenc', bold: false, code: true },
    { text: ' khi ', bold: false },
    { text: 'Đang khoá', bold: true },
    { text: '.', bold: false },
  ]);
});

test('computeChangelogCounts and filterChangelogItems work accurately across categories', () => {
  const items = [
    { type: 'new', text: 'A' },
    { type: 'new', text: 'B' },
    { type: 'improve', text: 'C' },
    { type: 'fix', text: 'D' },
    { type: 'other', text: 'E' },
  ];

  const counts = computeChangelogCounts(items);
  assert.deepEqual(counts, {
    all: 5,
    new: 2,
    improve: 1,
    fix: 1,
    other: 1,
  });

  assert.equal(filterChangelogItems(items, 'all').length, 5);
  assert.equal(filterChangelogItems(items, 'new').length, 2);
  assert.equal(filterChangelogItems(items, 'improve').length, 1);
  assert.equal(filterChangelogItems(items, 'fix').length, 1);
});
