import { useLayoutEffect, useRef } from 'react';
import { getMenuPosition, MENU_INSET } from '../utils/menuPosition';

// Chromium's top layer escapes overflow containers while preserving DOM containment
// for existing click-outside handlers, inherited theme variables and keyboard events.
export function FloatingMenu({
  anchor, x, y, align, placement, gap, matchWidth = false, minWidth = 0,
  maxWidth = Infinity, maxHeight = Infinity, ...props
}) {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const panel = ref.current;
    const trigger = anchor ?? (x == null ? panel.parentElement : null);
    panel.showPopover();

    function position() {
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const rect = trigger?.getBoundingClientRect();
      const limit = Math.min(maxWidth, viewport.width - 2 * MENU_INSET);
      const style = panel.style;
      style.maxWidth = limit + 'px';
      style.minWidth = Math.min(limit, minWidth === 'trigger' ? rect.width : minWidth) + 'px';
      if (matchWidth) style.width = Math.min(limit, rect.width) + 'px';

      const menu = panel.getBoundingClientRect();
      // Include scrollable content when re-evaluating a previously constrained panel.
      const height = Math.min(maxHeight, menu.height + panel.scrollHeight - panel.clientHeight);
      const pos = getMenuPosition({
        viewport, menu: { width: menu.width, height }, anchor: rect, x, y, align, placement, gap,
      });
      style.maxHeight = Math.min(maxHeight, pos.maxHeight) + 'px';
      style.left = pos.left + 'px';
      style.top = pos.top + 'px';
    }

    function onScroll(event) {
      if (!panel.contains(event.target)) position();
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    if (trigger) observer.observe(trigger);
    window.addEventListener('resize', position);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', onScroll, true);
      panel.hidePopover();
    };
  }, [anchor, x, y, align, placement, gap, matchWidth, minWidth, maxWidth, maxHeight]);

  return (
    <div
      {...props}
      ref={ref}
      popover="manual"
      style={{ position: 'fixed', inset: 'auto', margin: 0, overflow: 'auto', overflowWrap: 'anywhere', color: 'inherit' }}
    />
  );
}
