import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCoverFormatsBadge,
  isPreviewableImageName,
  buildCoverCacheKey,
  resolveInitialCoverUrl,
  createCoverUrlLru,
  shouldFallbackToCoverIpcOnError,
} from '../coverUrl.js';

describe('coverUrl utilities', () => {
  it('formats volume format badge text matching Crawler PC style (CBZ · MOBI)', () => {
    assert.equal(formatCoverFormatsBadge(['cbz', 'mobi']), 'CBZ · MOBI');
    assert.equal(formatCoverFormatsBadge(['cbz', 'mobi', 'pdf', 'zip'], 3), 'CBZ · MOBI · PDF');
    assert.equal(formatCoverFormatsBadge([]), '');
    assert.equal(formatCoverFormatsBadge(null), '');
  });

  it('detects previewable raster image filenames case-insensitively and excludes svg and hidden dot-files', () => {
    assert.equal(isPreviewableImageName('cover.JPG'), true);
    assert.equal(isPreviewableImageName('001.webp'), true);
    assert.equal(isPreviewableImageName('poster.avif'), true);
    assert.equal(isPreviewableImageName('vector.svg'), false);
    assert.equal(isPreviewableImageName('._cover.jpg'), false);
    assert.equal(isPreviewableImageName('.hidden.png'), false);
    assert.equal(isPreviewableImageName('Vol 01.cbz'), false);
  });

  it('isolates cache keys across multiple owned vaults and account-scoped personal fallbacks', () => {
    const ownedA = buildCoverCacheKey({ source: 'vault', chatId: -100111, id: 1048576 });
    const ownedB = buildCoverCacheKey({ source: 'vault', chatId: -100222, id: 1048576 });
    const accA = buildCoverCacheKey({ source: 'vault', chatId: 'personal:acc-1', id: 1048576 });
    const accB = buildCoverCacheKey({ source: 'vault', chatId: 'personal:acc-2', id: 1048576 });
    assert.notEqual(ownedA, ownedB);
    assert.notEqual(accA, accB);
  });

  it('determines when a failed initialLocalPath image should evict cache and fall back to IPC fetch once', () => {
    const lru = createCoverUrlLru(10);
    lru.set('vault:-1001:50', 'tv-local://file?path=%2Fstale%2Fcover.jpg');
    const decision1 = shouldFallbackToCoverIpcOnError({
      cacheKey: 'vault:-1001:50',
      initialUrl: 'tv-local://file?path=%2Fstale%2Fcover.jpg',
      initialFailed: false,
      id: 50,
      cache: lru,
    });
    assert.equal(decision1.shouldFallback, true);
    assert.equal(lru.get('vault:-1001:50'), null);

    // Second failure (after IPC fallback already ran) must NOT loop
    const decision2 = shouldFallbackToCoverIpcOnError({
      cacheKey: 'vault:-1001:50',
      initialUrl: 'tv-local://file?path=%2Fstale%2Fcover.jpg',
      initialFailed: true,
      id: 50,
      cache: lru,
    });
    assert.equal(decision2.shouldFallback, false);
  });

  it('builds collision-free cover cache keys across personal vault, shared vaults, and gdrive', () => {
    assert.equal(
      buildCoverCacheKey({ source: 'vault', chatId: null, id: 105 }),
      'vault:personal:105',
    );
    assert.equal(
      buildCoverCacheKey({ source: 'vault', chatId: 'personal', id: 105 }),
      'vault:personal:105',
    );
    assert.equal(
      buildCoverCacheKey({ source: 'vault', chatId: -100987654, id: 105 }),
      'vault:-100987654:105',
    );
    assert.equal(
      buildCoverCacheKey({ source: 'gdrive', id: '1AbCdEf' }),
      'gdrive:1AbCdEf',
    );
    assert.equal(buildCoverCacheKey({ source: 'vault', id: null }), '');
  });

  it('converts local cover paths to safe tv-local:// URLs (never raw file://)', () => {
    const url = resolveInitialCoverUrl('/Users/admin/Library/Application Support/TeleVault/covers/tg/n100/12.jpg');
    assert.ok(url.startsWith('tv-local://file?path='));
    assert.ok(!url.startsWith('file://'));
    assert.equal(resolveInitialCoverUrl(''), '');
    assert.equal(resolveInitialCoverUrl(null), '');
  });

  it('maintains a bounded LRU cache of resolved cover URLs', () => {
    const lru = createCoverUrlLru(2);
    lru.set('a', 'tv-local://file?path=a');
    lru.set('b', 'tv-local://file?path=b');
    assert.equal(lru.get('a'), 'tv-local://file?path=a'); // refreshes 'a'
    lru.set('c', 'tv-local://file?path=c'); // should evict 'b'
    assert.equal(lru.get('b'), null);
    assert.equal(lru.get('a'), 'tv-local://file?path=a');
    assert.equal(lru.get('c'), 'tv-local://file?path=c');
  });
});

it('isolates renderer cache hits for different revisions of one Drive image', () => {
  const key = revision => buildCoverCacheKey({ source: 'gdrive', id: 'image42', revision });
  assert.notEqual(key('v1'), key('v2'));
});
