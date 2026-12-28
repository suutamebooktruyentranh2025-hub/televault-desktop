export function BulkSelectionStrip({
  checked = false,
  onToggleAll,
  toggleAriaLabel,
  summary,
  warning = null,
  actions = null,
  rounded = false,
}) {
  return (
    <div
      className={`flex shrink-0 flex-wrap items-center justify-between gap-2 bg-[var(--gd-primary-light)]/65 px-3.5 py-2 text-xs ${
        rounded
          ? 'rounded-xl border border-[var(--gd-primary)]/25'
          : 'border-b border-[var(--gd-primary)]/25'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
        {typeof onToggleAll === 'function' && (
          <input
            type="checkbox"
            className="gd-row-checkbox"
            aria-label={toggleAriaLabel}
            checked={checked}
            onChange={(e) => onToggleAll(e.target.checked)}
          />
        )}
        <span className="font-semibold text-[var(--gd-primary)] tabular-nums">
          {summary}
        </span>
        {warning && (
          <span className="rounded-md border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-300">
            {warning}
          </span>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}
