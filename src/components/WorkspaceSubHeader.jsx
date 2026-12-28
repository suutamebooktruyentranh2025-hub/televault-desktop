export function WorkspaceSubHeader({ children, className = '' }) {
  return (
    <div
      className={`flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[var(--gd-border)] bg-[var(--gd-surface)] px-4 py-2.5 ${className}`}
    >
      {children}
    </div>
  );
}
