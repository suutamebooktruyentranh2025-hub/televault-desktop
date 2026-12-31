// For reads only. A timed-out write may still commit on the remote service.
async function withReadDeadline(read, parent, timeoutMs = 30000) {
  parent?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(parent.reason);
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Verification timed out', 'TimeoutError'));
  }, timeoutMs);
  try {
    const { signal } = controller;
    const stopped = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    return await Promise.race([stopped, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return read(signal);
    })]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

module.exports = { withReadDeadline };
