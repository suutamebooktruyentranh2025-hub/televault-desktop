export const MENU_INSET = 8;

export function getMenuPosition({ viewport, menu, anchor, x, y, align = 'left', placement = 'bottom', gap = 6 }) {
  const inset = MENU_INSET;
  const clamp = (value, max) => Math.max(inset, Math.min(value, max));
  const start = anchor ? (align === 'right' ? anchor.right - menu.width : anchor.left) : x;
  const left = clamp(start, viewport.width - inset - menu.width);
  const available = viewport.height - 2 * inset;

  if (!anchor) {
    return { left, top: clamp(y, viewport.height - inset - menu.height), maxHeight: available };
  }

  const above = Math.min(available, anchor.top - gap - inset);
  const below = Math.min(available, viewport.height - inset - anchor.bottom - gap);
  const openAbove = placement === 'top'
    ? above >= menu.height || above >= below
    : below < menu.height && above > below;
  const maxHeight = Math.max(0, openAbove ? above : below);
  const height = Math.min(menu.height, maxHeight);
  const top = openAbove ? anchor.top - gap - height : anchor.bottom + gap;
  return { left, top: clamp(top, viewport.height - inset - height), maxHeight };
}
