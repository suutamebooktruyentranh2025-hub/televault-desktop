import test from 'node:test';
import assert from 'node:assert/strict';
import { toTvLocalUrl } from '../localMediaUrl.js';

test('toTvLocalUrl encodes special characters and Vietnamese Unicode paths', () => {
  const input = '/Users/admin/Library/Application Support/TeleVault/Tiếng Việt #1 ?%.png';
  const url = toTvLocalUrl(input);
  assert.equal(
    url,
    `tv-local://file?path=${encodeURIComponent(input)}`,
  );
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('path'), input);
});

test('toTvLocalUrl preserves Windows backslashes through roundtrip', () => {
  const input = 'C:\\Users\\Admin\\AppData\\Local\\file #1.jpg';
  const url = toTvLocalUrl(input);
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('path'), input);
});

test('toTvLocalUrl returns empty string for nullish or empty input', () => {
  assert.equal(toTvLocalUrl(''), '');
  assert.equal(toTvLocalUrl(null), '');
  assert.equal(toTvLocalUrl(undefined), '');
});
