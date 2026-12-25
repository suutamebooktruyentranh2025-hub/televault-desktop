// Only submitted searches carry page cursors. Folder entries retain the input alone.
export function folderSearchDraft(search) {
  if (!search) return null;
  const { scope, query, foldersOnly } = search;
  return { scope, query, foldersOnly };
}

export function vaultSearchEntry(search, viewMode, folder) {
  return { id: 'vault-search', search, viewMode, folder };
}

export function createFolderHistory(limit = 100) {
  const entries = [];
  let index = -1;
  return {
    current() { return entries[index] ?? null; },
    visit(entry) {
      if (entries[index]?.id === entry.id) {
        const current = entries[index];
        const changed = ['page', 'viewMode', 'field', 'direction', 'sortBy', 'sortOrder', 'limit', 'search']
          .some(key => key in entry && entry[key] !== current[key]);
        if (changed) {
          delete current.top;
          delete current.folderCount;
          delete current.fileCount;
        }
        Object.assign(current, entry);
        return;
      }
      entries.splice(index + 1);
      entries.push({ ...entry });
      if (entries.length > limit) entries.shift();
      index = entries.length - 1;
    },
    remember(state) {
      if (entries[index]) Object.assign(entries[index], state);
    },
    move(direction) {
      const next = index + (direction === 'back' ? -1 : 1);
      if (!entries[next]) return null;
      index = next;
      return { ...entries[index] };
    },
  };
}

export function clampFolderPage(page, total, limit) {
  return Math.min(page, Math.max(1, Math.ceil(total / limit)));
}

export function navigationDirection(event) {
  if (event.button === 3) return 'back';
  if (event.button === 4) return 'forward';
  const { key, code, metaKey, altKey, ctrlKey, shiftKey, repeat, isComposing } = event;
  if (repeat || isComposing || ctrlKey || shiftKey || (altKey && metaKey)) return null;
  if (key === 'BrowserBack' || ((altKey || metaKey) && key === 'ArrowLeft')) return 'back';
  if (key === 'BrowserForward' || ((altKey || metaKey) && key === 'ArrowRight')) return 'forward';
  if (metaKey && (key === '[' || code === 'BracketLeft')) return 'back';
  if (metaKey && (key === ']' || code === 'BracketRight')) return 'forward';
  return null;
}

// A mouse driver can emit a browser command and a DOM event for one press.
export function createNavigationDispatcher(move) {
  let last;
  return (direction, source, now = performance.now()) => {
    if (last?.direction === direction && last.source !== source && now - last.time < 120) return;
    last = { direction, source, time: now };
    move(direction);
  };
}

// Some drivers send only the press or only the release. Consume a complete click once.
export function createSideButtonHandler(move) {
  let pressed;
  let released;
  return (type, direction, now = performance.now()) => {
    if (type === 'mousedown') {
      pressed = direction;
      move(direction);
    } else if (type === 'mouseup') {
      if (pressed !== direction) move(direction);
      pressed = null;
      released = { direction, time: now };
    } else if (type === 'auxclick') {
      if (pressed !== direction && !(released?.direction === direction && now - released.time < 120)) {
        move(direction);
      }
      pressed = released = null;
    }
  };
}

// Chromium may receive a native history traversal instead of a mouse or key event.
// Keep one same-document entry on either side of the desktop app's current entry.
export function installBrowserNavigation(win) {
  if (!win.televault?.window?.onNavigate) return;
  const { history } = win;
  const onPop = event => {
    const step = event.state?.teleVaultStep;
    if (step !== -1 && step !== 1) return;
    history.go(-step);
    win.dispatchEvent(new CustomEvent('tv-browser-navigation', { detail: step === -1 ? 'back' : 'forward' }));
  };
  win.addEventListener('popstate', onPop);
  if (history.state?.teleVaultStep == null) {
    history.scrollRestoration = 'manual';
    history.replaceState({ teleVaultStep: -1 }, '');
    history.pushState({ teleVaultStep: 0 }, '');
    history.pushState({ teleVaultStep: 1 }, '');
    history.back();
  } else if (history.state.teleVaultStep) {
    history.go(-history.state.teleVaultStep);
  }
  return () => win.removeEventListener('popstate', onPop);
}

export function restoredDuplicateGroups(groups, { expanded, anchor }) {
  const open = new Set(expanded);
  open.add(anchor);
  return groups.filter(group => open.has(group.id)).map(group => group.id);
}
