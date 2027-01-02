/**
 * @typedef {{ kind: 'video' | 'playlist', id: string }} YoutubeSource
 * @typedef {{ kind: 'video' | 'playlist' | 'mixed', videoId?: string, playlistId?: string }} InspectedSourceUrl
 * @typedef {{ chatId: string, folder: string, quality: 360 | 480 | 720 | 1080, encrypt: boolean }} YoutubeConfig
 * @typedef {{ id: string, title: string, availability?: string, durationSec?: number | null, isLive?: boolean, thumbnailUrl?: string | null, qualitySizeBytes?: Record<number, number> | null }} YoutubeVideo
 * @typedef {'scan' | 'download' | 'merge' | 'encrypt' | 'upload' | 'verify'} YoutubeItemStage
 * @typedef {'pending' | 'saved' | 'skipped' | 'failed'} YoutubeItemOutcome
 * @typedef {{
 *   videoId: string,
 *   title: string,
 *   stage: YoutubeItemStage,
 *   outcome: YoutubeItemOutcome,
 *   errorCode?: string | null,
 *   destPath?: string | null,
 *   bytes?: number,
 *   totalBytes?: number | null,
 * }} YoutubeJobItem
 * @typedef {'queued' | 'scanning' | 'running' | 'pausing' | 'paused' | 'interrupted' | 'blocked' | 'completed' | 'partial' | 'failed' | 'cancelled'} YoutubeJobStatus
 * @typedef {{
 *   id: string,
 *   title: string,
 *   config: YoutubeConfig,
 *   revision: number,
 *   synced: number,
 *   total: number | null,
 *   lastSyncAt: string | null,
 *   status: YoutubeJobStatus | 'idle' | 'never_synced',
 *   knownVideoIds?: string[],
 * }} YoutubePlaylist
 * @typedef {{
 *   id: string,
 *   source: YoutubeSource,
 *   title?: string,
 *   config: YoutubeConfig,
 *   status: YoutubeJobStatus,
 *   items: YoutubeJobItem[],
 *   failedIds: string[],
 *   retryAllowed?: boolean,
 *   createdAt: string,
 *   endedAt?: string | null,
 *   errorCode?: string | null,
 *   total?: number | null,
 * }} YoutubeJob
 * @typedef {{
 *   videoId: string,
 *   stage: YoutubeItemStage,
 *   bytes: number,
 *   totalBytes: number | null,
 *   speedBps: number,
 *   etaSec: number | null,
 * }} YoutubeProgress
 * @typedef {{
 *   chatId: string | null,
 *   quality: 360 | 480 | 720 | 1080,
 *   encrypt: boolean,
 *   customVideoFolder: string | null,
 *   customPlaylistFolder: string | null,
 * }} YoutubePrefs
 * @typedef {{
 *   ok: boolean,
 *   errorCode?: string | null,
 *   versions?: { downloader?: string | null, ffmpeg?: string | null, runtime?: string | null },
 * }} YoutubeToolsStatus
 * @typedef {{
 *   sessionId: string,
 *   revision: number,
 *   paused: boolean,
 *   toolsStatus: YoutubeToolsStatus,
 *   prefs: YoutubePrefs,
 *   playlists: YoutubePlaylist[],
 *   active: YoutubeJob | null,
 *   queued: YoutubeJob[],
 *   recent: YoutubeJob[],
 *   progress: YoutubeProgress | null,
 * }} YoutubeSnapshot
 */

const ALLOWED_QUALITIES = Object.freeze([360, 480, 720, 1080]);
const DEFAULT_QUALITY = 1080;

module.exports = {
  ALLOWED_QUALITIES,
  DEFAULT_QUALITY,
};
