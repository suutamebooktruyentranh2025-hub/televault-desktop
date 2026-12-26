const test = require('node:test');
const assert = require('node:assert/strict');
const { registerGDriveHandlers } = require('../../ipc/gdriveHandlers');
const { scannerMethods } = require('../gdriveScanner');
const { queueWorkerMethods } = require('../gdriveQueueWorker');

function setup() {
  const svc = {
    ...scannerMethods, ...queueWorkerMethods,
    vault: {}, db: {}, auth: { isConnected: () => true },
    _startQueueWorker() {},
  };
  const handlers = new Map();
  registerGDriveHandlers({ handle: (name, fn) => handlers.set(name, fn) }, {
    getGDriveSyncService: () => svc,
  });
  return { svc, invoke: (name, token) => handlers.get('gdrive:' + name)(null, token) };
}

test('pending scan, manual sync and active workers block path maintenance', async () => {
  const { svc, invoke } = setup();
  const checkBusy = async () => {
    for (const name of ['alignVaultPaths', 'repairPaths']) {
      assert.equal((await invoke(name)).reason, 'sync_in_progress');
    }
  };
  let release;
  svc._syncTargetReady = new Promise(resolve => { release = resolve; });
  const scan = svc.scanNow();
  await checkBusy();
  svc.isPaused = true;
  release();
  await assert.rejects(scan);
  svc.isPaused = false;
  assert.ok((await invoke('alignVaultPaths')).token);
  assert.ok(svc.startSync().ok);
  await checkBusy();
  svc.status = 'idle';
  svc._activeWorkersMap = new Map([['worker', {}]]);
  await checkBusy();
});

test('path maintenance blocks manual sync and scans until completion', async () => {
  const { svc, invoke } = setup();
  const { token } = await invoke('alignVaultPaths');
  const applying = invoke('alignVaultPaths', token);
  const [sync, scan, repair] = await Promise.all([
    invoke('startSync'), invoke('scanNow'), invoke('repairPaths'),
  ]);
  assert.equal(sync.busy, true);
  assert.equal(scan.ok, false);
  assert.equal(repair.busy, true);
  await applying;
  assert.ok((await invoke('alignVaultPaths')).token);
});

test('worker rechecks maintenance after a flood wait before claiming a file', async () => {
  const { svc } = setup();
  let claims = 0;
  svc.db.gdriveSyncQueueClaimNext = () => { claims++; return null; };
  Object.assign(svc, {
    _workerIdSeq: 0,
    _workerControllers: new Map(),
    _queueWorkerRunning: true,
    _activeWorkers: 1,
    throttleController: { getConcurrency: () => 1 },
    _awaitTelegramFloodClear: async () => { svc._pathMaintenance = 'repairing'; },
    _sleep: async () => { svc._queueWorkerRunning = false; },
  });
  await svc._runWorkerLoop();
  assert.equal(claims, 0);
});

test('pending rescan holds maintenance lock through cancellation and target failure', async () => {
  const { svc, invoke } = setup();
  svc.getSnapshot = () => ({});
  let release;
  svc.waitForSyncTarget = () => new Promise(resolve => { release = resolve; });
  const rescan = invoke('rescanSyncTargetVault');
  assert.equal((await invoke('alignVaultPaths')).busy, true);
  await invoke('cancelRescanVault');
  assert.equal((await invoke('repairPaths')).busy, true);
  release();
  assert.equal((await rescan).aborted, true);
  svc.waitForSyncTarget = async () => { throw new Error('target failed'); };
  assert.equal((await invoke('rescanSyncTargetVault')).ok, false);
  assert.ok((await invoke('alignVaultPaths')).token);
});

test('maintenance defers polling cleanup and blocks rescan and reconciliation', async t => {
  const { svc, invoke } = setup();
  let cleanups = 0;
  svc._pollIntervalMs = 60000;
  svc._requeueOrphanManifests = () => { cleanups++; return 0; };
  svc._runPollSync = async () => {};
  t.after(() => svc.stopPolling());
  const { token } = await invoke('alignVaultPaths');
  const applying = invoke('alignVaultPaths', token);
  const rescan = invoke('rescanSyncTargetVault');
  const reconcile = invoke('reconcileExisting');
  const polling = svc.startPolling();
  assert.equal(cleanups, 0);
  assert.equal((await rescan).busy, true);
  assert.equal((await reconcile).busy, true);
  await Promise.all([applying, polling]);
  assert.equal(cleanups, 1);
  assert.ok(svc._pollTimer);
});

test('stopping before target readiness cancels only that scan and frees the slot immediately', async () => {
  const { svc } = setup();
  let firstReady;
  svc._syncTargetReady = new Promise(resolve => { firstReady = resolve; });
  let starts = 0;
  svc.onChange = () => { if (svc.scanPhase === 'preparing') starts++; };
  svc._isLifecycleCurrent = () => false;
  const first = svc.scanNow();
  svc.abortScan();
  assert.ok(!svc._scanPending);
  let secondReady;
  svc._syncTargetReady = new Promise(resolve => { secondReady = resolve; });
  const second = svc.scanNow();
  firstReady();
  await first;
  assert.ok(svc._scanPending);
  assert.equal(starts, 0);
  svc.abortScan();
  secondReady();
  await second;
  assert.equal(starts, 0);
  assert.equal(svc.status, 'idle');
});

test('an active vault rescan blocks maintenance through completion and restores pause state', async () => {
  const { svc, invoke } = setup();
  svc.getSnapshot = () => ({});
  svc.getSyncTargetChatId = () => null;
  svc.setPaused = value => { svc.isPaused = value; };
  let release;
  svc.rescanSyncTargetVault = () => new Promise(resolve => { release = resolve; });
  const pending = invoke('rescanSyncTargetVault');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(svc.isPaused, true);
  assert.equal((await invoke('alignVaultPaths')).busy, true);
  assert.equal((await invoke('repairPaths')).busy, true);
  release({ ok: true });
  assert.equal((await pending).ok, true);
  assert.equal(svc.isPaused, false);
  assert.ok((await invoke('alignVaultPaths')).token);
});
