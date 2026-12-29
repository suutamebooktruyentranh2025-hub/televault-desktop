import React from 'react';
import { IconSearch } from './DriveIcons';

const BADGE_TONE_CLASSES = {
  amber: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  red: 'bg-red-500/15 text-red-600 dark:text-red-400',
  emerald: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
};

/**
 * Shared Activity Workspace Card used by both Google Drive Activity and TransferScreen
 * so sub-tabs, bulk selection bar, search/filter bar, and card chrome are 100% identical.
 */
export function ActivityWorkspaceCard({
  tabs = [],
  activeTab,
  onSelectTab,
  headerRight = null,
  selectionBar = null,
  searchValue = '',
  onSearchChange,
  searchPlaceholder = '',
  filterNode = null,
  children,
}) {
  return (
    <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-[var(--gd-border)] bg-[var(--gd-surface)] shadow-xs overflow-hidden">
      {/* Header: Sub-tabs + Global Actions */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-[var(--gd-surface)] px-3.5 py-2 border-b border-[var(--gd-border)] text-xs">
        <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap" role="tablist">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key;
            const badgeClass = BADGE_TONE_CLASSES[tab.badgeTone] || BADGE_TONE_CLASSES.amber;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.key)}
                className={`h-8 px-3 rounded-lg border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30 font-semibold'
                    : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className={`px-1.5 py-0.5 rounded-full text-xs font-semibold tabular-nums ${badgeClass}`}>
                    {tab.count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {headerRight && (
          <div className="flex flex-wrap items-center gap-2">
            {headerRight}
          </div>
        )}
      </div>

      {/* Contextual Second Bar: Bulk Selection OR Search + Filter */}
      {selectionBar ? (
        selectionBar
      ) : (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 bg-[var(--gd-surface-elevated)]/65 px-3.5 py-2 border-b border-[var(--gd-border)]/70 text-xs">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--gd-text-secondary)]" />
            <input
              type="search"
              value={searchValue}
              onChange={(e) => onSearchChange?.(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="h-8 w-full rounded-lg border border-[var(--gd-border)] bg-[var(--gd-surface)] pl-8 pr-3 text-xs text-[var(--gd-text)] placeholder:text-[var(--gd-text-secondary)] outline-none focus:border-[var(--gd-primary)] focus:ring-2 focus:ring-[var(--gd-primary)]/20"
            />
          </div>
          {filterNode}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {children}
      </div>
    </div>
  );
}
