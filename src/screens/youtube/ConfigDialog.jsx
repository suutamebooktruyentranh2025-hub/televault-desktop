import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../context/I18nContext';
import { TooltipButton } from '../../components/TooltipButton';
import { canonical, normalizeFolder } from './model.js';

const QUALITIES = [1080, 720, 480, 360];

/**
 * Shared configuration modal for both Quick Sync defaults (mode='prefs')
 * and saved Playlist settings (mode='playlist'), showing old vs new destination
 * when editing an existing playlist.
 */
export function ConfigDialog({
  isOpen,
  mode = 'prefs',
  playlistId = null,
  title,
  initialConfig,
  originalConfig = null,
  vaultOptions = [],
  onClose,
  onSave,
  onNotify = null,
}) {
  const { t } = useI18n();
  const [chatId, setChatId] = useState('');
  const [folder, setFolder] = useState('');
  const [customVideoFolder, setCustomVideoFolder] = useState('');
  const [customPlaylistFolder, setCustomPlaylistFolder] = useState('');
  const [quality, setQuality] = useState(1080);
  const [encrypt, setEncrypt] = useState(false);
  const [folderError, setFolderError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setChatId(String(initialConfig?.chatId ?? vaultOptions[0]?.chatId ?? ''));
    setFolder(String(initialConfig?.folder || ''));
    setCustomVideoFolder(String(initialConfig?.customVideoFolder || ''));
    setCustomPlaylistFolder(String(initialConfig?.customPlaylistFolder || ''));
    setQuality(QUALITIES.includes(Number(initialConfig?.quality)) ? Number(initialConfig.quality) : 1080);
    setEncrypt(Boolean(initialConfig?.encrypt));
    setFolderError(null);
    setSaving(false);
    setCopied(false);
  }, [isOpen, initialConfig, vaultOptions]);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !saving) onClose?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, saving, onClose]);

  if (!isOpen) return null;

  const isPlaylistMode = mode === 'playlist';
  let playlistUrl = '';
  if (isPlaylistMode && playlistId) {
    try {
      playlistUrl = canonical({ kind: 'playlist', id: playlistId });
    } catch {
      playlistUrl = '';
    }
  }

  async function handleCopyUrl() {
    if (!playlistUrl) return;
    try {
      await navigator.clipboard?.writeText(playlistUrl);
      setCopied(true);
      onNotify?.(t('ytCopiedLinkLabel'));
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }
  let normalizedFolderPreview = folder;
  let destinationChanged = false;
  if (isPlaylistMode && originalConfig) {
    try {
      normalizedFolderPreview = folder.trim() ? normalizeFolder(folder) : originalConfig.folder;
    } catch {
      normalizedFolderPreview = folder;
    }
    destinationChanged =
      String(originalConfig.chatId) !== String(chatId) ||
      String(originalConfig.folder) !== String(normalizedFolderPreview);
  }

  const vaultLabel = (id) => {
    const found = vaultOptions.find((v) => String(v.chatId) === String(id));
    return found ? found.title : String(id || '');
  };

  async function handleSubmit(e) {
    e.preventDefault();
    setFolderError(null);
    try {
      if (isPlaylistMode) {
        const cleanFolder = normalizeFolder(folder);
        setSaving(true);
        const ok = await onSave?.({
          chatId,
          folder: cleanFolder,
          quality: Number(quality),
          encrypt: Boolean(encrypt),
          destinationChanged,
        });
        if (ok !== false) onClose?.();
      } else {
        const cleanVideoFolder = customVideoFolder.trim() ? normalizeFolder(customVideoFolder) : null;
        const cleanPlaylistFolder = customPlaylistFolder.trim() ? normalizeFolder(customPlaylistFolder) : null;
        setSaving(true);
        const ok = await onSave?.({
          chatId: chatId || null,
          quality: Number(quality),
          encrypt: Boolean(encrypt),
          customVideoFolder: cleanVideoFolder,
          customPlaylistFolder: cleanPlaylistFolder,
        });
        if (ok !== false) onClose?.();
      }
    } catch {
      setFolderError(t('ytErrorInvalidFolder'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-[460px] max-h-[67vh] overflow-y-auto rounded-2xl border border-[var(--gd-border)] bg-[var(--gd-surface)] p-6 text-[var(--gd-text)] shadow-xl"
      >
        <h3 className="text-base font-semibold text-[var(--gd-text)]">
          {title || (isPlaylistMode ? t('ytConfigPlaylistTitle') : t('ytConfigPrefsTitle'))}
        </h3>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {isPlaylistMode && playlistUrl && (
            <div className="space-y-1.5">
              <label htmlFor="yt-playlist-url-readonly" className="block text-[13px] font-medium text-[var(--gd-text-secondary)]">
                {t('ytPlaylistUrlLabel')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="yt-playlist-url-readonly"
                  type="text"
                  readOnly
                  value={playlistUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="h-9 min-w-0 flex-1 select-all rounded-[10px] border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/70 px-3 text-xs text-[var(--gd-text-secondary)] outline-none"
                />
                <TooltipButton
                  type="button"
                  onClick={handleCopyUrl}
                  tooltip={t(copied ? 'ytCopiedLinkLabel' : 'ytCopyLinkAction')}
                  aria-label={t(copied ? 'ytCopiedLinkLabel' : 'ytCopyLinkAction')}
                  className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)]"
                >
                  {copied ? (
                    <svg className="h-4 w-4 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
                    </svg>
                  )}
                </TooltipButton>
              </div>
            </div>
          )}

          <label className="block text-[13px] font-medium text-[var(--gd-text-secondary)]">
            {t('ytTargetVaultLabel')}
            <select
              value={chatId}
              onChange={(e) => setChatId(e.target.value)}
              required={isPlaylistMode}
              className="mt-1.5 h-9 w-full rounded-[10px] border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)]"
            >
              {vaultOptions.length === 0 && (
                <option value="">{t('ytNoWritableVault')}</option>
              )}
              {vaultOptions.map((v) => (
                <option key={String(v.chatId)} value={String(v.chatId)}>
                  {v.title}
                </option>
              ))}
            </select>
          </label>

          {isPlaylistMode ? (
            <label className="block text-[13px] font-medium text-[var(--gd-text-secondary)]">
              {t('ytTargetFolderLabel')}
              <input
                type="text"
                value={folder}
                onChange={(e) => {
                  setFolder(e.target.value);
                  setFolderError(null);
                }}
                required
                placeholder="/YouTube/Playlist/"
                className="mt-1.5 h-9 w-full rounded-[10px] border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)]"
              />
            </label>
          ) : (
            <>
              <label className="block text-[13px] font-medium text-[var(--gd-text-secondary)]">
                {t('ytCustomVideoFolderLabel')}
                <input
                  type="text"
                  value={customVideoFolder}
                  onChange={(e) => {
                    setCustomVideoFolder(e.target.value);
                    setFolderError(null);
                  }}
                  placeholder="/YouTube/Single Videos/"
                  className="mt-1.5 h-9 w-full rounded-[10px] border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)]"
                />
              </label>
              <label className="block text-[13px] font-medium text-[var(--gd-text-secondary)]">
                {t('ytCustomPlaylistFolderLabel')}
                <input
                  type="text"
                  value={customPlaylistFolder}
                  onChange={(e) => {
                    setCustomPlaylistFolder(e.target.value);
                    setFolderError(null);
                  }}
                  placeholder="/YouTube/"
                  className="mt-1.5 h-9 w-full rounded-[10px] border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)]"
                />
              </label>
            </>
          )}

          {folderError && (
            <p className="text-xs text-[var(--gd-danger)]">{folderError}</p>
          )}

          {destinationChanged && originalConfig && (
            <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-hover)] p-3 text-xs space-y-1">
              <div className="font-medium text-[var(--gd-text)]">{t('ytDestinationChangePreview')}</div>
              <div className="text-[var(--gd-text-secondary)] break-all">
                {t('ytDestinationOld')}: {vaultLabel(originalConfig.chatId)} · {originalConfig.folder}
              </div>
              <div className="text-[var(--gd-primary)] break-all">
                {t('ytDestinationNew')}: {vaultLabel(chatId)} · {normalizedFolderPreview}
              </div>
            </div>
          )}

          <label className="block text-[13px] font-medium text-[var(--gd-text-secondary)]">
            {t('ytMaxQualityLabel')}
            <select
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="mt-1.5 h-9 w-full rounded-[10px] border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-sm text-[var(--gd-text)] outline-none focus:border-[var(--gd-primary)]"
            >
              {QUALITIES.map((q) => (
                <option key={q} value={q}>
                  {q}p
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2.5 text-sm text-[var(--gd-text)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={encrypt}
              onChange={(e) => setEncrypt(e.target.checked)}
              className="h-4 w-4 accent-[var(--gd-primary)]"
            />
            <span>{t('ytEncryptLabel')}</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-9 cursor-pointer rounded-[10px] border border-[var(--gd-border)] bg-[var(--gd-surface)] px-4 text-sm font-medium text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] disabled:opacity-50"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || (isPlaylistMode && !chatId)}
              className="h-9 cursor-pointer rounded-[10px] bg-[var(--gd-primary)] px-4 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {t('ytSaveConfig')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
