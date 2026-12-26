import { useCallback, useState } from 'react';

// Keep callbacks bound to the tab that started the operation, even after an await.
export function useTabState(key, initial) {
  const initialize = useCallback(() => typeof initial === 'function' ? initial() : initial, [initial]);
  const [tabs, setTabs] = useState(() => new Map([[key, initialize()]]));
  let value = tabs.get(key);
  if (!tabs.has(key)) {
    value = initialize();
    setTabs(new Map(tabs).set(key, value));
  }
  const update = useCallback((action, target = key) => {
    setTabs(previous => {
      const exists = previous.has(target);
      const next = typeof action === 'function'
        ? action(exists ? previous.get(target) : initialize())
        : action;
      return exists && Object.is(previous.get(target), next) ? previous : new Map(previous).set(target, next);
    });
  }, [key, initialize]);
  return [value, update];
}
