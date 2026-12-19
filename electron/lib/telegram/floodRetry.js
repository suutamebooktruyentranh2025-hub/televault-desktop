/**
 * TDLib flood-wait (429) handling — wait the requested seconds then retry.
 */

/**
 * @param {unknown} error
 * @returns {number | null} seconds to wait, or null if not a flood error
 */
function parseFloodWaitSeconds(error) {
  const msg = String(error?.message || error || '');
  if (Number(error?.code) !== 429 && !/too many requests|FLOOD_(?:PREMIUM_)?WAIT/i.test(msg)) return null;
  const match = msg.match(/(?:retry after|FLOOD_(?:PREMIUM_)?WAIT)[_\s:-]*(\d+)/i);
  const waits = [error?.retry_after, error?.parameters?.retry_after, error?.waitSec, match?.[1]]
    .map(Number).filter(n => Number.isFinite(n) && n > 0);
  return waits.length ? Math.ceil(Math.max(...waits)) : 30;
}

class FloodWaitError extends Error {
  /**
   * @param {number} waitSec
   * @param {unknown} [cause]
   */
  constructor(waitSec, cause) {
    super(`FLOOD_WAIT_${waitSec}`);
    this.name = 'FloodWaitError';
    this.waitSec = waitSec;
    this.code = 429;
    this.cause = cause;
  }
}

/**
 * @param {(request: object) => Promise<unknown>} invokeFn
 * @param {object} request
 * @param {{
 *   uploadGate?: import('./uploadGate').UploadGate,
 *   maxRetries?: number,
 *   maxWaitSec?: number,
 *   sleep?: (ms: number) => Promise<void>,
 *   onWait?: (info: { waitSec: number, attempt: number, error: unknown }) => void,
 *   onResume?: () => void,
 * }} [opts]
 */
async function invokeWithFloodRetry(invokeFn, request, opts = {}) {
  const maxRetries = opts.maxRetries ?? 8;
  const maxWaitSec = opts.maxWaitSec ?? 60;
  const sleep =
    opts.sleep ||
    ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const onWait = opts.onWait || (() => {});
  const onResume = opts.onResume || (() => {});

  let attempt = 0;
  while (true) {
    try {
      const result = await invokeFn(request);
      if (attempt > 0) onResume();
      return result;
    } catch (e) {
      const waitSec = parseFloodWaitSeconds(e);
      if (waitSec == null) throw e;
      opts.uploadGate?.defer(waitSec);
      if (attempt >= maxRetries) throw e;
      attempt += 1;
      onWait({ waitSec, attempt, error: e });
      if (waitSec > maxWaitSec) {
        throw new FloodWaitError(waitSec, e);
      }
      await sleep(waitSec * 1000);
    }
  }
}

/**
 * Patch client.invoke to auto-retry on TDLib flood wait.
 * @param {{ invoke: (request: object) => Promise<unknown> }} client
 * @param {{
 *   uploadGate?: import('./uploadGate').UploadGate,
 *   maxRetries?: number,
 *   maxWaitSec?: number,
 *   sleep?: (ms: number) => Promise<void>,
 *   onWait?: (info: { waitSec: number, attempt: number, error: unknown }) => void,
 *   onResume?: () => void,
 * }} [opts]
 */
function wrapClientWithFloodRetry(client, opts = {}) {
  const rawInvoke = client.invoke.bind(client);
  client.invoke = async (request, signal) => {
    if (opts.uploadGate && request._ === 'sendMessage' &&
        request.input_message_content?._ === 'inputMessageDocument') {
      await opts.uploadGate.wait(signal, true);
      // TransferQueue owns retries for documents, including asynchronous failures.
      return invokeWithFloodRetry(rawInvoke, request, { ...opts, maxRetries: 0 });
    }
    return invokeWithFloodRetry(rawInvoke, request, opts);
  };
  return client;
}

module.exports = {
  FloodWaitError,
  parseFloodWaitSeconds,
  invokeWithFloodRetry,
  wrapClientWithFloodRetry,
};
