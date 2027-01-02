import { useCallback, useEffect, useRef, useState } from 'react';
import { acceptSnapshot } from './model.js';

/**
 * Subscribes to YouTube IPC snapshot updates BEFORE fetching the initial snapshot,
 * rejects stale revisions / old sessions, and resets cleanly when the active account changes.
 */
export function useYoutube({ activeAccountId } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const sessionIdRef = useRef(null);

  useEffect(() => {
    let alive = true;
    setSnapshot(null);
    setError(null);
    setLoading(true);
    sessionIdRef.current = null;

    const api = window.televault?.youtube;
    if (!api) {
      setLoading(false);
      return undefined;
    }

    // Subscribe BEFORE fetching initial snapshot so no intermediate revision is missed.
    const unsubscribe = api.onChanged?.((next) => {
      if (!alive || !next) return;
      if (!sessionIdRef.current) {
        sessionIdRef.current = next.sessionId;
      }
      setSnapshot((curr) => {
        if (!curr) {
          sessionIdRef.current = next.sessionId;
          return next;
        }
        return acceptSnapshot(curr, next);
      });
    });

    Promise.resolve(api.getSnapshot?.())
      .then((initial) => {
        if (!alive) return;
        if (initial) {
          sessionIdRef.current = initial.sessionId;
          setSnapshot((curr) => {
            if (!curr || curr.sessionId !== initial.sessionId) return initial;
            return acceptSnapshot(curr, initial);
          });
        }
      })
      .catch((err) => {
        if (!alive) return;
        setError(err?.code || 'LOAD_FAILED');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [activeAccountId]);

  const send = useCallback(async (command) => {
    const api = window.televault?.youtube;
    if (!api?.send) return { ok: false, errorCode: 'NOT_READY' };
    const sid = sessionIdRef.current || snapshot?.sessionId;
    if (!sid) return { ok: false, errorCode: 'NOT_READY' };
    const res = await api.send({ ...command, sessionId: sid });
    if (res && !res.ok && res.errorCode) {
      setError(res.errorCode);
    } else if (res?.ok) {
      setError(null);
    }
    return res;
  }, [snapshot?.sessionId]);

  return { snapshot, send, error, loading, clearError: () => setError(null) };
}
