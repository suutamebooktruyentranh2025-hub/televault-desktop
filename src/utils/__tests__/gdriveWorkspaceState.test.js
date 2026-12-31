import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveGDriveTargetLabel,
  resolveGDriveHeaderMode,
  mapTabToWorkspace,
  getGDriveActivityStripContainerClass,
  resolveGDriveHeaderSlot,
  resolveLiveGDriveHeaderSlot,
  getScanPhaseProgress,
  getDriveChangeWait,
  filterLiveScanItems,
  getLiveScanPage,
  resolvePreScanRepairAction,
  resolveGDriveSyncTargetSelector,
  resolveReusableGDriveSessions,
  formatGDriveTargetOptionLabel,
  computeSyncProgressPercent,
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

test('resolveLiveGDriveHeaderSlot rebinds when cached element is detached or replaced', () => {
  const firstEl = { id: 'tv-gdrive-header-slot', isConnected: false };
  const secondEl = { id: 'tv-gdrive-header-slot', isConnected: true };
  let active = secondEl;
  const fakeDoc = { getElementById: (id) => (id === 'tv-gdrive-header-slot' ? active : null) };

  // Null current -> returns live element
  assert.equal(resolveLiveGDriveHeaderSlot(null, fakeDoc), secondEl);
  // Detached/old current -> returns new live element
  assert.equal(resolveLiveGDriveHeaderSlot(firstEl, fakeDoc), secondEl);
  // Same connected current -> returns same reference
  assert.equal(resolveLiveGDriveHeaderSlot(secondEl, fakeDoc), secondEl);
  // Missing slot -> returns null
  active = null;
  assert.equal(resolveLiveGDriveHeaderSlot(secondEl, fakeDoc), null);
  // Detached slot returned by document -> returns null
  active = { id: 'tv-gdrive-header-slot', isConnected: false };
  assert.equal(resolveLiveGDriveHeaderSlot(secondEl, fakeDoc), null);
});

test('getScanPhaseProgress returns expected percentage per scan phase', () => {
  assert.ok(getScanPhaseProgress('reconciling') > getScanPhaseProgress('saving'));
  assert.ok(getScanPhaseProgress('finalizing') > getScanPhaseProgress('reconciling'));
  assert.equal(getScanPhaseProgress('materializing'), 80);
  assert.equal(getScanPhaseProgress('fetching'), 55);
  assert.equal(getScanPhaseProgress('scanning'), 30);
  assert.equal(getScanPhaseProgress(null), 30);
});

test('filterLiveScanItems filters by type and trimmed case-insensitive query', () => {
  const items = [
    { id: '1', name: 'Comics', isFolder: true },
    { id: '2', name: 'Chapter 01.pdf', isFolder: false },
    { id: '3', name: 'Chapter 02.CBZ', isFolder: false },
    { id: '4', name: 'Notes', isFolder: true },
  ];

  assert.deepEqual(filterLiveScanItems(null, {}), []);
  assert.deepEqual(filterLiveScanItems([], { query: 'a', typeFilter: 'files' }), []);
  assert.equal(filterLiveScanItems(items, { query: '', typeFilter: 'all' }).length, 4);
  assert.deepEqual(
    filterLiveScanItems(items, { query: '', typeFilter: 'files' }).map((i) => i.id),
    ['2', '3'],
  );
  assert.deepEqual(
    filterLiveScanItems(items, { query: '', typeFilter: 'folders' }).map((i) => i.id),
    ['1', '4'],
  );
  assert.deepEqual(
    filterLiveScanItems(items, { query: '  chapter ', typeFilter: 'files' }).map((i) => i.id),
    ['2', '3'],
  );
  assert.deepEqual(
    filterLiveScanItems(items, { query: 'comics', typeFilter: 'folders' }).map((i) => i.id),
    ['1'],
  );
  assert.deepEqual(
    filterLiveScanItems(items, { query: 'comics', typeFilter: 'files' }),
    [],
  );
});

test('resolvePreScanRepairAction routes skipped, busy, empty, and prompt states cleanly', () => {
  assert.deepEqual(resolvePreScanRepairAction(null), { action: 'proceed' });
  assert.deepEqual(resolvePreScanRepairAction(undefined), { action: 'proceed' });
  assert.deepEqual(
    resolvePreScanRepairAction({ skipped: true, reason: 'vault_not_ready' }),
    { action: 'proceed' },
  );
  assert.deepEqual(
    resolvePreScanRepairAction({ token: 'abc', count: 0, total: 0 }),
    { action: 'proceed' },
  );
  assert.deepEqual(
    resolvePreScanRepairAction({ busy: true, reason: 'repairing' }),
    { action: 'abort', toastKey: 'gdriveRepairBusy' },
  );
  assert.deepEqual(
    resolvePreScanRepairAction({ busy: true, reason: 'sync_in_progress' }),
    { action: 'abort', toastKey: 'gdriveScanDisabledSyncing' },
  );
  assert.deepEqual(
    resolvePreScanRepairAction({ busy: true }),
    { action: 'abort', toastKey: 'gdriveScanDisabledSyncing' },
  );
  assert.deepEqual(
    resolvePreScanRepairAction({ token: 'abc', count: 3, total: 5 }),
    { action: 'prompt' },
  );
});

test('resolveGDriveSyncTargetSelector hides selector when only personal or read-only shared vaults exist', () => {
  assert.deepEqual(resolveGDriveSyncTargetSelector('', []), {
    showSelector: false,
    selectableSharedTargets: [],
    selectedTargetId: '',
  });
  assert.deepEqual(
    resolveGDriveSyncTargetSelector('', [{ chatId: '100', isPersonal: true, label: 'Personal' }]),
    {
      showSelector: false,
      selectableSharedTargets: [],
      selectedTargetId: '',
    },
  );
  assert.deepEqual(
    resolveGDriveSyncTargetSelector('', [
      { chatId: '100', isPersonal: true, label: 'Personal' },
      { chatId: '200', isPersonal: false, label: 'Read-only Vault', canWrite: false },
    ]),
    {
      showSelector: false,
      selectableSharedTargets: [],
      selectedTargetId: '',
    },
  );
});

test('resolveGDriveSyncTargetSelector shows selector with writable shared vaults', () => {
  const writable = { chatId: '200', isPersonal: false, label: 'Team Vault', canWrite: true };
  const implicitWritable = { chatId: '300', isPersonal: false, label: 'Archive Vault' };
  const readOnly = { chatId: '400', isPersonal: false, label: 'Viewer Vault', canWrite: false };
  assert.deepEqual(
    resolveGDriveSyncTargetSelector('', [
      { chatId: '100', isPersonal: true, label: 'Personal' },
      writable,
      implicitWritable,
      readOnly,
    ]),
    {
      showSelector: true,
      selectableSharedTargets: [writable, implicitWritable],
      selectedTargetId: '',
    },
  );
});

test('resolveGDriveSyncTargetSelector keeps selector visible when a non-empty shared target is currently selected', () => {
  const readOnlySelected = { chatId: '400', isPersonal: false, label: 'Viewer Vault', canWrite: false };
  const writable = { chatId: '200', isPersonal: false, label: 'Team Vault', canWrite: true };

  // Selected target is read-only: keep selector visible and include it so label renders
  assert.deepEqual(
    resolveGDriveSyncTargetSelector('400', [
      { chatId: '100', isPersonal: true, label: 'Personal' },
      writable,
      readOnlySelected,
    ]),
    {
      showSelector: true,
      selectableSharedTargets: [writable, readOnlySelected],
      selectedTargetId: '400',
    },
  );

  // Selected target is not yet in syncTargets (e.g. still loading/unavailable)
  assert.deepEqual(resolveGDriveSyncTargetSelector('999', []), {
    showSelector: true,
    selectableSharedTargets: [],
    selectedTargetId: '999',
  });
});

test('computeSyncProgressPercent never displays 100% while files remain pending or active', () => {
  assert.equal(computeSyncProgressPercent({ syncedCount: 0, totalCount: 0 }), 0);
  assert.equal(computeSyncProgressPercent({ syncedCount: 0, totalCount: 10 }), 0);
  assert.equal(computeSyncProgressPercent({ syncedCount: 50, totalCount: 200 }), 25);

  // High ratios that Math.round would falsely bump to 100%
  assert.equal(computeSyncProgressPercent({ syncedCount: 19950, totalCount: 20000 }), 99);
  assert.equal(computeSyncProgressPercent({ syncedCount: 249, totalCount: 250 }), 99);

  // Even if syncedCount >= totalCount, remaining pending/active tasks cap at 99%
  assert.equal(
    computeSyncProgressPercent({ syncedCount: 10, totalCount: 10, activeCount: 1 }),
    99,
  );
  assert.equal(
    computeSyncProgressPercent({ syncedCount: 10, totalCount: 10, pendingCount: 2 }),
    99,
  );

  // True completion returns 100%
  assert.equal(
    computeSyncProgressPercent({ syncedCount: 10, totalCount: 10, pendingCount: 0, activeCount: 0 }),
    100,
  );
});

test('resolveReusableGDriveSessions returns other writable/personal connected targets', () => {
  const targets = [
    { chatId: '', personalChatId: 100, isPersonal: true, label: 'personal', gdriveConnected: true, gdriveEmail: 'alice@gmail.com' },
    { chatId: '200', isPersonal: false, label: 'Shared Vault', canWrite: true, gdriveConnected: false, gdriveEmail: '' },
    { chatId: '300', isPersonal: false, label: 'Archive Vault', canWrite: true, gdriveConnected: true, gdriveEmail: 'bob@gmail.com' },
    { chatId: '400', isPersonal: false, label: 'Read-only Vault', canWrite: false, gdriveConnected: true, gdriveEmail: 'ro@gmail.com' },
  ];

  // Currently on '200' -> can reuse from personal ('') and '300', never read-only '400'
  assert.deepEqual(resolveReusableGDriveSessions('200', targets, 'Personal Vault'), [
    { sourceChatId: '', label: 'Personal Vault', email: 'alice@gmail.com', isPersonal: true },
    { sourceChatId: '300', label: 'Archive Vault', email: 'bob@gmail.com', isPersonal: false },
  ]);

  // Currently on personal ('') or numeric personalChatId ('100') -> excludes personal, keeps '300'
  assert.deepEqual(resolveReusableGDriveSessions('', targets, 'Personal Vault'), [
    { sourceChatId: '300', label: 'Archive Vault', email: 'bob@gmail.com', isPersonal: false },
  ]);
  assert.deepEqual(resolveReusableGDriveSessions('100', targets, 'Personal Vault'), [
    { sourceChatId: '300', label: 'Archive Vault', email: 'bob@gmail.com', isPersonal: false },
  ]);
});

test('formatGDriveTargetOptionLabel formats vault label and read-only badge without email suffix', () => {
  assert.equal(
    formatGDriveTargetOptionLabel(
      { chatId: '', isPersonal: true, gdriveConnected: true, gdriveEmail: 'a@gmail.com' },
      { personalLabel: 'Personal Vault', readOnlyLabel: 'Read-only' },
    ),
    'Personal Vault',
  );
  assert.equal(
    formatGDriveTargetOptionLabel(
      { chatId: '200', isPersonal: false, label: 'Comics', canWrite: true, gdriveConnected: true, gdriveEmail: 'b@gmail.com' },
      { personalLabel: 'Personal Vault', readOnlyLabel: 'Read-only' },
    ),
    'Comics',
  );
  assert.equal(
    formatGDriveTargetOptionLabel(
      { chatId: '300', isPersonal: false, label: 'Viewer', canWrite: false, gdriveConnected: false, gdriveEmail: '' },
      { personalLabel: 'Personal Vault', readOnlyLabel: 'Read-only' },
    ),
    'Viewer (Read-only)',
  );
});

test('live scan pages filter the entire sample before slicing and clamp the last page', () => {
  const items = Array.from({ length: 200 }, (_, id) => ({ id, name: 'Book ' + id, isFolder: id % 3 === 0 }));
  const first = getLiveScanPage(items);
  assert.deepEqual(first.rows, items.slice(0, 20));
  assert.equal(first.totalPages, 10);
  const last = getLiveScanPage(items, { typeFilter: 'folders', page: 99 });
  assert.deepEqual([last.page, last.totalPages, last.start, last.end, last.count], [4, 4, 61, 67, 67]);
  assert.deepEqual(last.rows.map(row => row.id), [180, 183, 186, 189, 192, 195, 198]);
  assert.deepEqual(getLiveScanPage(items, { query: 'book 199' }).rows, [items[199]]);
  const empty = getLiveScanPage(items, { query: 'missing', page: 5 });
  assert.deepEqual([empty.page, empty.start, empty.end, empty.count], [1, 0, 0, 0]);
});

test('Drive changes expose elapsed time and outstanding count without reporting completion early', () => {
  const info = { checked: 4, total: 12, startedAt: 1000 };
  assert.deepEqual(getDriveChangeWait(info, 10999), { seconds: 9, slow: false, remaining: 8 });
  assert.deepEqual(getDriveChangeWait(info, 11000), { seconds: 10, slow: true, remaining: 8 });
  assert.equal(getScanPhaseProgress('stopping', info), getScanPhaseProgress('applying', info));
});
