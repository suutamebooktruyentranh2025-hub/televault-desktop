const EXT_TONE_MAP = {
  zip: 'amber',
  rar: 'amber',
  '7z': 'amber',
  gz: 'amber',
  tar: 'amber',
  cbz: 'blue',
  cbr: 'blue',
  cb7: 'blue',
  mobi: 'emerald',
  azw3: 'emerald',
  azw: 'emerald',
  pdf: 'red',
  epub: 'violet',
  txt: 'neutral',
  jpg: 'blue',
  jpeg: 'blue',
  png: 'blue',
  webp: 'blue',
  mp4: 'violet',
  mkv: 'violet',
};

export const EXT_BADGE_CLASSES = {
  amber: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  blue: 'border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  emerald: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  red: 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400',
  violet: 'border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  neutral: 'border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)]',
};

export function getFileExtensionBadge(fileName) {
  const raw = typeof fileName === 'string' ? fileName.trim() : '';
  const dot = raw.lastIndexOf('.');
  if (dot <= 0 || dot === raw.length - 1) {
    return { label: 'FILE', tone: 'neutral' };
  }
  const ext = raw.slice(dot + 1).toLowerCase();
  if (!ext || ext.length > 5 || /[\s/\\]/.test(ext)) {
    return { label: 'FILE', tone: 'neutral' };
  }
  return {
    label: ext.slice(0, 4).toUpperCase(),
    tone: EXT_TONE_MAP[ext] || 'neutral',
  };
}

export function buildActiveTasksMap(gdriveActiveTasks) {
  const byId = new Map();
  const byName = new Map();
  if (Array.isArray(gdriveActiveTasks)) {
    for (const task of gdriveActiveTasks) {
      if (task?.driveFileId) byId.set(task.driveFileId, task);
      if (task?.fileName) byName.set(task.fileName, task);
    }
  }
  return { byId, byName };
}

export function classifyQueueItemStage(item, activeTasksMap, fallbackSync, allowFallback = true) {
  const task =
    (item?.driveFileId && activeTasksMap?.byId?.get(item.driveFileId)) ||
    (item?.fileName && activeTasksMap?.byName?.get(item.fileName));

  if (task) {
    const syncPhase = task.phase || 'download';
    const downloadProgress = task.downloadProgress !== undefined
      ? task.downloadProgress
      : (syncPhase === 'download' ? (task.progress || 0) : 1);
    const uploadProgress = task.uploadProgress !== undefined
      ? task.uploadProgress
      : (syncPhase === 'upload' ? (task.progress || 0) : 0);
    const stage = syncPhase === 'upload' ? 'telegram' : syncPhase === 'hash' ? 'hash' : 'drive';
    return {
      isCurrentSync: true,
      stage,
      syncPhase,
      downloadProgress,
      uploadProgress,
      speedBps: Number(task.speedBps) || 0,
      uploaderLabel: task.uploaderLabel || null,
      uploaderType: task.uploaderType || null,
    };
  }

  if (allowFallback && fallbackSync?.fileName && item?.fileName === fallbackSync.fileName) {
    const syncPhase = fallbackSync.phase || 'download';
    const stage = syncPhase === 'upload' ? 'telegram' : syncPhase === 'hash' ? 'hash' : 'drive';
    return {
      isCurrentSync: true,
      stage,
      syncPhase,
      downloadProgress: Number(fallbackSync.downloadProgress) || 0,
      uploadProgress: Number(fallbackSync.uploadProgress) || 0,
      speedBps: Number(fallbackSync.speedBps) || 0,
      uploaderLabel: null,
      uploaderType: null,
    };
  }

  return {
    isCurrentSync: false,
    stage: 'waiting',
    syncPhase: null,
    downloadProgress: 0,
    uploadProgress: 0,
    speedBps: 0,
    uploaderLabel: null,
    uploaderType: null,
  };
}

export function summarizeQueueTelemetry(gdriveActiveTasks, fallbackSync) {
  if (Array.isArray(gdriveActiveTasks) && gdriveActiveTasks.length > 0) {
    let totalSpeedBps = 0;
    let downloadSpeedBps = 0;
    let uploadSpeedBps = 0;
    const bots = new Set();
    for (const task of gdriveActiveTasks) {
      const speed = Number(task?.speedBps) || 0;
      totalSpeedBps += speed;
      if (task?.phase === 'download') {
        downloadSpeedBps += speed;
      } else if (task?.phase === 'upload') {
        uploadSpeedBps += speed;
      }
      if (task?.uploaderType === 'bot' && task?.uploaderLabel) {
        bots.add(task.uploaderLabel);
      }
    }
    return {
      totalSpeedBps,
      downloadSpeedBps,
      uploadSpeedBps,
      activeCount: gdriveActiveTasks.length,
      botCount: bots.size,
    };
  }

  if (fallbackSync?.fileName) {
    const speed = Number(fallbackSync.speedBps) || 0;
    return {
      totalSpeedBps: speed,
      downloadSpeedBps: fallbackSync.phase === 'download' ? speed : 0,
      uploadSpeedBps: fallbackSync.phase === 'upload' ? speed : 0,
      activeCount: 1,
      botCount: 0,
    };
  }

  return {
    totalSpeedBps: 0,
    downloadSpeedBps: 0,
    uploadSpeedBps: 0,
    activeCount: 0,
    botCount: 0,
  };
}

export function filterActivityItems(items, { query = '', stageFilter = 'all', getFileName, getPath, getStage }) {
  const list = Array.isArray(items) ? items : [];
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  return list.filter((item) => {
    if (stageFilter && stageFilter !== 'all' && typeof getStage === 'function') {
      const stage = getStage(item);
      if (stageFilter === 'drive') {
        if (stage !== 'drive' && stage !== 'hash') return false;
      } else if (stage !== stageFilter) {
        return false;
      }
    }
    if (!q) return true;
    const name = String(getFileName?.(item) ?? '').toLowerCase();
    const path = String(getPath?.(item) ?? '').toLowerCase();
    return name.includes(q) || path.includes(q);
  });
}
