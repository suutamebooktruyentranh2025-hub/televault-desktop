import { useEffect, useState } from 'react';
import { useI18n } from '../../context/I18nContext';
import { SettingsToggle } from '../gdrive/components/GDriveSharedSettings';
import { IconClose, IconFolder } from '../../components/DriveIcons';
import { TooltipButton } from '../../components/TooltipButton';
import { SettingsSelect } from '../../components/SettingsSelect';
import { normalizeFolder } from './model.js';

const QUALITIES = [1080, 720, 480, 360];

/**
 * Slide-over settings drawer for YouTube sync defaults, matching GDriveSettingsDrawer.
 */
export function YoutubeSettingsDrawer({
  isOpen,
  onClose,
  initialConfig,
  vaultOptions = [],
  toolsStatus = null,
  onSave,
}) {
  const { t } = useI18n();
  const [chatId, setChatId] = useState('');
  const [customVideoFolder, setCustomVideoFolder] = useState('');
  const [customPlaylistFolder, setCustomPlaylistFolder] = useState('');
  const [tempDir, setTempDir] = useState('');
  const [quality, setQuality] = useState(1080);
  const [encrypt, setEncrypt] = useState(false);
  const [dedupeAcrossPlaylists, setDedupeAcrossPlaylists] = useState(true);
  const [folderError, setFolderError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setChatId(String(initialConfig?.chatId ?? vaultOptions[0]?.chatId ?? ''));
    setCustomVideoFolder(String(initialConfig?.customVideoFolder || ''));
    setCustomPlaylistFolder(String(initialConfig?.customPlaylistFolder || ''));
    setTempDir(String(initialConfig?.tempDir || ''));
    setQuality(QUALITIES.includes(Number(initialConfig?.quality)) ? Number(initialConfig.quality) : 1080);
    setEncrypt(Boolean(initialConfig?.encrypt));
    setDedupeAcrossPlaylists(initialConfig?.dedupeAcrossPlaylists !== false);
    setFolderError(null);
    setSaving(false);
  }, [isOpen, initialConfig, vaultOptions]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !saving) onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, saving, onClose]);

  if (!isOpen) return null;

  const toolsOk = toolsStatus ? Boolean(toolsStatus.ok) : true;

  async function handlePickTempDir() {
    const res = await window.televault?.shell?.pickDirectory?.();
    if (res?.ok && res.path) {
      setTempDir(res.path);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFolderError(null);
    try {
      const cleanVideoFolder = customVideoFolder.trim() ? normalizeFolder(customVideoFolder) : null;
      const cleanPlaylistFolder = customPlaylistFolder.trim() ? normalizeFolder(customPlaylistFolder) : null;
      const cleanTempDir = tempDir.trim() || null;
      setSaving(true);
      const ok = await onSave?.({
        chatId: chatId || null,
        quality: Number(quality),
        encrypt: Boolean(encrypt),
        customVideoFolder: cleanVideoFolder,
        customPlaylistFolder: cleanPlaylistFolder,
        tempDir: cleanTempDir,
        dedupeAcrossPlaylists: Boolean(dedupeAcrossPlaylists),
      });
      if (ok !== false) onClose?.();
    } catch {
      setFolderError(t('ytErrorInvalidFolder'));
    } finally {
      setSaving(false);
    }
  }

  const vaultSelectOptions = vaultOptions.length > 0
    ? vaultOptions.map((v) => ({ value: String(v.chatId), label: v.title }))
    : [{ value: '', label: t('ytNoWritableVault') }];

  const qualityOptions = QUALITIES.map((q) => ({ value: String(q), label: `${q}p` }));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose?.();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t('ytSettingsDrawerTooltip')}
    >
      <div className="flex h-full w-full max-w-md flex-col overflow-hidden border-l border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--gd-border)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-[var(--gd-text)]">
              {t('ytConfigPrefsTitle')}
            </h2>
            <p className="mt-0.5 truncate text-xs text-[var(--gd-text-secondary)]">
              {t('ytSettingsDrawerSubtitle')}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label={t('cancel')}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-[var(--gd-text)] disabled:opacity-50"
          >
            <IconClose className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form id="yt-settings-drawer-form" onSubmit={handleSubmit} className="flex-1 min-h-0 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[var(--gd-text)]">
              {t('ytTargetVaultLabel')}
            </label>
            <SettingsSelect
              value={chatId}
              onChange={(val) => setChatId(String(val))}
              options={vaultSelectOptions}
              ariaLabel={t('ytTargetVaultLabel')}
              className="w-full"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="yt-cfg-video-folder" className="block text-xs font-semibold text-[var(--gd-text)]">
              {t('ytCustomVideoFolderLabel')}
            </label>
            <input
              id="yt-cfg-video-folder"
              type="text"
              value={customVideoFolder}
              onChange={(e) => {
                setCustomVideoFolder(e.target.value);
                setFolderError(null);
              }}
              placeholder="/YouTube/Single Videos/"
              className="h-9 w-full rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)]/60 outline-none focus:border-[var(--gd-primary)] focus:ring-2 focus:ring-[var(--gd-primary)]/20"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="yt-cfg-playlist-folder" className="block text-xs font-semibold text-[var(--gd-text)]">
              {t('ytCustomPlaylistFolderLabel')}
            </label>
            <input
              id="yt-cfg-playlist-folder"
              type="text"
              value={customPlaylistFolder}
              onChange={(e) => {
                setCustomPlaylistFolder(e.target.value);
                setFolderError(null);
              }}
              placeholder="/YouTube/"
              className="h-9 w-full rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)]/60 outline-none focus:border-[var(--gd-primary)] focus:ring-2 focus:ring-[var(--gd-primary)]/20"
            />
          </div>

          {folderError && (
            <p className="text-xs font-medium text-[var(--gd-danger)]">{folderError}</p>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[var(--gd-text)]">
              {t('ytMaxQualityLabel')}
            </label>
            <SettingsSelect
              value={String(quality)}
              onChange={(val) => setQuality(Number(val))}
              options={qualityOptions}
              ariaLabel={t('ytMaxQualityLabel')}
              className="w-full"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="yt-cfg-temp-dir" className="block text-xs font-semibold text-[var(--gd-text)]">
              {t('ytTempDirLabel')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="yt-cfg-temp-dir"
                type="text"
                value={tempDir}
                onChange={(e) => setTempDir(e.target.value)}
                placeholder={t('ytTempDirPlaceholder')}
                className="h-9 min-w-0 flex-1 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-bg)] px-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)]/60 outline-none focus:border-[var(--gd-primary)] focus:ring-2 focus:ring-[var(--gd-primary)]/20"
              />
              {tempDir.trim() && (
                <TooltipButton
                  type="button"
                  onClick={() => setTempDir('')}
                  tooltip={t('ytTempDirReset')}
                  aria-label={t('ytTempDirReset')}
                  className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text-secondary)] transition-colors hover:bg-[var(--gd-surface-hover)] hover:text-red-500"
                >
                  <IconClose className="h-4 w-4" />
                </TooltipButton>
              )}
              <TooltipButton
                type="button"
                onClick={handlePickTempDir}
                tooltip={t('gdriveBtnChooseFolder')}
                aria-label={t('gdriveBtnChooseFolder')}
                className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)]"
              >
                <IconFolder className="h-4 w-4" />
              </TooltipButton>
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--gd-text-secondary)]">
              {t('ytTempDirHint')}
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/65 p-3.5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--gd-text)]">{t('ytEncryptLabel')}</div>
            </div>
            <SettingsToggle
              checked={encrypt}
              onChange={setEncrypt}
              label={t('ytEncryptLabel')}
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/65 p-3.5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--gd-text)]">{t('ytDedupeAcrossPlaylistsLabel')}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--gd-text-secondary)]">
                {t('ytDedupeAcrossPlaylistsHint')}
              </p>
            </div>
            <SettingsToggle
              checked={dedupeAcrossPlaylists}
              onChange={setDedupeAcrossPlaylists}
              label={t('ytDedupeAcrossPlaylistsLabel')}
            />
          </div>

          <div className="rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)]/50 p-3 space-y-1">
            <div className="text-xs font-semibold text-[var(--gd-text)]">{t('ytToolsStatusLabel')}</div>
            <div className="flex items-center gap-2 text-xs text-[var(--gd-text-secondary)]">
              <span className={`h-2 w-2 shrink-0 rounded-full ${toolsOk ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span>{t(toolsOk ? 'ytToolsReadyLabel' : 'ytToolsMissingShort')}</span>
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--gd-border)] px-5 py-3.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-9 cursor-pointer rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] px-4 text-xs font-medium text-[var(--gd-text)] transition-colors hover:bg-[var(--gd-surface-hover)] disabled:opacity-50"
          >
            {t('cancel')}
          </button>
          <button
            type="submit"
            form="yt-settings-drawer-form"
            disabled={saving}
            className="h-9 cursor-pointer rounded-xl bg-[var(--gd-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--gd-primary-hover)] disabled:opacity-50"
          >
            {t('ytSaveConfig')}
          </button>
        </div>
      </div>
    </div>
  );
}
