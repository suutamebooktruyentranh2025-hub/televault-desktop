const fs = require('node:fs');
const { ALLOWED_QUALITIES } = require('../youtube/types');

const VALID_ID_RE = /^[A-Za-z0-9_-]+$/;
const VALID_CHANNEL_HANDLE_RE = /^@[A-Za-z0-9._-]+$/;
const VALID_CHANNEL_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const VALID_CHAT_ID_RE = /^-?\d+$/;

const ALLOWED_KEYS_BY_TYPE = Object.freeze({
  inspect: new Set(['type', 'sessionId', 'source', 'chatId', 'folder']),
  savePrefs: new Set(['type', 'sessionId', 'prefs']),
  savePlaylist: new Set(['type', 'sessionId', 'source', 'title', 'config', 'expectedRevision', 'confirmChange']),
  removePlaylist: new Set(['type', 'sessionId', 'playlistId']),
  refreshPlaylist: new Set(['type', 'sessionId', 'playlistId']),
  enqueue: new Set(['type', 'sessionId', 'source', 'title', 'config', 'selectedIds']),
  enqueueBatch: new Set(['type', 'sessionId', 'sources', 'config']),
  syncPlaylist: new Set(['type', 'sessionId', 'playlistId']),
  retry: new Set(['type', 'sessionId', 'jobId']),
  cancel: new Set(['type', 'sessionId', 'jobId']),
  removeJobs: new Set(['type', 'sessionId', 'jobIds']),
  removeJobItems: new Set(['type', 'sessionId', 'items']),
  clearRecent: new Set(['type', 'sessionId', 'scope']),
  pause: new Set(['type', 'sessionId']),
  resume: new Set(['type', 'sessionId']),
});

function hasOnlyKeys(obj, allowed) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function validateSource(src, requiredKind = null, { allowChannel = false } = {}) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) return null;
  if (!hasOnlyKeys(src, new Set(['kind', 'id']))) return null;
  const isChannel = src.kind === 'channel_playlists';
  if (src.kind !== 'video' && src.kind !== 'playlist' && !(allowChannel && isChannel)) return null;
  if (requiredKind && src.kind !== requiredKind) return null;
  const id = String(src.id || '').trim();
  if (!id) return null;
  if (isChannel) {
    if (id.startsWith('@')) {
      if (id === '@' || id.includes('..') || !VALID_CHANNEL_HANDLE_RE.test(id)) return null;
      return { kind: 'channel_playlists', id };
    }
    const parts = id.split('/');
    if (
      parts.length === 2
      && ['channel', 'c', 'user'].includes(parts[0])
      && parts[1]
      && parts[1] !== '.'
      && parts[1] !== '..'
      && !parts[1].includes('..')
      && VALID_CHANNEL_SEGMENT_RE.test(parts[1])
    ) {
      return { kind: 'channel_playlists', id };
    }
    return null;
  }
  if (!VALID_ID_RE.test(id)) return null;
  return { kind: src.kind, id };
}

function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return null;
  if (!hasOnlyKeys(cfg, new Set(['chatId', 'folder', 'quality', 'encrypt']))) return null;
  const chatId = String(cfg.chatId ?? '').trim();
  if (!VALID_CHAT_ID_RE.test(chatId)) return null;
  const folder = typeof cfg.folder === 'string' ? cfg.folder.trim() : '';
  const quality = Number(cfg.quality);
  if (!ALLOWED_QUALITIES.includes(quality)) return null;
  return {
    chatId,
    folder,
    quality,
    encrypt: Boolean(cfg.encrypt),
  };
}

function validatePrefs(prefs) {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return null;
  if (!hasOnlyKeys(prefs, new Set([
    'chatId',
    'quality',
    'encrypt',
    'customVideoFolder',
    'customPlaylistFolder',
    'tempDir',
    'dedupeAcrossPlaylists',
  ]))) {
    return null;
  }
  const chatId = prefs.chatId == null || prefs.chatId === '' ? null : String(prefs.chatId).trim();
  if (chatId !== null && !VALID_CHAT_ID_RE.test(chatId)) return null;
  const quality = Number(prefs.quality);
  if (!ALLOWED_QUALITIES.includes(quality)) return null;
  return {
    chatId,
    quality,
    encrypt: Boolean(prefs.encrypt),
    customVideoFolder: typeof prefs.customVideoFolder === 'string' ? prefs.customVideoFolder.trim() || null : null,
    customPlaylistFolder: typeof prefs.customPlaylistFolder === 'string' ? prefs.customPlaylistFolder.trim() || null : null,
    tempDir: typeof prefs.tempDir === 'string' ? prefs.tempDir.trim() || null : null,
    dedupeAcrossPlaylists: prefs.dedupeAcrossPlaylists === undefined ? true : Boolean(prefs.dedupeAcrossPlaylists),
  };
}

function validateCommand(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = raw.type;
  const allowedKeys = ALLOWED_KEYS_BY_TYPE[type];
  if (!allowedKeys || !hasOnlyKeys(raw, allowedKeys)) return null;

  switch (type) {
    case 'inspect': {
      const source = validateSource(raw.source, null, { allowChannel: true });
      if (!source) return null;
      const cmd = { type, source };
      if (raw.chatId != null && raw.chatId !== '') {
        const chatId = String(raw.chatId).trim();
        if (!VALID_CHAT_ID_RE.test(chatId)) return null;
        cmd.chatId = chatId;
      }
      if (typeof raw.folder === 'string' && raw.folder.trim()) {
        cmd.folder = raw.folder.trim();
      }
      return cmd;
    }
    case 'savePrefs': {
      const prefs = validatePrefs(raw.prefs);
      return prefs ? { type, prefs } : null;
    }
    case 'savePlaylist': {
      const source = validateSource(raw.source, 'playlist');
      const config = validateConfig(raw.config);
      if (!source || !config) return null;
      const expectedRevision = raw.expectedRevision == null ? undefined : Number(raw.expectedRevision);
      if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || expectedRevision < 0)) {
        return null;
      }
      return {
        type,
        source,
        title: typeof raw.title === 'string' ? raw.title.slice(0, 200) : undefined,
        config,
        expectedRevision,
        confirmChange: raw.confirmChange === true,
      };
    }
    case 'enqueue': {
      const source = validateSource(raw.source);
      const config = validateConfig(raw.config);
      if (!source || !config) return null;
      let selectedIds;
      if (raw.selectedIds !== undefined) {
        if (!Array.isArray(raw.selectedIds) || raw.selectedIds.length > 5000) return null;
        const cleanIds = [];
        for (const id of raw.selectedIds) {
          const s = String(id ?? '').trim();
          if (!s || !VALID_ID_RE.test(s)) return null;
          cleanIds.push(s);
        }
        selectedIds = cleanIds;
      }
      const cmd = {
        type,
        source,
        title: typeof raw.title === 'string' ? raw.title.slice(0, 200) : undefined,
        config,
      };
      if (selectedIds) cmd.selectedIds = selectedIds;
      return cmd;
    }
    case 'enqueueBatch': {
      const config = validateConfig(raw.config);
      if (!config) return null;
      if (!Array.isArray(raw.sources) || raw.sources.length < 1 || raw.sources.length > 100) return null;
      const sources = [];
      for (const rawSrc of raw.sources) {
        const src = validateSource(rawSrc, null, { allowChannel: true });
        if (!src) return null;
        sources.push(src);
      }
      return { type, sources, config };
    }
    case 'removePlaylist':
    case 'refreshPlaylist':
    case 'syncPlaylist': {
      const playlistId = String(raw.playlistId || '').trim();
      return playlistId && VALID_ID_RE.test(playlistId) ? { type, playlistId } : null;
    }
    case 'retry':
    case 'cancel': {
      const jobId = String(raw.jobId || '').trim();
      return jobId ? { type, jobId } : null;
    }
    case 'removeJobs': {
      if (!Array.isArray(raw.jobIds) || raw.jobIds.length < 1 || raw.jobIds.length > 500) return null;
      const jobIds = [];
      for (const rawId of raw.jobIds) {
        const s = String(rawId ?? '').trim();
        if (!s || s.length > 128) return null;
        jobIds.push(s);
      }
      return { type, jobIds };
    }
    case 'removeJobItems': {
      if (!Array.isArray(raw.items) || raw.items.length < 1 || raw.items.length > 500) return null;
      const items = [];
      for (const entry of raw.items) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
        if (!hasOnlyKeys(entry, new Set(['jobId', 'videoId']))) return null;
        const jobId = String(entry.jobId ?? '').trim();
        if (!jobId || jobId.length > 128) return null;
        const videoId = entry.videoId == null || String(entry.videoId).trim() === ''
          ? null
          : String(entry.videoId).trim();
        if (videoId && videoId.length > 128) return null;
        items.push({ jobId, videoId });
      }
      return { type, items };
    }
    case 'clearRecent': {
      return ['errors', 'history', 'all'].includes(raw.scope) ? { type, scope: raw.scope } : null;
    }
    case 'pause':
    case 'resume':
      return { type };
    default:
      return null;
  }
}

/**
 * Wraps snapshot broadcast so events emitted from an expired account session are silently dropped.
 */
function createSessionEmitter({ sessionId, getSessionId, broadcast }) {
  return (snapshot) => {
    if (!sessionId || getSessionId() !== sessionId) return;
    broadcast('youtube:changed', snapshot);
  };
}

/**
 * Registers IPC handlers for YouTube sync exactly once.
 * @param {{
 *   ipcMain: { handle: Function, removeHandler?: Function },
 *   getService: () => object | null,
 *   getSessionId: () => string | null,
 *   broadcast: (channel: string, payload: unknown) => void,
 * }} deps
 */
function registerYoutubeHandlers({ ipcMain, getService, getSessionId }) {
  ipcMain.handle('youtube:snapshot', async () => {
    const svc = getService();
    if (!svc) return null;
    return svc.snapshot();
  });

  ipcMain.handle('youtube:command', async (_evt, payload) => {
    const svc = getService();
    const currentSessionId = getSessionId();
    if (!svc || !currentSessionId) {
      return { ok: false, errorCode: 'NOT_READY' };
    }
    if (!payload || typeof payload !== 'object' || payload.sessionId !== currentSessionId) {
      return { ok: false, errorCode: 'SESSION_CHANGED' };
    }
    const clean = validateCommand(payload);
    if (!clean) {
      return { ok: false, errorCode: 'INVALID_COMMAND' };
    }
    try {
      const result = await svc.dispatch(clean);
      return { ok: true, ...(result || {}) };
    } catch (err) {
      return { ok: false, errorCode: err?.code || 'COMMAND_FAILED' };
    }
  });

  ipcMain.handle('youtube:openDownloadFolder', async (_evt, { jobId } = {}) => {
    const svc = getService();
    let targetDir = svc?.getDownloadFolder?.(jobId || null) || null;
    if (!targetDir) {
      return { ok: false, errorCode: 'NOT_READY' };
    }
    try {
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
    } catch {
      const fallbackDir = svc?.getDownloadFolder?.(null) || null;
      if (!fallbackDir) return { ok: false, errorCode: 'FOLDER_UNAVAILABLE' };
      targetDir = fallbackDir;
      try {
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
      } catch {
        return { ok: false, errorCode: 'FOLDER_UNAVAILABLE' };
      }
    }
    try {
      const { shell } = require('electron');
      await shell.openPath(targetDir);
      return { ok: true, path: targetDir };
    } catch {
      return { ok: false, errorCode: 'OPEN_FAILED' };
    }
  });

  return () => {
    ipcMain.removeHandler?.('youtube:snapshot');
    ipcMain.removeHandler?.('youtube:command');
    ipcMain.removeHandler?.('youtube:openDownloadFolder');
  };
}

module.exports = {
  createSessionEmitter,
  registerYoutubeHandlers,
  validateCommand,
};
