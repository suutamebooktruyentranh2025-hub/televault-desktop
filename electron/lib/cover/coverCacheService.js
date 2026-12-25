const crypto = require('crypto');
const fs = require('fs');
const { md5FileStream } = require('../gdrive/downloadIntegrity');
const path = require('path');
const { isDir, isCoverImageFile, MAX_COVER_SOURCE_BYTES } = require('@televault/core');

const CHAT_ID_RE = /^-?[1-9]\d{0,19}$/;
const MESSAGE_ID_RE = /^[1-9]\d{0,15}$/;
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{3,256}$/;

const SAFE_FALLBACK_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif'];
const SAFE_FALLBACK_SET = new Set(SAFE_FALLBACK_EXTS);
const NATIVE_EMPTY_FALLBACK_SET = new Set(['.avif', '.webp', '.gif']);
const MAX_FALLBACK_COPY_BYTES = 12 * 1024 * 1024;
const COVER_MAX_WIDTH = 360;
const COVER_JPEG_QUALITY = 84;

function hasValidRasterMagicBytes(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead < 4) return false;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // PNG: 89 50 4E 47
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
    // GIF: GIF87a / GIF89a
    if (bytesRead >= 6) {
      const gifSig = buf.subarray(0, 6).toString('ascii');
      if (gifSig === 'GIF87a' || gifSig === 'GIF89a') return true;
    }
    // WebP: RIFF....WEBP
    if (
      bytesRead >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return true;
    }
    // BMP: BM
    if (buf[0] === 0x42 && buf[1] === 0x4d) return true;
    // AVIF / HEIF ISO BMFF: ....ftyp
    if (bytesRead >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') return true;
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function createSemaphore(limit) {
  let active = 0;
  const waiters = [];
  return async function withSlot(fn) {
    if (active >= limit) {
      await new Promise((resolve) => waiters.push(resolve));
    }
    active += 1;
    try {
      return await fn();
    } finally {
      active -= 1;
      const next = waiters.shift();
      if (next) next();
    }
  };
}

function isContainedInside(rootDir, targetPath) {
  const isWin = process.platform === 'win32';
  const root = path.resolve(rootDir);
  const abs = path.resolve(targetPath);
  const a = isWin ? root.toLowerCase() : root;
  const b = isWin ? abs.toLowerCase() : abs;
  const rel = path.relative(a, b);
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function isSafeRegularFile(filePath) {
  try {
    const lst = fs.lstatSync(filePath);
    return !lst.isSymbolicLink() && lst.isFile() && lst.size > 0;
  } catch {
    return false;
  }
}

function ensureSafeDir(dirPath, rootDir) {
  const absDir = path.resolve(dirPath);
  const absRoot = path.resolve(rootDir);
  if (absDir !== absRoot && !isContainedInside(absRoot, absDir)) {
    throw new Error('unsafe_cover_directory');
  }
  fs.mkdirSync(absDir, { recursive: true });
  const lst = fs.lstatSync(absDir);
  if (lst.isSymbolicLink() || !lst.isDirectory()) {
    throw new Error('unsafe_cover_directory_symlink');
  }
}

function writeAtomicBuffer(destPath, buffer) {
  const rand = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${destPath}.tmp-${process.pid}-${rand}`;
  try {
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, destPath);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

function copyAtomicFile(srcPath, destPath) {
  const rand = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${destPath}.tmp-${process.pid}-${rand}`;
  try {
    fs.copyFileSync(srcPath, tmpPath);
    fs.renameSync(tmpPath, destPath);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

function getElectronNativeImage() {
  try {
    const electron = require('electron');
    if (electron && typeof electron === 'object' && electron.nativeImage) {
      return electron.nativeImage;
    }
  } catch {
    // Running outside Electron runtime
  }
  return null;
}

/**
 * Default thumbnail generator using Electron's built-in `nativeImage` (zero extra native deps),
 * with safe raw-copy fallback for formats `nativeImage` leaves empty (e.g. AVIF / animated GIF).
 *
 * @param {string} srcPath
 * @param {string} destBase path without extension
 * @param {{ hintExt?: string }} [opts]
 * @returns {string} final written path
 */
function defaultImageProcessor(srcPath, destBase, opts = {}) {
  const rawExt = String(opts.hintExt || path.extname(srcPath) || '').toLowerCase();
  if (!SAFE_FALLBACK_SET.has(rawExt)) {
    throw new Error('unsupported_cover_format');
  }

  const nativeImage = getElectronNativeImage();
  const hasNativeDecoder = Boolean(nativeImage && typeof nativeImage.createFromPath === 'function');
  if (hasNativeDecoder) {
    try {
      const img = nativeImage.createFromPath(srcPath);
      if (img && !img.isEmpty()) {
        const size = img.getSize();
        const resized =
          size.width > COVER_MAX_WIDTH
            ? img.resize({ width: COVER_MAX_WIDTH, quality: 'good' })
            : img;
        const jpegBuf = resized.toJPEG(COVER_JPEG_QUALITY);
        if (jpegBuf && jpegBuf.length > 0) {
          const outPath = `${destBase}.jpg`;
          writeAtomicBuffer(outPath, jpegBuf);
          return outPath;
        }
      }
    } catch {
      // Fall through to checked fallback
    }
    if (!NATIVE_EMPTY_FALLBACK_SET.has(rawExt)) {
      throw new Error('cover_decode_unavailable');
    }
  }

  const stat = fs.statSync(srcPath);
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_FALLBACK_COPY_BYTES) {
    throw new Error('cover_decode_unavailable');
  }
  if (!hasValidRasterMagicBytes(srcPath)) {
    throw new Error('invalid_image_header');
  }
  const outPath = `${destBase}${rawExt}`;
  copyAtomicFile(srcPath, outPath);
  return outPath;
}

function normalizeChatIdSegment(chatId) {
  const raw = String(chatId ?? '').trim();
  if (!CHAT_ID_RE.test(raw)) return null;
  return raw.startsWith('-') ? `n${raw.slice(1)}` : `p${raw}`;
}

function normalizeMessageIdSegment(messageId) {
  const raw = String(messageId ?? '').trim();
  if (!MESSAGE_ID_RE.test(raw)) return null;
  return raw;
}

function normalizeDriveIdSegment(driveFileId) {
  const raw = String(driveFileId ?? '').trim();
  if (!DRIVE_ID_RE.test(raw)) return null;
  return raw;
}

function invokeWithTimeout(client, req, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return client.invoke(req);
  let timer = null;
  return Promise.race([
    client.invoke(req),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`TDLib cover timeout (${req?._ || 'req'})`);
        err.code = 'TDLIB_COVER_TIMEOUT';
        reject(err);
      }, timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

class CoverCacheService {
  /**
   * @param {{
   *   coversDir: string,
   *   maxConcurrency?: number,
   *   failureTtlMs?: number,
   *   tdTimeoutMs?: number,
   *   imageProcessor?: (srcPath: string, destBase: string, opts?: { hintExt?: string }) => string,
   * }} opts
   */
  constructor(opts = {}) {
    if (!opts.coversDir || typeof opts.coversDir !== 'string') {
      throw new Error('CoverCacheService requires coversDir');
    }
    this.coversDir = path.resolve(opts.coversDir);
    this.maxConcurrency = Math.max(1, Math.min(12, Number(opts.maxConcurrency) || 4));
    this.failureTtlMs = Math.max(0, Number(opts.failureTtlMs ?? 60_000));
    this.tdTimeoutMs = Math.max(1000, Number(opts.tdTimeoutMs) || 20_000);
    this.imageProcessor =
      typeof opts.imageProcessor === 'function' ? opts.imageProcessor : defaultImageProcessor;

    this._withTgSlot = createSemaphore(this.maxConcurrency);
    this._withGDriveSlot = createSemaphore(this.maxConcurrency);
    /** @type {Map<string, Promise<{ ok: boolean, path?: string, error?: string }>>} */
    this._inflight = new Map();
    /** @type {Map<string, { expiresAt: number, error: string }>} */
    this._failures = new Map();
  }

  _vaultDestBase(chatId, messageId) {
    const chatSeg = normalizeChatIdSegment(chatId);
    const msgSeg = normalizeMessageIdSegment(messageId);
    if (!chatSeg || !msgSeg) return null;
    const destBase = path.resolve(this.coversDir, 'tg', chatSeg, msgSeg);
    if (!isContainedInside(this.coversDir, destBase)) return null;
    return destBase;
  }

  _gdriveDestBase(driveFileId, revision) {
    const idSeg = normalizeDriveIdSegment(driveFileId);
    if (!idSeg) return null;
    const filename = revision
      ? crypto.createHash('sha256').update(JSON.stringify([idSeg, revision])).digest('hex')
      : idSeg;
    const destBase = path.resolve(this.coversDir, 'gdrive', filename);
    if (!isContainedInside(this.coversDir, destBase)) return null;
    return destBase;
  }

  _findExistingCachedFile(destBase) {
    if (!destBase) return null;
    for (const ext of SAFE_FALLBACK_EXTS) {
      const candidate = `${destBase}${ext}`;
      if (isContainedInside(this.coversDir, candidate) && isSafeRegularFile(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  /**
   * Synchronous check for an already-cached Telegram cover thumbnail on disk.
   * @param {number|string} chatId
   * @param {number|string} messageId
   * @returns {string | null}
   */
  getCachedVaultCoverPath(chatId, messageId) {
    return this._findExistingCachedFile(this._vaultDestBase(chatId, messageId));
  }

  /**
   * Synchronous check for an already-cached Google Drive cover thumbnail on disk.
   * @param {string} driveFileId
   * @param {string | null} [revision]
   * @returns {string | null}
   */
  getCachedGDriveCoverPath(driveFileId, revision) {
    return this._findExistingCachedFile(this._gdriveDestBase(driveFileId, revision));
  }

  _getRecentFailure(key) {
    if (this.failureTtlMs <= 0) return null;
    const hit = this._failures.get(key);
    if (!hit) return null;
    if (Date.now() >= hit.expiresAt) {
      this._failures.delete(key);
      return null;
    }
    return hit.error;
  }

  _recordFailure(key, error) {
    if (this.failureTtlMs <= 0) return;
    if (this._failures.size >= 4000) {
      const oldest = this._failures.keys().next().value;
      if (oldest) this._failures.delete(oldest);
    }
    this._failures.set(key, {
      expiresAt: Date.now() + this.failureTtlMs,
      error: String(error || 'cover_failed'),
    });
  }

  _processIntoCache(srcPath, destBase, hintName = '') {
    ensureSafeDir(path.dirname(destBase), this.coversDir);
    const hintExt = path.extname(String(hintName || srcPath || '')).toLowerCase();
    const outPath = this.imageProcessor(srcPath, destBase, { hintExt });
    if (!outPath || !isContainedInside(this.coversDir, outPath) || !isSafeRegularFile(outPath)) {
      throw new Error('cover_write_failed');
    }
    return outPath;
  }

  /**
   * Resolves (or lazily downloads & resizes) a Telegram message cover thumbnail
   * without adding tasks to the user's TransferQueue.
   *
   * @param {{ chatId: number|string, messageId: number|string, db?: any, client?: any }} params
   * @returns {Promise<{ ok: true, path: string } | { ok: false, error: string }>}
   */
  async getVaultCover({ chatId, messageId, db = null, client = null } = {}) {
    const destBase = this._vaultDestBase(chatId, messageId);
    if (!destBase) return { ok: false, error: 'invalid_cover_key' };

    const cached = this._findExistingCachedFile(destBase);
    if (cached) return { ok: true, path: cached };

    const numericChatId = Number(chatId);
    const numericMessageId = Number(messageId);
    const entry = typeof db?.getByMessageId === 'function' ? db.getByMessageId(numericMessageId) : null;

    if (entry) {
      if (isDir(entry) || (Array.isArray(entry.parts) && entry.parts.length > 1)) {
        return { ok: false, error: 'ineligible_entry' };
      }
      if (entry.localPath && isCoverImageFile(entry.path) && isSafeRegularFile(entry.localPath)) {
        try {
          const outPath = this._processIntoCache(entry.localPath, destBase, entry.path);
          return { ok: true, path: outPath };
        } catch {
          // Fall through to TDLib download if localPath was unreadable
        }
      }
    }

    const key = `tg:${numericChatId}:${numericMessageId}`;
    const recentErr = this._getRecentFailure(key);
    if (recentErr) return { ok: false, error: recentErr };

    if (this._inflight.has(key)) return this._inflight.get(key);

    if (!client || typeof client.invoke !== 'function') {
      return { ok: false, error: 'client_unavailable' };
    }

    const job = this._withTgSlot(async () => {
      const recheck = this._findExistingCachedFile(destBase);
      if (recheck) return { ok: true, path: recheck };

      try {
        const msg = await invokeWithTimeout(
          client,
          {
            _: 'getMessage',
            chat_id: numericChatId,
            message_id: numericMessageId,
          },
          this.tdTimeoutMs,
        );

        const { fileObj, isServerThumb, hintName } = this._pickTdCoverFile(msg, entry);
        if (!fileObj || fileObj.id == null) {
          const reason = fileObj?.reason || 'no_cover_media';
          this._recordFailure(key, reason);
          return { ok: false, error: reason };
        }

        if (!isServerThumb) {
          const knownSize = Number(fileObj.size || entry?.size || 0);
          if (knownSize > MAX_COVER_SOURCE_BYTES) {
            this._recordFailure(key, 'cover_too_large');
            return { ok: false, error: 'cover_too_large' };
          }
        }

        let localFilePath =
          fileObj.local?.is_downloading_completed && fileObj.local?.path && isSafeRegularFile(fileObj.local.path)
            ? fileObj.local.path
            : null;

        if (!localFilePath) {
          // TDLib cancellation applies to every consumer of this file ID, including foreground transfers.
          const downloaded = await invokeWithTimeout(
            client,
            {
              _: 'downloadFile',
              file_id: fileObj.id,
              priority: isServerThumb ? 16 : 8,
              synchronous: true,
            },
            this.tdTimeoutMs,
          );
          if (downloaded?.local?.is_downloading_completed && downloaded?.local?.path && isSafeRegularFile(downloaded.local.path)) {
            localFilePath = downloaded.local.path;
          }
        }

        if (!localFilePath) {
          this._recordFailure(key, 'download_incomplete');
          return { ok: false, error: 'download_incomplete' };
        }

        const outPath = this._processIntoCache(localFilePath, destBase, hintName);
        this._failures.delete(key);
        return { ok: true, path: outPath };
      } catch (err) {
        const errCode = String(err?.message || err || 'tdlib_cover_error');
        this._recordFailure(key, errCode);
        return { ok: false, error: errCode };
      }
    }).finally(() => {
      this._inflight.delete(key);
    });

    this._inflight.set(key, job);
    return job;
  }

  _pickTdCoverFile(msg, entry) {
    const content = msg?.content;
    const hintName = entry?.path || '';
    if (!content) return { fileObj: null, isServerThumb: false, hintName };

    if (content._ === 'messageDocument') {
      const doc = content.document;
      const thumbFile = doc?.thumbnail?.file;
      if (thumbFile && thumbFile.id != null) {
        return {
          fileObj: thumbFile,
          isServerThumb: true,
          hintName: doc?.thumbnail?.format?._ === 'thumbnailFormatWebp' ? 'thumb.webp' : 'thumb.jpg',
        };
      }
      const mainFile = doc?.document ?? doc;
      const candidateName = doc?.file_name || hintName;
      const mimeType = String(doc?.mime_type || '').toLowerCase();
      const isRasterMime =
        mimeType.startsWith('image/') && !mimeType.includes('svg');
      if (candidateName && !isCoverImageFile(candidateName) && !isRasterMime) {
        return { fileObj: { id: null, reason: 'unsupported_cover_format' }, isServerThumb: false, hintName };
      }
      if (!candidateName && mimeType && !isRasterMime) {
        return { fileObj: { id: null, reason: 'unsupported_cover_format' }, isServerThumb: false, hintName };
      }
      const size = Number(mainFile?.size || entry?.size || 0);
      if (size > MAX_COVER_SOURCE_BYTES) {
        return { fileObj: { id: null, reason: 'cover_too_large' }, isServerThumb: false, hintName };
      }
      if (mainFile && mainFile.id != null) {
        return {
          fileObj: mainFile,
          isServerThumb: false,
          hintName: candidateName || 'cover.jpg',
        };
      }
    }

    if (content._ === 'messagePhoto') {
      const sizes = Array.isArray(content.photo?.sizes) ? content.photo.sizes : [];
      if (sizes.length > 0) {
        const medium =
          sizes.find((s) => (s?.width || 0) >= 240 && (s?.width || 0) <= 800) ||
          sizes[sizes.length - 1];
        if (medium?.photo?.id != null) {
          return { fileObj: medium.photo, isServerThumb: true, hintName: 'photo.jpg' };
        }
      }
    }

    return { fileObj: null, isServerThumb: false, hintName };
  }

  /**
   * Resolves (or lazily downloads & resizes) a Google Drive cover thumbnail.
   *
   * @param {{ driveFileId: string, expectedRevision?: string | null, db?: any, api?: any, vaultDb?: any }} params
   * @returns {Promise<{ ok: true, path: string } | { ok: false, error: string }>}
   */
  async getGDriveCover({ driveFileId, expectedRevision, db = null, api = null, vaultDb = null } = {}) {
    const cleanId = normalizeDriveIdSegment(driveFileId);
    if (!cleanId) return { ok: false, error: 'invalid_drive_id' };
    const node = db?.gdriveCacheNodesGet?.(cleanId);
    const revision = node?.md5Checksum || node?.modifiedTime || null;
    if (expectedRevision !== undefined && revision !== expectedRevision) {
      return { ok: false, error: 'cover_revision_changed' };
    }
    const destBase = this._gdriveDestBase(cleanId, revision);
    const cached = this._findExistingCachedFile(destBase);
    if (cached) return { ok: true, path: cached };

    // Discovery can create a manifest from path and size alone. Verify the actual bytes below.
    const manifest = node?.md5Checksum ? db?.gdriveManifestGet?.(cleanId) : null;
    const lookupVaultDb = vaultDb || db;
    const localHit = manifest?.vaultPath && manifest.sha256 && manifest.md5 === node.md5Checksum
      ? lookupVaultDb?.getEntriesByPath?.(manifest.vaultPath)?.find(
          (entry) => entry?.sha256 === manifest.sha256 && entry.localPath && isSafeRegularFile(entry.localPath),
        )
      : null;

    if (node) {
      if (node.isFolder) return { ok: false, error: 'not_a_file' };
      if (Number(node.size) > MAX_COVER_SOURCE_BYTES) return { ok: false, error: 'cover_too_large' };
      const nodeMime = String(node.mimeType || '').toLowerCase();
      const isRasterMime = nodeMime.startsWith('image/') && !nodeMime.includes('svg');
      if (node.name && !isCoverImageFile(node.name) && !isRasterMime) {
        return { ok: false, error: 'unsupported_cover_format' };
      }
    }

    const key = `gdrive:${destBase}`;
    const recentErr = this._getRecentFailure(key);
    if (recentErr) return { ok: false, error: recentErr };

    if (this._inflight.has(key)) return this._inflight.get(key);

    const job = this._withGDriveSlot(async () => {
      const recheck = this._findExistingCachedFile(destBase);
      if (recheck) return { ok: true, path: recheck };

      if (localHit) {
        try {
          if (await md5FileStream(localHit.localPath) === node.md5Checksum.toLowerCase()) {
            return { ok: true, path: this._processIntoCache(localHit.localPath, destBase, localHit.path) };
          }
        } catch {
          // A missing or unreadable local image can still be downloaded.
        }
      }
      if (!api || typeof api.downloadFile !== 'function') {
        return { ok: false, error: 'gdrive_api_unavailable' };
      }

      const tempRoot = path.join(this.coversDir, '_tmp');
      let tempDir;
      const rawName = String(node?.name || 'cover.jpg').replace(/[/\\]/g, '_');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.tdTimeoutMs);
      let downloadedPath = null;
      try {
        ensureSafeDir(tempRoot, this.coversDir);
        tempDir = fs.mkdtempSync(path.join(tempRoot, 'drive-'));
        downloadedPath = await api.downloadFile(cleanId, rawName, tempDir, null, {
          expectedSize: Number(node?.size) || 0,
          expectedMd5: node?.md5Checksum || null,
          signal: controller.signal,
        });
        if (!downloadedPath || !isSafeRegularFile(downloadedPath)) {
          this._recordFailure(key, 'gdrive_download_missing');
          return { ok: false, error: 'gdrive_download_missing' };
        }
        const outPath = this._processIntoCache(downloadedPath, destBase, rawName);
        this._failures.delete(key);
        return { ok: true, path: outPath };
      } catch (err) {
        const errMsg = String(err?.message || err || 'gdrive_cover_error');
        this._recordFailure(key, errMsg);
        return { ok: false, error: errMsg };
      } finally {
        clearTimeout(timer);
        if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
      }
    }).finally(() => {
      this._inflight.delete(key);
    });

    this._inflight.set(key, job);
    return job;
  }

  /**
   * Batch-prefetches cover thumbnails with bounded concurrency, skipping already-cached items,
   * reporting live progress snapshots, and honoring AbortSignal cancellation.
   *
   * @param {{
   *   items: Array<any>,
   *   concurrency?: number,
   *   signal?: AbortSignal,
   *   isCached: (item: any) => boolean,
   *   fetchItem: (item: any) => Promise<{ ok: boolean, path?: string, error?: string }>,
   *   onProgress?: (snap: { running: boolean, total: number, processed: number, downloaded: number, cached: number, failed: number, currentTitle: string, cancelled?: boolean }) => void,
   * }} opts
   */
  async prefetchCovers({
    items = [],
    concurrency = this.maxConcurrency,
    signal = null,
    isCached,
    fetchItem,
    onProgress = () => {},
  } = {}) {
    const list = Array.isArray(items) ? items : [];
    const total = list.length;
    let processed = 0;
    let downloaded = 0;
    let cached = 0;
    let failed = 0;
    let currentTitle = '';
    let lastEmitAt = 0;

    const emit = (running, force = false, extra = {}) => {
      const now = Date.now();
      if (!force && now - lastEmitAt < 120) return;
      lastEmitAt = now;
      onProgress({
        running,
        total,
        processed,
        downloaded,
        cached,
        failed,
        currentTitle,
        ...extra,
      });
    };

    if (total === 0) {
      const summary = {
        running: false,
        total: 0,
        processed: 0,
        downloaded: 0,
        cached: 0,
        failed: 0,
        currentTitle: '',
        cancelled: false,
      };
      onProgress(summary);
      return summary;
    }

    emit(true, true);

    const limit = Math.max(1, Math.min(8, Number(concurrency) || 4, total));
    let cursor = 0;

    async function worker() {
      while (true) {
        if (signal?.aborted) return;
        const idx = cursor;
        cursor += 1;
        if (idx >= total) return;

        const item = list[idx];
        currentTitle = String(item?.name || '');

        let alreadyCached = false;
        try {
          alreadyCached = Boolean(isCached?.(item));
        } catch {
          alreadyCached = false;
        }

        if (alreadyCached) {
          cached += 1;
          processed += 1;
          emit(true, false);
          continue;
        }

        if (signal?.aborted) return;

        try {
          const res = await fetchItem(item);
          if (res?.ok) {
            downloaded += 1;
          } else {
            failed += 1;
          }
        } catch {
          failed += 1;
        } finally {
          processed += 1;
          emit(true, processed === total);
        }
      }
    }

    await Promise.all(Array.from({ length: limit }, () => worker()));

    const cancelled = Boolean(signal?.aborted);
    const summary = {
      running: false,
      total,
      processed,
      downloaded,
      cached,
      failed,
      currentTitle: '',
      cancelled,
    };
    emit(false, true, { cancelled });
    return summary;
  }
}

module.exports = {
  CoverCacheService,
  defaultImageProcessor,
  COVER_MAX_WIDTH,
};
