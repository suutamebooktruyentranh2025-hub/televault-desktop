import { FloatingMenu } from './FloatingMenu';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TooltipButton } from './TooltipButton';
import { useI18n } from '../context/I18nContext';
import { FolderSearchToggle } from './FolderSearchToggle';
import { IconClose, IconLabel, IconSearch } from './DriveIcons';
import { TelegramRateLimitBadge } from './TelegramRateLimitBadge';
import { filterSearchHistory } from '../utils/searchHistory';

function VaultSearchForm({
  query,
  foldersOnly,
  searchActive,
  searchHistory = [],
  onRemoveSearchHistory,
  onClearSearchHistory,
  tagFilter = null,
  onSubmit,
  onEdit,
  t,
}) {
  const hint = t(foldersOnly ? 'searchFolderPlaceholder' : 'searchHint');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const containerRef = useRef(null);
  const inputRef = useRef(null);

  const tagNames = tagFilter?.tagNames || [];
  const activeTags = tagFilter?.activeTags || [];
  const filteredHistory = useMemo(
    () => filterSearchHistory(searchHistory, query),
    [searchHistory, query],
  );
  const hasDropdownContent = filteredHistory.length > 0 || tagNames.length > 0;

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [query, dropdownOpen]);

  useEffect(() => {
    if (!dropdownOpen) return undefined;
    function handlePointerDown(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setDropdownOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setDropdownOpen(false);
        inputRef.current?.blur();
      }
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [dropdownOpen]);

  function handleSelectHistory(item) {
    onSubmit(item, foldersOnly);
    setDropdownOpen(false);
    inputRef.current?.blur();
  }

  return (
    <div ref={containerRef} className="relative w-full max-w-[460px] min-w-[200px]">
      <form
        role="search"
        className={`gd-search @container flex h-9 w-full items-center gap-2 rounded-full bg-[var(--gd-surface-container)] px-3.5 transition-shadow ${
          dropdownOpen && hasDropdownContent
            ? 'ring-2 ring-[var(--gd-primary)]/30 shadow-sm'
            : 'focus-within:ring-2 focus-within:ring-[var(--gd-primary)]/30'
        }`}
        onSubmit={(event) => {
          event.preventDefault();
          if (highlightedIndex >= 0 && filteredHistory[highlightedIndex]) {
            handleSelectHistory(filteredHistory[highlightedIndex]);
            return;
          }
          onSubmit(query, foldersOnly);
          setDropdownOpen(false);
        }}
      >
        <input
          ref={inputRef}
          type="search"
          aria-label={hint}
          aria-expanded={dropdownOpen && hasDropdownContent}
          value={query}
          onFocus={() => setDropdownOpen(true)}
          onClick={() => setDropdownOpen(true)}
          onChange={event => {
            onEdit(event.target.value, foldersOnly);
            setDropdownOpen(true);
          }}
          onKeyDown={(event) => {
            if (!filteredHistory.length) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setDropdownOpen(true);
              setHighlightedIndex((prev) => (prev + 1) % filteredHistory.length);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setDropdownOpen(true);
              setHighlightedIndex((prev) => (prev <= 0 ? filteredHistory.length - 1 : prev - 1));
            }
          }}
          placeholder={hint}
          className="min-w-0 flex-1 bg-transparent text-xs text-[var(--gd-text)] outline-none placeholder:text-[var(--gd-text-secondary)]"
        />
        {activeTags.length > 0 && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setDropdownOpen((prev) => !prev)}
            className="shrink-0 rounded-full bg-[var(--gd-primary-light)] px-2 py-0.5 text-[11px] font-semibold text-[var(--gd-primary)] cursor-pointer transition-colors hover:bg-[var(--gd-primary)]/20 whitespace-nowrap"
          >
            {t('searchActiveTagsBadge', { n: activeTags.length })}
          </button>
        )}
        {foldersOnly != null && (
          <FolderSearchToggle
            foldersOnly={foldersOnly}
            onChange={next => {
              if (searchActive && query.trim()) onSubmit(query, next);
              else onEdit(query, next);
            }}
          />
        )}
        <TooltipButton
          type="submit"
          aria-label={t('vaultSearchSubmit')}
          tooltip={t('vaultSearchSubmit')}
          disabled={!query.trim()}
          className="shrink-0 rounded-full p-1 text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] disabled:opacity-50"
        >
          <IconSearch className="h-4 w-4" />
        </TooltipButton>
      </form>

      {dropdownOpen && hasDropdownContent && (
        <FloatingMenu matchWidth className="rounded-2xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xl">
          {tagNames.length > 0 && (
            <div className="border-b border-[var(--gd-border)]/70 px-3 py-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--gd-text-secondary)]">
                  <IconLabel className="h-3.5 w-3.5 text-[var(--gd-primary)]" />
                  <span>{t('searchFilterByTag')}</span>
                </span>
                {activeTags.length > 0 && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => tagFilter?.clearTags?.()}
                    className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer"
                  >
                    {t('clearFilter')}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {tagNames.map((tag) => {
                  const selected = activeTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => tagFilter?.toggleTag?.(tag)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--gd-primary)]/40 bg-[var(--gd-primary-light)] text-[var(--gd-primary)] font-semibold'
                          : 'border-[var(--gd-border)] bg-[var(--gd-surface-container)]/50 text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)]'
                      }`}
                    >
                      <span className="truncate max-w-[140px]">{tag}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {filteredHistory.length > 0 && (
            <div className="py-1.5">
              <div className="flex items-center justify-between px-3.5 pb-1 pt-0.5">
                <span className="text-[11px] font-semibold text-[var(--gd-text-secondary)]">
                  {t('searchHistoryTitle')}
                </span>
                {onClearSearchHistory && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onClearSearchHistory()}
                    className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] transition-colors cursor-pointer"
                  >
                    {t('searchHistoryClear')}
                  </button>
                )}
              </div>
              <ul role="listbox" className="max-h-60 overflow-y-auto">
                {filteredHistory.map((item, idx) => {
                  const highlighted = idx === highlightedIndex;
                  return (
                    <li
                      key={item}
                      role="option"
                      aria-selected={highlighted}
                      className={`group flex items-center gap-2.5 px-3.5 py-1.5 text-xs transition-colors ${
                        highlighted
                          ? 'bg-[var(--gd-primary-light)]/70 text-[var(--gd-primary)]'
                          : 'text-[var(--gd-text)] hover:bg-[var(--gd-hover)]'
                      }`}
                    >
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleSelectHistory(item)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                      >
                        <IconSearch className="h-3.5 w-3.5 shrink-0 text-[var(--gd-text-secondary)]" />
                        <span className="truncate">{item}</span>
                      </button>
                      {onRemoveSearchHistory && (
                        <TooltipButton
                          type="button"
                          tooltip={t('searchHistoryRemove')}
                          aria-label={t('searchHistoryRemove')}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveSearchHistory(item);
                          }}
                          className="shrink-0 rounded-full p-1 text-[var(--gd-text-secondary)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)] transition-opacity cursor-pointer"
                        >
                          <IconClose className="h-3.5 w-3.5" />
                        </TooltipButton>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </FloatingMenu>
      )}
    </div>
  );
}

export function DriveTopBar({
  searchQuery,
  searchFoldersOnly,
  searchActive,
  searchHistory,
  onRemoveSearchHistory,
  onClearSearchHistory,
  tagFilter,
  onSearchSubmit,
  onSearchEdit,
  title,
  icon,
  showSearch = true,
  helpAction,
  leftContent,
  centerContent,
  rightContent,
  selectionBar,
  floodWaitSec = 0,
  updateBadge = null,
}) {
  const { t } = useI18n();

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--gd-border)] bg-[var(--gd-surface)] px-4">
      {selectionBar ? (
        <div className="flex min-w-0 flex-1 items-center justify-between gap-4">
          <div className="min-w-0 flex-1">{selectionBar}</div>
          <div className="shrink-0 flex items-center gap-2">
            {updateBadge}
            <TelegramRateLimitBadge floodWaitSec={floodWaitSec} />
          </div>
        </div>
      ) : (
        <>
          {/* Left Slot: Breadcrumb / Title / Custom */}
          <div
            className={`flex min-w-0 items-center gap-2 ${
              centerContent === undefined && !showSearch ? 'flex-1' : 'shrink-0 max-w-[220px]'
            }`}
          >
            {leftContent ? (
              leftContent
            ) : (
              <div className="flex items-center gap-2.5 min-w-0">
                {icon && <span className="shrink-0 text-[var(--gd-primary)]">{icon}</span>}
                {title && (
                  <h1 className="min-w-0 truncate text-base font-medium text-[var(--gd-text)]">{title}</h1>
                )}
              </div>
            )}
          </div>

          {/* Center Slot: Search or custom */}
          {(centerContent !== undefined || showSearch) && (
            <div className="flex flex-1 items-center justify-center min-w-0 px-2">
              {centerContent !== undefined ? (
                centerContent
              ) : (
                <VaultSearchForm
                  searchActive={searchActive}
                  query={searchQuery}
                  foldersOnly={searchFoldersOnly}
                  searchHistory={searchHistory}
                  onRemoveSearchHistory={onRemoveSearchHistory}
                  onClearSearchHistory={onClearSearchHistory}
                  tagFilter={tagFilter}
                  onSubmit={onSearchSubmit}
                  onEdit={onSearchEdit}
                  t={t}
                />
              )}
            </div>
          )}

          {/* Right Slot: Action buttons (Trùng lặp, List/Grid, Help) */}
          <div className="flex shrink-0 items-center gap-2">
            {updateBadge}
            <TelegramRateLimitBadge floodWaitSec={floodWaitSec} />
            {rightContent}

            {helpAction ? (
              <TooltipButton
                type="button"
                onClick={helpAction}
                tooltip={t('helpButtonTooltip')}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] hover:text-[var(--gd-text)] transition-colors cursor-pointer"
                aria-label={t('helpButtonTooltip')}
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
              </TooltipButton>
            ) : null}
          </div>
        </>
      )}
    </header>
  );
}
