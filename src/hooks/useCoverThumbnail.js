import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildCoverCacheKey,
  resolveInitialCoverUrl,
  sharedCoverUrlCache,
  shouldFallbackToCoverIpcOnError,
} from '../utils/coverUrl.js';

let sharedObserver = null;
const observerListeners = new WeakMap();

function getSharedIntersectionObserver() {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    return null;
  }
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.intersectionRatio > 0) {
            const cb = observerListeners.get(entry.target);
            if (cb) {
              sharedObserver.unobserve(entry.target);
              observerListeners.delete(entry.target);
              cb();
            }
          }
        }
      },
      { rootMargin: '260px 0px' },
    );
  }
  return sharedObserver;
}

function observeOnceVisible(element, onVisible) {
  const obs = getSharedIntersectionObserver();
  if (!obs || !element) {
    onVisible();
    return () => {};
  }
  observerListeners.set(element, onVisible);
  obs.observe(element);
  return () => {
    observerListeners.delete(element);
    obs.unobserve(element);
  };
}

function normalizeIpcChatId(chatId) {
  if (
    chatId == null ||
    chatId === '' ||
    chatId === 'personal' ||
    (typeof chatId === 'string' && chatId.startsWith('personal:'))
  ) {
    return null;
  }
  return chatId;
}

/**
 * Lazily resolves and caches a folder or image cover thumbnail URL (`tv-local://`)
 * when the card enters (or approaches) the viewport.
 *
 * @param {{
 *   source?: 'vault' | 'gdrive',
 *   chatId?: number | string | null,
 *   id?: number | string | null,
 *   revision?: string | null,
 *   initialLocalPath?: string | null,
 *   enabled?: boolean,
 * }} opts
 */
export function useCoverThumbnail({
  source = 'vault',
  chatId = null,
  id = null,
  revision = null,
  initialLocalPath = null,
  enabled = true,
} = {}) {
  const cacheKey = enabled ? buildCoverCacheKey({ source, chatId, id, revision }) : '';
  const initialUrl = enabled ? resolveInitialCoverUrl(initialLocalPath) : '';

  const [coverUrl, setCoverUrl] = useState(() => {
    if (!enabled) return '';
    if (initialUrl) return initialUrl;
    return (cacheKey && sharedCoverUrlCache.get(cacheKey)) || '';
  });
  const [imgError, setImgError] = useState(false);
  const [initialFailed, setInitialFailed] = useState(false);
  const [isVisible, setIsVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const targetRef = useRef(null);

  // Reset state cleanly when target identity or initialLocalPath changes
  useEffect(() => {
    if (!enabled) {
      setCoverUrl('');
      setImgError(false);
      setInitialFailed(false);
      setIsVisible(false);
      setLoading(false);
      return;
    }
    const seeded = initialUrl || (cacheKey && sharedCoverUrlCache.get(cacheKey)) || '';
    if (cacheKey && initialUrl) {
      sharedCoverUrlCache.set(cacheKey, initialUrl);
    }
    setCoverUrl(seeded);
    setImgError(false);
    setInitialFailed(false);
    setIsVisible(false);
    setLoading(false);
  }, [enabled, cacheKey, initialUrl]);

  // Observe viewport visibility whenever we still need an IPC cover fetch
  useEffect(() => {
    if (!enabled || !cacheKey || coverUrl || imgError || id == null || isVisible) {
      return undefined;
    }
    const el = targetRef.current;
    if (!el) {
      setIsVisible(true);
      return undefined;
    }
    return observeOnceVisible(el, () => setIsVisible(true));
  }, [enabled, cacheKey, coverUrl, imgError, id, isVisible]);

  // Fetch cover thumbnail over IPC once visible
  useEffect(() => {
    if (!enabled || !cacheKey || coverUrl || imgError || !isVisible || id == null) {
      return undefined;
    }

    const hit = sharedCoverUrlCache.get(cacheKey);
    if (hit) {
      setCoverUrl(hit);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    const fetchPromise =
      source === 'gdrive'
        ? window.televault?.gdrive?.getCoverThumbnail?.(id, revision)
        : window.televault?.vault?.getCoverThumbnail?.(id, normalizeIpcChatId(chatId));

    if (!fetchPromise || typeof fetchPromise.then !== 'function') {
      setLoading(false);
      return undefined;
    }

    fetchPromise
      .then((res) => {
        if (cancelled) return;
        if (res?.ok && res.path) {
          const resolved = resolveInitialCoverUrl(res.path);
          if (resolved) {
            sharedCoverUrlCache.set(cacheKey, resolved);
            setCoverUrl(resolved);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      setLoading(false);
    };
  }, [enabled, source, chatId, id, revision, cacheKey, coverUrl, imgError, isVisible]);

  const onImgError = useCallback(() => {
    const { shouldFallback } = shouldFallbackToCoverIpcOnError({
      cacheKey,
      initialUrl,
      initialFailed,
      id,
      cache: sharedCoverUrlCache,
    });
    if (shouldFallback) {
      setInitialFailed(true);
      setCoverUrl('');
      return;
    }
    setImgError(true);
  }, [cacheKey, initialUrl, initialFailed, id]);

  return {
    coverUrl: imgError ? '' : coverUrl,
    loading,
    imgError,
    onImgError,
    targetRef,
  };
}
