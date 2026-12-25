/**
 * Load Google Drive initial status immediately so the UI does not block on slow
 * background sync-target discovery (which may wait on TDLib or network calls).
 */
export async function loadInitialGDriveState({
  getStatus,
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
    const gdStatus = await getStatus?.();
    if (gdStatus) onStatus?.(gdStatus);
  } catch (err) {
    onError?.(err);
  } finally {
    onDone?.();
  }
}
