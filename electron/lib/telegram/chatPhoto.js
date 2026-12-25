const fs = require('fs');

/**
 * Resolve the local filesystem path for a Telegram chat's small profile photo.
 * Downloads it synchronously via TDLib when missing locally. Always returns
 * `null` on missing photo, error, or timeout so callers never fail boot/discovery.
 *
 * @param {import('tdl').Client | null | undefined} client
 * @param {{ photo?: { small?: { id?: number, local?: { is_downloading_completed?: boolean, path?: string } } } } | null | undefined} chat
 * @param {number} [timeoutMs]
 * @returns {Promise<string | null>}
 */
async function resolveChatPhotoPath(client, chat, timeoutMs = 4000) {
  const small = chat?.photo?.small;
  if (!small) return null;

  if (small.local?.is_downloading_completed && small.local?.path && fs.existsSync(small.local.path)) {
    return small.local.path;
  }

  if (small.id == null || typeof client?.invoke !== 'function') {
    return null;
  }

  let timer = null;
  try {
    const downloaded = await Promise.race([
      client.invoke({
        _: 'downloadFile',
        file_id: small.id,
        priority: 16,
        synchronous: true,
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('chat_photo_timeout')), timeoutMs);
      }),
    ]);
    if (downloaded?.local?.is_downloading_completed && downloaded?.local?.path) {
      return downloaded.local.path;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = { resolveChatPhotoPath };
