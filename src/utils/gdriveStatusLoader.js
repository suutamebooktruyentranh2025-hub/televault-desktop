/**
 * Load Google Drive initial status immediately so the UI does not block on slow
 * background sync-target discovery (which may wait on TDLib or network calls).
 */
export async function loadInitialGDriveState({
  getStatus,
  getRevision,
  getSyncTargets,
  onStatus,
  onTargets,
  onDone,
  onError,
}) {
  if (typeof getSyncTargets === 'function') {
    Promise.resolve()
      .then(() => getSyncTargets())
      .then((res) => {
        if (res) onTargets?.(res);
      })
      .catch((err) => {
        onError?.(err);
      });
  }

  try {
    const revision = getRevision?.();
    const gdStatus = await getStatus?.();
    if (gdStatus && revision === getRevision?.()) onStatus?.(gdStatus);
  } catch (err) {
    onError?.(err);
  } finally {
    onDone?.();
  }
}

export async function stopGDriveScan({ stopping, active, abort, setBusy }) {
  if (stopping.current) return false;
  stopping.current = true;
  try {
    const result = await abort();
    if (!result?.ok) throw new Error(result?.error || 'abort_failed');
    return true;
  } finally {
    stopping.current = false;
    active.current = false;
    setBusy(false);
  }
}
