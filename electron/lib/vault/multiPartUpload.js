const fs = require('fs');
const path = require('path');
const { encodeCaption, encodePartCaption } = require('@televault/core');
const { inputMessageDocument, shouldDisableContentTypeDetection } = require('../telegram/tdApiBuilders');
const { parseFloodWaitSeconds } = require('../telegram/floodRetry');
const { SPLIT_SIZE, planSplits } = require('./splitPlanner');
const { extractPartFile, createPartsTempDir, removeTempDir } = require('./partFiles');
const { capConcurrencyByDiskSpace } = require('../diskSpace');

/** Only parallelize a single large file across multiple bots above 5 GiB. */
const MULTI_BOT_PART_THRESHOLD_BYTES = 5 * 1024 * 1024 * 1024;
const MAX_MULTI_BOT_PART_CONCURRENCY = 4;

function defaultIsBotAccessError(err) {
  if (!err) return false;
  const code = Number(err?.code);
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    code === 403 ||
    msg.includes('chat_write_forbidden') ||
    msg.includes('not enough rights') ||
    msg.includes('have enough rights') ||
    msg.includes('chat not found') ||
    msg.includes('channel_invalid') ||
    msg.includes('forbidden')
  );
}

/**
 * Format active uploader labels for display in transfer/queue rows.
 * @param {Iterable<string>} labels
 * @returns {string | null}
 */
function formatMultiBotUploaderLabel(labels) {
  const unique = [];
  const seen = new Set();
  for (const raw of labels || []) {
    const label = String(raw || '').trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    unique.push(label);
  }
  if (unique.length === 0) return null;
  if (unique.length <= 2) return unique.join(', ');
  return `${unique[0]}, ${unique[1]} +${unique.length - 2}`;
}

/**
 * Two-phase multi-part upload with on-demand part extraction, per-part bot failover,
 * and automatic multi-bot parallel shard uploads for files larger than 5 GiB.
 *
 * @param {{
 *   client: import('tdl').Client,
 *   chatId: number,
 *   channel: any,
 *   db: { upsert: Function },
 *   localPath: string,
 *   destPath: string,
 *   sha256: string,
 *   size: number,
 *   report: (f: number) => void,
 *   signal?: AbortSignal,
 *   task?: { phase: string, metadata: any },
 *   awaitUploadComplete: Function,
 *   editCaption: Function,
 *   tdId: (v: unknown) => number,
 *   onChange: () => void,
 *   enc?: any,
 *   forceDisableContentTypeDetection?: boolean,
 *   botUploadPool?: any,
 *   isBotAccessError?: (err: unknown) => boolean,
 *   getMainAccountLabel?: (() => string | null) | null,
 *   onQueueChange?: (() => void) | null,
 *   splitSize?: number,
 *   multiBotThresholdBytes?: number,
 *   maxPartConcurrency?: number,
 * }} ctx
 */
async function runMultiPartUpload(ctx) {
  const {
    client,
    chatId,
    channel,
    db,
    localPath,
    destPath,
    sha256,
    size,
    report,
    signal,
    task,
    awaitUploadComplete,
    editCaption,
    tdId,
    onChange,
    enc = null,
    forceDisableContentTypeDetection = false,
    botUploadPool = null,
    isBotAccessError = defaultIsBotAccessError,
    getMainAccountLabel = null,
    onQueueChange = null,
    splitSize = SPLIT_SIZE,
    multiBotThresholdBytes = MULTI_BOT_PART_THRESHOLD_BYTES,
    maxPartConcurrency = MAX_MULTI_BOT_PART_CONCURRENCY,
  } = ctx;

  const plans = planSplits(size, splitSize);
  const tmpRoot = createPartsTempDir('upload');
  /** @type {number[]} */
  const uploadedIds = new Array(plans.length).fill(0);
  /** @type {Set<number>} */
  const pendingTempIds = new Set();
  const partProgress = new Float64Array(plans.length);
  const totalBytes = plans.reduce((sum, p) => sum + (Number(p.size) || 0), 0);
  let maxReported = 0;

  /** Track concurrent uploader labels by unique attempt token so workers never clobber each other. */
  const activeUploaders = new Map();
  let attemptSeq = 0;

  const syncTaskUploaderMetadata = () => {
    if (!task) return;
    if (activeUploaders.size === 0) return;
    const entries = Array.from(activeUploaders.values());
    const label = formatMultiBotUploaderLabel(entries.map((e) => e.label));
    const hasBot = entries.some((e) => e.type === 'bot');
    task.metadata = {
      ...(task.metadata || {}),
      uploaderLabel: label,
      uploaderType: hasBot ? 'bot' : 'account',
    };
    onQueueChange?.();
  };

  const registerActiveUploader = (label, type) => {
    const token = ++attemptSeq;
    if (label) {
      activeUploaders.set(token, { label, type });
      syncTaskUploaderMetadata();
    }
    return () => {
      if (activeUploaders.delete(token)) {
        syncTaskUploaderMetadata();
      }
    };
  };

  const reportAggregateProgress = () => {
    let frac = 0;
    if (totalBytes > 0) {
      let weighted = 0;
      for (let i = 0; i < plans.length; i += 1) {
        weighted += partProgress[i] * (Number(plans[i].size) || 0);
      }
      frac = weighted / totalBytes;
    } else if (plans.length > 0) {
      let sum = 0;
      for (let i = 0; i < plans.length; i += 1) sum += partProgress[i];
      frac = sum / plans.length;
    }
    const clamped = Math.max(maxReported, Math.min(0.99, frac));
    maxReported = clamped;
    report(clamped);
  };

  const isAborted = (s) => Boolean(signal?.aborted || s?.aborted);
  const throwIfAborted = (s) => {
    if (isAborted(s)) throw new Error('Người dùng đã hủy quá trình tải lên');
  };

  const disableContentType = forceDisableContentTypeDetection || shouldDisableContentTypeDetection(localPath);

  const sendPartOnClient = async ({ targetClient, partPath, captionText, partIndex, partSignal }) => {
    throwIfAborted(partSignal);
    let tempId = null;
    try {
      const sent = await targetClient.invoke({
        _: 'sendMessage',
        chat_id: chatId,
        input_message_content: inputMessageDocument({
          filePath: partPath,
          captionText,
          disableContentTypeDetection: disableContentType,
        }),
      }, partSignal);
      tempId = tdId(sent.id ?? sent.message?.id);
      if (tempId < 0) throw new Error('sendMessage không trả message id');
      channel.markUploadPending(tempId);
      pendingTempIds.add(tempId);

      const uploadFileId = channel.tdFileIdFromMessage(
        /** @type {Record<string, unknown>} */ (sent.message ?? sent),
      );
      if (uploadFileId != null && uploadFileId > 0) {
        void targetClient.invoke({
          _: 'setFilePriority',
          file_id: uploadFileId,
          priority: 32,
        }).catch(() => {});
      }

      const messageId = await awaitUploadComplete(
        tempId,
        (f) => {
          partProgress[partIndex] = Math.max(0, Math.min(1, Number(f) || 0));
          reportAggregateProgress();
        },
        uploadFileId,
        partSignal,
        targetClient,
      );
      partProgress[partIndex] = 1;
      reportAggregateProgress();
      return { messageId, tempId };
    } catch (err) {
      if (tempId != null) {
        await targetClient.invoke({
          _: 'deleteMessages',
          chat_id: chatId,
          message_ids: [tempId],
          revoke: true,
        }).catch(() => {});
      }
      throw err;
    } finally {
      if (tempId != null) {
        channel.clearUploadPending(tempId);
        pendingTempIds.delete(tempId);
      }
    }
  };

  const uploadSinglePart = async ({ plan, captionText, partSignal }) => {
    const partPath = path.join(tmpRoot, `part-${plan.partIndex}.bin`);
    try {
      throwIfAborted(partSignal);
      await extractPartFile(localPath, plan.offset, plan.size, partPath);
      throwIfAborted(partSignal);

      if (botUploadPool?.isEnabled?.()) {
        const triedBots = new Set();
        const availableCount = Number(botUploadPool.getAvailableBotCount?.(chatId)) || 0;
        const maxBotAttempts = Math.max(5, availableCount + 1);

        for (let attempt = 0; attempt < maxBotAttempts; attempt += 1) {
          throwIfAborted(partSignal);
          const lease = await botUploadPool.acquireBot(chatId, { excludeBotIds: triedBots });
          if (!lease) break;
          triedBots.add(lease.botId);

          const releaseLabel = registerActiveUploader(lease.uploaderLabel || lease.botId, 'bot');
          const startedAt = Date.now();
          try {
            const { messageId } = await sendPartOnClient({
              targetClient: lease.client,
              partPath,
              captionText,
              partIndex: plan.partIndex,
              partSignal,
            });
            const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
            lease.reportSuccess(plan.size, plan.size / elapsedSec);
            return { messageId, usedClient: lease.client };
          } catch (botErr) {
            if (isAborted(partSignal)) throw botErr;
            partProgress[plan.partIndex] = 0;
            const floodSec = parseFloodWaitSeconds(botErr);
            if (floodSec != null) lease.reportFlood(floodSec);
            else if (isBotAccessError(botErr)) lease.reportInaccessible(chatId, botErr?.message);
            console.warn(`[multiPartUpload] Bot part ${plan.partIndex} failed, retrying:`, botErr?.message || botErr);
          } finally {
            releaseLabel();
            lease.release();
          }
        }
      }

      throwIfAborted(partSignal);
      const releaseMainLabel = registerActiveUploader(getMainAccountLabel?.() || null, 'account');
      try {
        const { messageId } = await sendPartOnClient({
          targetClient: client,
          partPath,
          captionText,
          partIndex: plan.partIndex,
          partSignal,
        });
        return { messageId, usedClient: client };
      } finally {
        releaseMainLabel();
      }
    } finally {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore temp part cleanup errors
      }
    }
  };

  try {
    if (task) task.phase = 'uploading';
    channel.markUploadPath(destPath);

    const provisionalParts = plans.map((plan) => ({
      messageId: 0,
      offset: plan.offset,
      size: plan.size,
    }));
    const entry = {
      messageId: 0,
      path: destPath,
      size,
      sha256,
      mtime: new Date(),
      tags: [],
      parts: provisionalParts,
      enc,
    };

    // Phase A — upload manifest (part 0)
    const { messageId: manifestId, usedClient: manifestClient } = await uploadSinglePart({
      plan: plans[0],
      captionText: encodeCaption(entry),
      partSignal: signal,
    });
    uploadedIds[0] = manifestId;

    // Phase B — upload remaining shards (concurrently across bots when > 5 GiB)
    const remainingCount = plans.length - 1;
    if (remainingCount > 0) {
      let workerCount = 1;
      if (botUploadPool?.isEnabled?.() && size > multiBotThresholdBytes) {
        const availableBots = Number(botUploadPool.getAvailableBotCount?.(chatId)) || 0;
        if (availableBots >= 2) {
          const desired = Math.min(availableBots, remainingCount, Math.max(1, maxPartConcurrency));
          workerCount = capConcurrencyByDiskSpace({
            desiredConcurrency: desired,
            partSize: splitSize,
            targetDir: tmpRoot,
          });
        }
      }

      const partAbortController = new AbortController();
      const onExternalAbort = () => partAbortController.abort();
      if (signal) {
        if (signal.aborted) partAbortController.abort();
        else signal.addEventListener('abort', onExternalAbort, { once: true });
      }

      let nextCursor = 1;
      let firstError = null;

      const worker = async () => {
        while (true) {
          if (partAbortController.signal.aborted) return;
          const idx = nextCursor;
          if (idx >= plans.length) return;
          nextCursor += 1;

          const plan = plans[idx];
          try {
            const { messageId } = await uploadSinglePart({
              plan,
              captionText: encodePartCaption(manifestId, plan.partIndex),
              partSignal: partAbortController.signal,
            });
            uploadedIds[idx] = messageId;
          } catch (err) {
            if (!firstError) firstError = err;
            partAbortController.abort();
            return;
          }
        }
      };

      try {
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      } finally {
        if (signal) signal.removeEventListener('abort', onExternalAbort);
      }

      if (firstError) throw firstError;
      throwIfAborted(signal);
    }

    // Phase C — finalize manifest caption with real message ids
    const finalParts = plans.map((plan, index) => ({
      messageId: uploadedIds[index],
      offset: plan.offset,
      size: plan.size,
    }));
    const finalEntry = {
      messageId: manifestId,
      path: destPath,
      size,
      sha256,
      mtime: new Date(),
      tags: [],
      parts: finalParts,
      enc,
    };
    await editCaption(manifestId, encodeCaption(finalEntry), manifestClient);
    db.upsert(finalEntry);
    onChange();
    if (task) {
      task.phase = 'done';
      task.metadata = { ...(task.metadata || {}), parts: finalParts.length };
    }
    report(1);
    return finalEntry;
  } catch (e) {
    const confirmedIds = uploadedIds.filter((id) => id > 0);
    if (confirmedIds.length > 0) {
      await client
        .invoke({
          _: 'deleteMessages',
          chat_id: chatId,
          message_ids: confirmedIds,
          revoke: true,
        })
        .catch(() => {});
    }
    throw e;
  } finally {
    for (const tempId of pendingTempIds) channel.clearUploadPending(tempId);
    channel.clearUploadPath(destPath);
    removeTempDir(tmpRoot);
  }
}

module.exports = {
  runMultiPartUpload,
  MULTI_BOT_PART_THRESHOLD_BYTES,
  MAX_MULTI_BOT_PART_CONCURRENCY,
  formatMultiBotUploaderLabel,
};
