import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function FloatingTooltip({ id, label, anchor, className }) {
  const tooltipRef = useRef(null);

  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    const { width, height } = tooltip.getBoundingClientRect();
    const center = anchor.left + anchor.width / 2;
    const left = Math.max(8, Math.min(center - width / 2, window.innerWidth - width - 8));
    const below = anchor.bottom + height + 14 <= window.innerHeight || anchor.top < height + 14;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${below ? anchor.bottom + 6 : anchor.top - height - 6}px`;
    tooltip.style.setProperty('--tooltip-arrow', `${Math.max(8, Math.min(center - left, width - 8))}px`);
    tooltip.dataset.side = below ? 'below' : 'above';
  }, [anchor]);

  return createPortal(
    <div
      id={id}
      ref={tooltipRef}
      role="tooltip"
      className={`group/tip pointer-events-none fixed z-60 w-max max-w-[min(260px,calc(100vw-16px))] whitespace-normal wrap-anywhere rounded-md border border-white/10 bg-zinc-900/95 px-3 py-1.5 text-left text-xs font-medium leading-snug text-white shadow-lg backdrop-blur-xs motion-safe:animate-[gd-fade-in_150ms_ease-out] dark:bg-zinc-800/95 ${className}`}
    >
      <span aria-hidden="true" className="absolute left-[var(--tooltip-arrow)] h-2 w-2 -translate-x-1/2 rotate-45 border-white/10 bg-zinc-900/95 group-data-[side=below]/tip:-top-1 group-data-[side=below]/tip:border-t group-data-[side=below]/tip:border-l group-data-[side=above]/tip:-bottom-1 group-data-[side=above]/tip:border-r group-data-[side=above]/tip:border-b dark:bg-zinc-800/95" />
      <span className="relative">{label}</span>
    </div>,
    document.body,
  );
}

export function TooltipButton({ tooltip, tooltipClassName = '', tooltipWhenTruncated = false, 'aria-label': ariaLabel, onClick, type = 'button', ...buttonProps }) {
  const id = useId();
  const [anchor, setAnchor] = useState(null);
  const hoverTimerRef = useRef(null);

  const clearHoverTimer = () => {
    if (hoverTimerRef.current != null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  useEffect(() => () => clearHoverTimer(), []);

  useEffect(() => {
    const cancelOnScroll = () => {
      clearHoverTimer();
      setAnchor(null);
    };
    window.addEventListener('scroll', cancelOnScroll, true);
    return () => window.removeEventListener('scroll', cancelOnScroll, true);
  }, []);

  useEffect(() => {
    if (!anchor) return;
    const hide = () => {
      clearHoverTimer();
      setAnchor(null);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') hide();
    };
    window.addEventListener('resize', hide);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', hide);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [anchor]);

  const name = ariaLabel || tooltip;
  const showTooltip = (button) => {
    if (!button || !tooltip) return;
    if (!tooltipWhenTruncated || button.scrollWidth > button.clientWidth) {
      setAnchor(button.getBoundingClientRect());
    }
  };

  const scheduleHoverTooltip = (button) => {
    clearHoverTimer();
    if (!tooltip || !button) return;
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      if (button.isConnected) showTooltip(button);
    }, 120);
  };

  return (
    <>
      <button
        {...buttonProps}
        type={type}
        title=""
        aria-label={name}
        aria-describedby={anchor && tooltip && tooltip !== name ? id : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType !== 'touch') scheduleHoverTooltip(event.currentTarget);
        }}
        onPointerLeave={() => {
          clearHoverTimer();
          setAnchor(null);
        }}
        onFocus={(event) => {
          clearHoverTimer();
          if (event.currentTarget.matches(':focus-visible')) showTooltip(event.currentTarget);
        }}
        onBlur={() => {
          clearHoverTimer();
          setAnchor(null);
        }}
        onClick={(event) => {
          clearHoverTimer();
          setAnchor(null);
          onClick?.(event);
        }}
      />
      {anchor && tooltip && <FloatingTooltip id={id} label={tooltip} anchor={anchor} className={tooltipClassName} />}
    </>
  );
}
