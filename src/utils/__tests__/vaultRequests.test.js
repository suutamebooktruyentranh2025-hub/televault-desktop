import test from 'node:test';
import assert from 'node:assert/strict';
import { createVaultRequestGuard, vaultListingNamespace } from '../vaultRequests.js';

test('late Vault metadata cannot overwrite a newer request or run from an old scope', () => {
  const guard = createVaultRequestGuard();
  guard.activate('A');
  const old = guard.begin('A');
  guard.activate('B');
  const first = guard.begin('B');
  const latest = guard.begin('B');
  assert.equal(guard.begin('A'), null);
  assert.equal(latest(), true);
  assert.equal(first(), false);
  assert.equal(old(), false);
  guard.activate('A');
  assert.equal(old(), false);
});

test('isolates the same root listing across owned vaults and shared scopes', () => {
  const cache = new Map([[vaultListingNamespace(-111, undefined, 'grid'), [{ messageId: 42 }]]]);
  assert.equal(cache.get(vaultListingNamespace(-222, undefined, 'grid')), undefined);
  assert.equal(cache.get(vaultListingNamespace(null, -111, 'grid')), undefined);
});
