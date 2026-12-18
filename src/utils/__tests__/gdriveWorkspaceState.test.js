import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveGDriveTargetLabel,
  resolveGDriveHeaderMode,
  mapTabToWorkspace,
  getGDriveActivityStripContainerClass,
  resolveGDriveHeaderSlot,
} from '../gdriveWorkspaceState.js';

test('resolveGDriveTargetLabel returns personalLabel when chatId is empty or personal', () => {
  const targets = [
    { chatId: '100', isPersonal: true, label: 'My Saved' },
    { chatId: '200', isPersonal: false, label: 'Shared Comics' },
  ];
  assert.equal(resolveGDriveTargetLabel('', targets, 'Personal Vault'), 'Personal Vault');
  assert.equal(resolveGDriveTargetLabel(null, targets, 'Personal Vault'), 'Personal Vault');
  assert.equal(resolveGDriveTargetLabel('100', targets, 'Personal Vault'), 'Personal Vault');
});

test('resolveGDriveTargetLabel returns shared target label or falls back to chatId', () => {
  const targets = [
    { chatId: '100', isPersonal: true, label: 'My Saved' },
    { chatId: '200', isPersonal: false, label: 'Shared Comics' },
    { chatId: '300', isPersonal: false, label: '' },
  ];
  assert.equal(resolveGDriveTargetLabel('200', targets, 'Personal Vault'), 'Shared Comics');
  assert.equal(resolveGDriveTargetLabel('300', targets, 'Personal Vault'), '300');
  assert.equal(resolveGDriveTargetLabel('999', targets, 'Personal Vault'), '999');
});

test('resolveGDriveHeaderMode returns single priority mode', () => {
  assert.equal(
    resolveGDriveHeaderMode({ isScanning: true, isSyncing: false, isPaused: false, queueLength: 10 }),
    'stop-scan',
  );
  assert.equal(
    resolveGDriveHeaderMode({ isScanning: false, isSyncing: true, isPaused: true, queueLength: 10 }),
    'resume',
  );
  assert.equal(
    resolveGDriveHeaderMode({ isScanning: false, isSyncing: true, isPaused: false, queueLength: 10 }),
    'pause',
  );
  assert.equal(
    resolveGDriveHeaderMode({ isScanning: false, isSyncing: false, isPaused: false, queueLength: 5 }),
    'start-sync',
  );
  assert.equal(
    resolveGDriveHeaderMode({ isScanning: false, isSyncing: false, isPaused: false, queueLength: 0 }),
    'scan',
  );
});

test('mapTabToWorkspace maps legacy 5-tab names cleanly', () => {
  assert.deepEqual(mapTabToWorkspace('cache'), { workspaceTab: 'cache', activitySubTab: null });
  assert.deepEqual(mapTabToWorkspace('queue'), { workspaceTab: 'activity', activitySubTab: 'queue' });
  assert.deepEqual(mapTabToWorkspace('errors'), { workspaceTab: 'activity', activitySubTab: 'errors' });
  assert.deepEqual(mapTabToWorkspace('history'), { workspaceTab: 'activity', activitySubTab: 'history' });
  assert.deepEqual(mapTabToWorkspace('settings'), {
    workspaceTab: 'cache',
    activitySubTab: null,
    openSettings: true,
  });
  assert.deepEqual(mapTabToWorkspace('unknown'), { workspaceTab: 'cache', activitySubTab: null });
});

test('getGDriveActivityStripContainerClass returns compact pill vs full-width strip classes', () => {
  const inlineCls = getGDriveActivityStripContainerClass(true);
  const stripCls = getGDriveActivityStripContainerClass(false);
  assert.ok(inlineCls.includes('rounded-full'));
  assert.ok(!inlineCls.includes('border-b'));
  assert.ok(stripCls.includes('border-b'));
  assert.ok(!stripCls.includes('rounded-full'));
});

test('resolveGDriveHeaderSlot returns matching element or null safely', () => {
  const fakeEl = { id: 'tv-gdrive-header-slot' };
  const fakeDoc = { getElementById: (id) => (id === 'tv-gdrive-header-slot' ? fakeEl : null) };
  assert.equal(resolveGDriveHeaderSlot(fakeDoc, 'tv-gdrive-header-slot'), fakeEl);
  assert.equal(resolveGDriveHeaderSlot(fakeDoc, 'missing'), null);
  assert.equal(resolveGDriveHeaderSlot(null, 'tv-gdrive-header-slot'), null);
});
