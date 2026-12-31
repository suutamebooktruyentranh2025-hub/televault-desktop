import { useState, useEffect, useMemo } from 'react';
import { useI18n } from '../../context/I18nContext';
import { formatSize } from '../../utils/format';
import {
  parseChangelogEntry,
  parseInlineBoldSegments,
  filterChangelogItems,
  computeChangelogCounts,
} from '../../utils/updateChangelog';

function renderInlineText(text) {
  const segments = parseInlineBoldSegments(text);
  if (segments.length === 0) return null;
  return segments.map((seg, i) => {
    if (seg.bold) {
      return (
        <strong key={i} className="font-semibold text-[var(--gd-text)]">
          {seg.text}
        </strong>
      );
    }
    if (seg.code) {
      return (
        <code
          key={i}
          className="px-1.5 py-0.5 rounded bg-[var(--gd-surface-elevated)] border border-[var(--gd-border)] font-mono text-[11px] text-[var(--gd-text)]"
        >
          {seg.text}
        </code>
      );
    }
    return <span key={i}>{seg.text}</span>;
  });
}

export function AppUpdateModal({ isOpen, onClose, updateInfo, onSkipVersion }) {
  const { t } = useI18n();
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(null);
  const [downloadedFilePath, setDownloadedFilePath] = useState(null);
  const [installing, setInstalling] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [activeFilter, setActiveFilter] = useState('all');

  const isMac = typeof navigator !== 'undefined' && /Mac|Macintosh/i.test(navigator.userAgent);
  const isBusy = downloading || installing;

  useEffect(() => {
    if (!isOpen) {
      setErrorMessage(null);
      setActiveFilter('all');
      return;
    }
    const unsub = window.televault?.updater?.onDownloadProgress?.((payload) => {
      setDownloadProgress(payload);
    });
    return () => unsub?.();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    function handleKeyDown(e) {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isBusy, onClose]);

  const rawChangelog = updateInfo?.changelog || [];
  const counts = useMemo(() => computeChangelogCounts(rawChangelog), [rawChangelog]);
  const filteredChangelog = useMemo(
    () => filterChangelogItems(rawChangelog, activeFilter),
    [rawChangelog, activeFilter]
  );

  const filterTabs = useMemo(() => {
    const tabs = [{ key: 'all', label: t('updateFilterAll'), count: counts.all }];
    if (counts.new > 0) tabs.push({ key: 'new', label: t('updateTypeNew'), count: counts.new });
    if (counts.improve > 0) tabs.push({ key: 'improve', label: t('updateTypeImprove'), count: counts.improve });
    if (counts.fix > 0) tabs.push({ key: 'fix', label: t('updateTypeFix'), count: counts.fix });
    return tabs;
  }, [counts, t]);

  if (!isOpen || !updateInfo) return null;

  async function handleStartDownload() {
    if (!updateInfo.downloadUrl) return;
    setDownloading(true);
    setErrorMessage(null);
    setDownloadProgress({ percent: 0, downloadedBytes: 0, totalBytes: updateInfo.assetSize || 0 });

    try {
      const res = await window.televault?.updater?.downloadUpdate({
        url: updateInfo.downloadUrl,
        filename: updateInfo.assetName,
      });
      if (res?.ok && res.filePath) {
        setDownloadedFilePath(res.filePath);
      } else {
        setErrorMessage(res?.error || t('updateDownloadFailed'));
      }
    } catch (err) {
      setErrorMessage(String(err?.message || err || t('updateDownloadFailed')));
    } finally {
      setDownloading(false);
    }
  }

  async function handleInstall() {
    if (!downloadedFilePath) return;
    setInstalling(true);
    setErrorMessage(null);
    try {
      const res = await window.televault?.updater?.installUpdate(downloadedFilePath);
      if (!res?.ok && res?.error) {
        setErrorMessage(res.error);
        setInstalling(false);
      }
    } catch (err) {
      setErrorMessage(String(err?.message || err || t('errorGeneric')));
      setInstalling(false);
    }
  }

  function handleSkip() {
    if (updateInfo.latestVersion && onSkipVersion) {
      onSkipVersion(updateInfo.latestVersion);
    }
    onClose();
  }

  const isReadyToInstall = Boolean(downloadedFilePath) && !downloading;
  const showVersionTransition =
    Boolean(updateInfo.currentVersion) && updateInfo.currentVersion !== updateInfo.latestVersion;
  const percent = Math.min(100, Math.max(0, downloadProgress?.percent || 0));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        className="relative w-full max-w-2xl bg-[var(--gd-surface)] border border-[var(--gd-border)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh] animate-in zoom-in-95 duration-200 text-[var(--gd-text)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-modal-title"
      >
        {/* Header */}
        <div className="shrink-0 px-5 sm:px-6 pt-5 pb-4 border-b border-[var(--gd-border)] flex items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-xl border shrink-0 mt-0.5 ${
                isReadyToInstall
                  ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                  : 'bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] border-[var(--gd-primary-soft-border)]'
              }`}
            >
              {isReadyToInstall ? (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
              ) : (
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              )}
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="update-modal-title" className="text-base sm:text-lg font-bold tracking-tight">
                  {t('updateModalTitle')}
                </h2>

                {downloading ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] border-[var(--gd-primary-soft-border)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--gd-primary)] animate-pulse" />
                    <span>{t('updateStatusDownloading')}</span>
                  </span>
                ) : isReadyToInstall ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>{t('updateStatusReady')}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] border-[var(--gd-primary-soft-border)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--gd-primary)]" />
                    <span>{t('updateStatusAvailable')}</span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--gd-text-secondary)]">
                {showVersionTransition ? (
                  <span className="inline-flex items-center gap-1.5 font-mono px-2 py-0.5 rounded-md bg-[var(--gd-surface-elevated)] text-[var(--gd-text)] border border-[var(--gd-border)]">
                    <span>v{updateInfo.currentVersion}</span>
                    <svg className="w-3 h-3 text-[var(--gd-text-secondary)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M5 12h14M12 5l7 7-7 7" />
                    </svg>
                    <span className="font-semibold text-[var(--gd-primary)]">v{updateInfo.latestVersion}</span>
                  </span>
                ) : (
                  <span>{t('updateModalSubtitle', { version: updateInfo.latestVersion })}</span>
                )}

                {updateInfo.assetSize > 0 && (
                  <>
                    <span>•</span>
                    <span className="tabular-nums">{formatSize(updateInfo.assetSize)}</span>
                  </>
                )}

                <span>•</span>
                <span>{isMac ? 'macOS' : 'Windows'}</span>
              </div>
            </div>
          </div>

          {!isBusy && (
            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] transition-colors shrink-0 cursor-pointer"
              aria-label={t('cancel')}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>

        {/* Pinned Status / Progress / Error Banner */}
        {(downloading || isReadyToInstall || errorMessage) && (
          <div className="shrink-0 px-5 sm:px-6 py-3 border-b border-[var(--gd-border)] bg-[var(--gd-bg)] space-y-2">
            {downloading && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="font-medium text-[var(--gd-primary)]">
                    {t('updateDownloading', { percent })}
                  </span>
                  {downloadProgress?.totalBytes > 0 && (
                    <span className="text-[var(--gd-text-secondary)] tabular-nums font-mono">
                      {formatSize(downloadProgress.downloadedBytes)} / {formatSize(downloadProgress.totalBytes)}
                    </span>
                  )}
                </div>
                <div className="h-2 w-full bg-[var(--gd-border)] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[var(--gd-primary)] rounded-full transition-all duration-200 ease-out"
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </div>
            )}

            {isReadyToInstall && (
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span>{t('updateDownloaded')}</span>
              </div>
            )}

            {errorMessage && (
              <div className="p-2.5 bg-[var(--gd-danger-soft)] text-[var(--gd-danger)] border border-[var(--gd-danger-soft-border)] rounded-xl text-xs">
                {errorMessage}
              </div>
            )}
          </div>
        )}

        {/* Changelog Toolbar */}
        <div className="shrink-0 px-5 sm:px-6 py-3 border-b border-[var(--gd-border)] bg-[var(--gd-bg)]/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--gd-text-secondary)]">
              {t('updateChangelogTitle')}
            </h3>
            {rawChangelog.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-md text-xs font-medium bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] tabular-nums">
                {t('updateItemCount', { count: filteredChangelog.length })}
              </span>
            )}
          </div>

          {filterTabs.length > 2 && (
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={t('updateChangelogTitle')}>
              {filterTabs.map((tab) => {
                const isActive = activeFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveFilter(tab.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs border transition-colors cursor-pointer ${
                      isActive
                        ? 'border-[var(--gd-primary-soft-border)] bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] font-semibold'
                        : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Changelog Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4">
          {filteredChangelog.length > 0 ? (
            <div className="space-y-2.5">
              {filteredChangelog.map((item, idx) => {
                const parsed = parseChangelogEntry(item);
                let badgeClass = 'bg-[var(--gd-surface-hover)] text-[var(--gd-text-secondary)] border-[var(--gd-border)]';
                let badgeText = null;

                if (parsed.type === 'new') {
                  badgeClass = 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25';
                  badgeText = t('updateTypeNew');
                } else if (parsed.type === 'fix') {
                  badgeClass = 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/25';
                  badgeText = t('updateTypeFix');
                } else if (parsed.type === 'improve') {
                  badgeClass = 'bg-[var(--gd-primary-soft)] text-[var(--gd-primary)] border-[var(--gd-primary-soft-border)]';
                  badgeText = t('updateTypeImprove');
                }

                return (
                  <div
                    key={`${parsed.type}-${idx}`}
                    className="p-3.5 rounded-xl bg-[var(--gd-bg)] border border-[var(--gd-border)] flex items-start gap-3"
                  >
                    {badgeText ? (
                      <span
                        className={`inline-flex items-center justify-center px-2 py-0.5 text-xs font-semibold rounded-md border shrink-0 mt-0.5 ${badgeClass}`}
                      >
                        {badgeText}
                      </span>
                    ) : (
                      <span
                        className="w-2 h-2 rounded-full bg-[var(--gd-text-secondary)]/50 shrink-0 mt-2 ml-1 mr-1"
                        aria-hidden="true"
                      />
                    )}

                    <div className="min-w-0 text-xs sm:text-[13px] leading-relaxed text-[var(--gd-text)]">
                      {parsed.title && (
                        <>
                          <span className="font-semibold text-[var(--gd-text)]">{parsed.title}</span>
                          {parsed.body ? ': ' : ''}
                        </>
                      )}
                      {parsed.body && (
                        <span className="text-[var(--gd-text-secondary)]">
                          {renderInlineText(parsed.body)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-xs text-[var(--gd-text-secondary)] whitespace-pre-line bg-[var(--gd-bg)] p-3.5 rounded-xl border border-[var(--gd-border)] leading-relaxed">
              {updateInfo.releaseNotes || t('updateAvailable', { version: updateInfo.latestVersion })}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 px-5 sm:px-6 py-3.5 border-t border-[var(--gd-border)] bg-[var(--gd-bg)] flex flex-wrap items-center justify-between gap-3">
          <div>
            {!downloading && !downloadedFilePath && (
              <button
                type="button"
                onClick={handleSkip}
                className="text-xs font-medium text-[var(--gd-text-secondary)] hover:text-[var(--gd-danger)] transition-colors cursor-pointer"
              >
                {t('updateModalSkipVersion')}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {!isBusy && (
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-[var(--gd-text)] bg-[var(--gd-surface-hover)] hover:bg-[var(--gd-border)]/60 rounded-xl transition-colors cursor-pointer"
              >
                {t('updateModalRemindLater')}
              </button>
            )}

            {downloadedFilePath ? (
              <button
                type="button"
                onClick={handleInstall}
                disabled={installing}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                {installing ? (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                ) : (
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
                <span>{isMac ? t('updateInstallMac') : t('updateInstallWin')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartDownload}
                disabled={downloading || !updateInfo.downloadUrl}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[var(--gd-primary)] hover:bg-[var(--gd-primary-hover)] rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                {downloading ? (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                ) : (
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                )}
                <span>{t('updateDownload')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
