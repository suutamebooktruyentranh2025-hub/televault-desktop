export function vaultListingNamespace(ownedChatId, sharedId, viewMode) {
  const scope = sharedId === undefined ? `owned:${ownedChatId}` : `shared:${sharedId}`;
  return `${scope}:${viewMode}:`;
}

// Async refresh callbacks may outlive the view that created them.
export function createVaultRequestGuard() {
  let scope;
  let generation = 0;
  return {
    activate(nextScope) {
      scope = nextScope;
      generation++;
    },
    begin(requestScope) {
      if (requestScope !== scope) return null;
      const id = ++generation;
      return () => id === generation;
    },
  };
}
