import { useLayoutEffect, useState } from 'react';
import { createVaultRequestGuard } from '../utils/vaultRequests.js';

export function useVaultRequestGuard(scope) {
  const [guard] = useState(createVaultRequestGuard);
  useLayoutEffect(() => {
    guard.activate(scope);
    return () => guard.activate(null);
  }, [guard, scope]);
  return guard;
}
