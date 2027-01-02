import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useTabState } from '../useTabState.js';
import { useVaultNavigation } from '../vault/useVaultNavigation.js';

globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.window = { localStorage };
const { useVault } = await import('../useVault.js');

// Exercise batched transitions with React's renderer without a DOM or live IPC.
function runSteps(steps) {
  function Scenario() {
    const [step, next] = useState(0);
    const [ownedChatId, switchOwned] = useState(1);
    const vault = useVault({ ownedChatId });
    const nav = useVaultNavigation({ t: key => key, vault, sharedVaults: { activeVaultId: 2 } });
    steps[step](vault, nav, switchOwned);
    if (step + 1 < steps.length) next(step + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Scenario));
}

test('Trash, other owned vaults and ordinary sidebar tabs preserve distinct locations and selections', () => {
  runSteps([
    vault => vault.goTo('/Books/'),
    (vault, nav) => {
      vault.toggleViewMode();
      nav.selection.toggleSelect(7);
      nav.setSection('transfers');
    },
    (vault, nav) => {
      nav.setSection('vault');
      vault.openTrash(true);
    },
    (vault, nav) => {
      assert.equal(vault.currentFolder, '/Rác/');
      assert.equal(nav.selection.selectionCount, 0);
      assert.equal(vault.viewMode, 'list');
      vault.goTo('/Rác/Old/');
    },
    (vault, nav, switchOwned) => {
      vault.openTrash(false);
      switchOwned(3);
    },
    (vault, nav, switchOwned) => {
      assert.equal(vault.currentFolder, '/');
      assert.equal(nav.selection.selectionCount, 0);
      switchOwned(1);
    },
    (vault, nav) => {
      assert.equal(vault.currentFolder, '/Books/');
      assert.equal(vault.viewMode, 'grid');
      assert.ok(nav.selection.selectedIds.has(7));
      vault.openTrash(true);
    },
    vault => assert.equal(vault.currentFolder, '/Rác/Old/'),
  ]);
});

test('search and file history resume on sidebar clicks while direct links reveal the requested folder', () => {
  runSteps([
    (_, nav) => nav.submitSearch('books'),
    (_, nav) => nav.setSection('versions', { versionPath: '/a.pdf' }),
    (_, nav) => nav.setSection('shared-vault'),
    (_, nav) => {
      nav.editSearch('shared', false);
      nav.setSection('versions');
    },
    (_, nav) => {
      assert.equal(nav.versionPath, '/a.pdf');
      nav.setSection('vault');
    },
    (_, nav) => {
      assert.equal(nav.vaultSearch.query, 'books');
      nav.setSection('shared-vault');
    },
    (_, nav) => {
      assert.equal(nav.searchQuery, 'shared');
      nav.openOwnedFolder('/Direct/');
    },
    (vault, nav) => {
      assert.equal(vault.currentFolder, '/Direct/');
      assert.equal(nav.isSearching, false);
      assert.equal(nav.searchQuery, '');
    },
  ]);
});

test('returning to an owned vault restores its own Versions controls and tag filter', async () => {
  const { useTagFilter } = await import('../vault/useTagFilter.js');
  function Scenario() {
    const [step, next] = useState(0);
    const ownedChatId = step === 1 ? 2 : 1;
    const vault = useVault({ ownedChatId });
    const nav = useVaultNavigation({ t: key => key, vault, sharedVaults: {} });
    const tags = useTagFilter({ ownedChatId, expectedChatId: ownedChatId });
    if (step === 0) {
      nav.versionMemory.current = { query: 'draft' };
      tags.toggleTag('books');
      next(1);
    } else if (step === 1) {
      assert.equal(nav.versionMemory.current, null);
      assert.deepEqual(tags.activeTags, []);
      next(2);
    } else {
      assert.equal(nav.versionMemory.current.query, 'draft');
      assert.deepEqual(tags.activeTags, ['books']);
    }
    return null;
  }
  renderToStaticMarkup(createElement(Scenario));
});

test('a functional update initializes an unopened tab without changing the active tab', () => {
  function Scenario() {
    const [step, advance] = useState(0);
    const [items, update] = useTabState(step === 2 ? 'other' : 'current', () => ['initial']);
    if (step === 0) update(previous => [...previous, 'added'], 'other');
    if (step === 1) assert.deepEqual(items, ['initial']);
    if (step === 2) assert.deepEqual(items, ['initial', 'added']);
    if (step < 2) advance(step + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Scenario));
});

test('openOwnedFolder with targetChatId navigates the target vault without overwriting the previous vault folder', () => {
  runSteps([
    (vault) => vault.goTo('/CurrentVaultFolder/'),
    (vault, nav, switchOwned) => {
      switchOwned(3);
      nav.openOwnedFolder('/YouTube/Target/', null, 3);
    },
    (vault, nav, switchOwned) => {
      assert.equal(vault.ownedChatId, 3);
      assert.equal(vault.currentFolder, '/YouTube/Target/');
      assert.equal(nav.section, 'vault');
      switchOwned(1);
    },
    (vault) => {
      assert.equal(vault.ownedChatId, 1);
      assert.equal(vault.currentFolder, '/CurrentVaultFolder/');
    },
  ]);
});

test('an unopened tab uses the latest initializer while existing tabs keep their values', () => {
  function Scenario() {
    const [step, advance] = useState(0);
    const [value, update] = useTabState(step === 2 ? 'other' : 'current', () => step);
    if (step === 1) {
      assert.equal(value, 0);
      update(previous => previous + 10, 'other');
    }
    if (step === 2) assert.equal(value, 11);
    if (step < 2) advance(step + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Scenario));
});
