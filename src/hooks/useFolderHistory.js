import { useLayoutEffect, useRef } from 'react';
import { createNavigationDispatcher, createSideButtonHandler, navigationDirection } from '../utils/folderNavigation';

export function useFolderHistory({ history, active, entry, restore }) {
  const restoreRef = useRef(restore);
  useLayoutEffect(() => {
    restoreRef.current = restore;
    if (active && history) history.visit(entry);
  });

  useLayoutEffect(() => {
    if (!active || !history) return;
    const move = createNavigationDispatcher(direction => {
      if (document.querySelector('[aria-modal="true"], dialog[open], .fixed.inset-0:not(.pointer-events-none)')) return;
      const destination = history.move(direction);
      if (destination) restoreRef.current(destination);
    });
    const handleMouse = createSideButtonHandler(direction => move(direction, 'mouse'));
    function handleInput(event) {
      if (event.defaultPrevented) return;
      const direction = navigationDirection(event);
      if (!direction) return;
      const keyboard = event.type === 'keydown';
      if (keyboard && event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (keyboard) move(direction, 'key');
      else handleMouse(event.type, direction);
    }
    const events = ['mousedown', 'mouseup', 'auxclick', 'keydown'];
    for (const type of events) window.addEventListener(type, handleInput, true);
    const onBrowserNavigation = event => move(event.detail, 'browser');
    window.addEventListener('tv-browser-navigation', onBrowserNavigation);
    const unsubscribe = window.televault?.window?.onNavigate?.(direction => move(direction, 'native'));
    return () => {
      for (const type of events) window.removeEventListener(type, handleInput, true);
      window.removeEventListener('tv-browser-navigation', onBrowserNavigation);
      unsubscribe?.();
    };
  }, [active, history]);
  return history?.remember;
}
