const fs = require('fs');
const path = require('path');
const { SPLIT_SIZE } = require('./vault/splitPlanner');

const DISK_SAFETY_HEADROOM_BYTES = 512 * 1024 * 1024; // 512 MiB safety buffer
const GiB = 1024 * 1024 * 1024;
const MiB = 1024 * 1024;

function formatBytesHuman(bytes) {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe >= GiB) return `${(safe / GiB).toFixed(1)} GB`;
  return `${Math.max(0, safe / MiB).toFixed(1)} MB`;
}

function findNearestExistingDir(targetPath, existsSync = fs.existsSync) {
  if (!targetPath) return null;
  let current = path.resolve(String(targetPath));
  while (true) {
    if (existsSync(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * Returns free bytes available to the current process on the filesystem hosting `targetPath`,
 * or `null` if the filesystem cannot be inspected.
 * @param {string} targetPath
 * @param {{ statfsSync?: typeof fs.statfsSync, existsSync?: typeof fs.existsSync }} [opts]
 * @returns {number | null}
 */
function getAvailableDiskBytes(targetPath, opts = {}) {
  const statfsSync = opts.statfsSync || fs.statfsSync;
  const existsSync = opts.existsSync || fs.existsSync;
  if (typeof statfsSync !== 'function') return null;

  const existingDir = findNearestExistingDir(targetPath, existsSync);
  if (!existingDir) return null;

  try {
    const stats = statfsSync(existingDir);
    const bavail = Number(stats?.bavail);
    const bsize = Number(stats?.bsize);
    if (!Number.isFinite(bavail) || !Number.isFinite(bsize) || bavail < 0 || bsize <= 0) {
      return null;
    }
    return bavail * bsize;
  } catch {
    return null;
  }
}

function areSameVolume(dirA, dirB, statSync = fs.statSync, existsSync = fs.existsSync) {
  if (!dirA || !dirB) return true;
  const resolvedA = findNearestExistingDir(dirA, existsSync);
  const resolvedB = findNearestExistingDir(dirB, existsSync);
  if (!resolvedA || !resolvedB) return true;
  try {
    return statSync(resolvedA).dev === statSync(resolvedB).dev;
  } catch {
    return true;
  }
}

function createInsufficientSpaceError({ requiredBytes, availableBytes, context = 'tải và tách tệp' }) {
  const err = new Error(
    `Không đủ dung lượng ổ đĩa để ${context} (cần ${formatBytesHuman(requiredBytes)}, ổ đĩa còn ${formatBytesHuman(availableBytes)}). Đã bỏ qua — hãy giải phóng dung lượng hoặc đổi thư mục tạm.`,
  );
  err.code = 'ERR_INSUFFICIENT_DISK_SPACE';
  err.requiredBytes = requiredBytes;
  err.availableBytes = availableBytes;
  return err;
}

/**
 * Computes required free space for downloading a Google Drive file and splitting it if > SPLIT_SIZE.
 */
function computeGDriveSyncRequiredBytes({
  fileSize,
  existingPartialBytes = 0,
  splitSize = SPLIT_SIZE,
  sameVolume = true,
  headroomBytes = DISK_SAFETY_HEADROOM_BYTES,
}) {
  const size = Math.max(0, Number(fileSize) || 0);
  const partial = Math.min(size, Math.max(0, Number(existingPartialBytes) || 0));
  const remainingDownload = Math.max(0, size - partial);
  const minPartOverhead = size > splitSize ? Math.min(size, splitSize) : 0;

  if (sameVolume) {
    const downloadRequired = remainingDownload + minPartOverhead + headroomBytes;
    return { downloadRequired, partsRequired: 0, totalRequired: downloadRequired };
  }

  const downloadRequired = remainingDownload + headroomBytes;
  const partsRequired = minPartOverhead > 0 ? minPartOverhead + headroomBytes : 0;
  return {
    downloadRequired,
    partsRequired,
    totalRequired: downloadRequired + partsRequired,
  };
}

function checkDiskSpaceForBytes({
  requiredBytes,
  targetDir,
  headroomBytes = DISK_SAFETY_HEADROOM_BYTES,
  getAvailableBytes = getAvailableDiskBytes,
  context = 'tải tệp',
}) {
  const safeReq = Math.max(0, Number(requiredBytes) || 0);
  if (safeReq <= 0) return { ok: true };
  const totalNeeded = safeReq + headroomBytes;
  const availableBytes = typeof getAvailableBytes === 'function' ? getAvailableBytes(targetDir) : null;
  if (availableBytes == null) return { ok: true };
  if (availableBytes < totalNeeded) {
    return {
      ok: false,
      requiredBytes: totalNeeded,
      availableBytes,
      targetDir,
      error: createInsufficientSpaceError({ requiredBytes: totalNeeded, availableBytes, context }),
    };
  }
  return { ok: true, requiredBytes: totalNeeded, availableBytes, targetDir };
}

function checkDiskSpaceForGDriveSync({
  fileSize,
  downloadDir,
  partsDir = null,
  existingPartialBytes = 0,
  splitSize = SPLIT_SIZE,
  headroomBytes = DISK_SAFETY_HEADROOM_BYTES,
  getAvailableBytes = getAvailableDiskBytes,
}) {
  const size = Number(fileSize) || 0;
  if (size <= 0) return { ok: true };

  const sameVol = !partsDir || areSameVolume(downloadDir, partsDir);
  const { downloadRequired, partsRequired } = computeGDriveSyncRequiredBytes({
    fileSize: size,
    existingPartialBytes,
    splitSize,
    sameVolume: sameVol,
    headroomBytes,
  });

  const downloadAvail = typeof getAvailableBytes === 'function' ? getAvailableBytes(downloadDir) : null;
  if (downloadAvail != null && downloadAvail < downloadRequired) {
    return {
      ok: false,
      requiredBytes: downloadRequired,
      availableBytes: downloadAvail,
      targetDir: downloadDir,
      error: createInsufficientSpaceError({
        requiredBytes: downloadRequired,
        availableBytes: downloadAvail,
        context: size > splitSize ? 'tải và tách tệp' : 'tải tệp',
      }),
    };
  }

  if (!sameVol && partsRequired > 0) {
    const partsAvail = typeof getAvailableBytes === 'function' ? getAvailableBytes(partsDir) : null;
    if (partsAvail != null && partsAvail < partsRequired) {
      return {
        ok: false,
        requiredBytes: partsRequired,
        availableBytes: partsAvail,
        targetDir: partsDir,
        error: createInsufficientSpaceError({
          requiredBytes: partsRequired,
          availableBytes: partsAvail,
          context: 'tách phần tải lên',
        }),
      };
    }
  }

  return { ok: true, requiredBytes: downloadRequired + partsRequired, availableBytes: downloadAvail };
}

/**
 * Caps parallel multi-part worker count so concurrent extracted temp parts
 * do not exceed free disk space on `targetDir`. Always returns at least 1.
 */
function capConcurrencyByDiskSpace({
  desiredConcurrency,
  partSize,
  targetDir,
  headroomBytes = DISK_SAFETY_HEADROOM_BYTES,
  getAvailableBytes = getAvailableDiskBytes,
}) {
  const desired = Math.max(1, Math.floor(Number(desiredConcurrency) || 1));
  const safePartSize = Number(partSize) || 0;
  if (desired <= 1 || safePartSize <= 0) return 1;

  const availableBytes = typeof getAvailableBytes === 'function' ? getAvailableBytes(targetDir) : null;
  if (availableBytes == null) return desired;

  const maxFitting = Math.floor(Math.max(0, availableBytes - headroomBytes) / safePartSize);
  return Math.max(1, Math.min(desired, maxFitting));
}

module.exports = {
  DISK_SAFETY_HEADROOM_BYTES,
  getAvailableDiskBytes,
  computeGDriveSyncRequiredBytes,
  checkDiskSpaceForBytes,
  checkDiskSpaceForGDriveSync,
  capConcurrencyByDiskSpace,
};
