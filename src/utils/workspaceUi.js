export function getSubTabButtonClass(active) {
  return `h-9 px-3.5 rounded-xl border transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap ${
    active
      ? 'bg-[var(--gd-primary-light)] text-[var(--gd-primary)] border-[var(--gd-primary)]/30 font-semibold'
      : 'border-transparent text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-surface-hover)] font-medium'
  }`;
}

export function getActionButtonClass(variant = 'secondary', size = 'md') {
  const height = size === 'sm' ? 'h-8 px-3 rounded-xl text-xs' : 'h-9 px-3.5 rounded-xl text-xs';
  const base = 'inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

  switch (variant) {
    case 'primary':
      return `${height} ${base} bg-[var(--gd-primary)] hover:bg-[var(--gd-primary-hover)] text-white font-semibold shadow-xs`;
    case 'soft-primary':
      return `${height} ${base} bg-[var(--gd-primary-light)] hover:bg-[var(--gd-primary)]/20 text-[var(--gd-primary)] border border-[var(--gd-primary)]/30 font-semibold`;
    case 'danger':
      return `${height} ${base} bg-[color-mix(in_srgb,var(--gd-danger)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--gd-danger)_20%,transparent)] text-[var(--gd-danger)] border border-[color-mix(in_srgb,var(--gd-danger)_28%,transparent)] font-semibold`;
    case 'icon':
      return `${size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-9 w-9 rounded-xl'} inline-flex shrink-0 items-center justify-center border border-[var(--gd-border)] bg-[var(--gd-surface)] text-[var(--gd-text-secondary)] hover:border-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`;
    case 'secondary':
    default:
      return `${height} ${base} border border-[var(--gd-border)] bg-[var(--gd-surface)] hover:bg-[var(--gd-surface-hover)] text-[var(--gd-text)] font-medium`;
  }
}

export function splitFileDisplayPath(fullPath) {
  const text = String(fullPath || '').trim();
  if (!text) return { fileName: '', parentPath: '/' };
  const cleaned = text.replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  if (idx < 0) return { fileName: cleaned, parentPath: '/' };
  return {
    fileName: cleaned.slice(idx + 1),
    parentPath: cleaned.slice(0, idx + 1) || '/',
  };
}
