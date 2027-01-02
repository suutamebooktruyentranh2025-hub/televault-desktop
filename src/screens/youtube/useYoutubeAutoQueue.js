import { useCallback, useEffect, useRef } from 'react';
import { extractSourcesFromText, filterNewAutoQueueSources } from './model.js';

const CLIPBOARD_POLL_INTERVAL_MS = 800;

/**
 * Watches the OS clipboard for newly copied YouTube links when `enabled` is true.
 * Seeds `lastSeenRef` on enable so pre-existing clipboard contents are never enqueued.
 * Provides `markClipboardHandled(text)` so manual paste does not double-enqueue.
 */
export function useYoutubeAutoQueue({
  enabled = false,
  activeAccountId = null,
  sessionId = null,
  toolsMissing = false,
  hasWritableVault = true,
  onEnqueueSources,
} = {}) {
  const lastSeenRef = useRef(null);
  const inFlightRef = useRef(new Set());
  const pollingRef = useRef(false);
  const onEnqueueRef = useRef(onEnqueueSources);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    onEnqueueRef.current = onEnqueueSources;
  }, [onEnqueueSources]);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  const markClipboardHandled = useCallback((text) => {
    lastSeenRef.current = String(text ?? '');
  }, []);

  useEffect(() => {
    lastSeenRef.current = null;
    inFlightRef.current = new Set();
    pollingRef.current = false;

    const readClipboard = window.televault?.shell?.readClipboardText;
    if (!enabled || !sessionId || toolsMissing || !hasWritableVault || typeof readClipboard !== 'function') {
      return undefined;
    }

    let alive = true;
    let seeded = false;

    const seedClipboard = async () => {
      try {
        const current = await readClipboard();
        if (!alive) return;
        lastSeenRef.current = String(current ?? '');
      } catch {
        if (!alive) return;
        lastSeenRef.current = '';
      } finally {
        seeded = true;
      }
    };

    const pollOnce = async () => {
      if (!alive || !seeded || pollingRef.current || !enabledRef.current) return;
      pollingRef.current = true;
      try {
        const raw = String((await readClipboard()) ?? '');
        if (!alive || !enabledRef.current) return;
        if (!raw.trim() || raw === lastSeenRef.current) {
          lastSeenRef.current = raw;
          return;
        }
        lastSeenRef.current = raw;

        const { sources } = extractSourcesFromText(raw, { defaultMixedScope: 'playlist' });
        const fresh = filterNewAutoQueueSources(sources, inFlightRef.current);
        if (fresh.length === 0) return;

        const keys = fresh.map((s) => `${s.kind}:${s.id}`);
        for (const k of keys) inFlightRef.current.add(k);
        try {
          await onEnqueueRef.current?.(fresh, { origin: 'clipboard' });
        } finally {
          for (const k of keys) inFlightRef.current.delete(k);
        }
      } catch {
        // Ignore transient clipboard read errors while polling.
      } finally {
        pollingRef.current = false;
      }
    };

    void seedClipboard();
    const timer = setInterval(() => {
      void pollOnce();
    }, CLIPBOARD_POLL_INTERVAL_MS);

    return () => {
      alive = false;
      clearInterval(timer);
      pollingRef.current = false;
    };
  }, [enabled, activeAccountId, sessionId, toolsMissing, hasWritableVault]);

  return { markClipboardHandled };
}
