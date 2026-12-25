const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TelegramCoordinator } = require('../telegramCoordinator');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tv-coord-test-'));
}

test('logOutTelegram without creds resolves without deadlocking on _lifecycle', async () => {
  const dir = makeTempDir();
  let closedClient = false;
  let closedDb = false;

  try {
    const coordinator = new TelegramCoordinator({ userDataPath: dir });
    coordinator.client = {
      close: async () => {
        closedClient = true;
      },
    };
    coordinator.db = {
      close: () => {
        closedDb = true;
      },
    };
    coordinator.auth = {
      logOut: async () => {
        coordinator.authState = 'waitPhone';
      },
      close: async () => {},
    };
    coordinator.authState = 'ready';

    const timer = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('logOutTelegram deadlocked')), 500),
    );
    await Promise.race([coordinator.logOutTelegram(null), timer]);

    assert.equal(closedClient, true);
    assert.equal(closedDb, true);
    assert.equal(coordinator.client, null);
    assert.equal(coordinator.db, null);
    assert.equal(coordinator.authState, 'starting');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('logOutTelegram closes SQLite without unlinking the account index or its sidecars', async t => {
  const dir = makeTempDir();
  const indexPath = path.join(dir, 'index.db');
  fs.writeFileSync(indexPath, 'db');
  fs.writeFileSync(`${indexPath}-wal`, 'wal');
  fs.writeFileSync(`${indexPath}-shm`, 'shm');

  try {
    const coordinator = new TelegramCoordinator({ userDataPath: dir });
    const close = t.mock.fn();
    coordinator.db = { close };

    const timer = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('logOutTelegram deadlocked')), 500),
    );
    await Promise.race([coordinator.logOutTelegram(null), timer]);

    assert.equal(close.mock.callCount(), 1);
    for (const [suffix, expected] of [['', 'db'], ['-wal', 'wal'], ['-shm', 'shm']]) {
      assert.equal(fs.readFileSync(indexPath + suffix, 'utf8'), expected);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('upload cooldown survives restarting the coordinator and unblocks the queue after expiry', async () => {
  const db = { getSetting: key => db[key], setSetting: (key, value) => { db[key] = value; } };
  const first = new TelegramCoordinator({ userDataPath: '' });
  first.db = db;
  first._initUploadGate(db);
  first.uploadGate.defer(90);
  first.clearFloodWait();
  const next = new TelegramCoordinator({ userDataPath: '' });
  next.db = db;
  next._initUploadGate(db);
  try {
    assert.equal(next.uploadGate.until, first.uploadGate.until);
    assert.ok(next.floodWaitSec >= 90);
    next.clearFloodWait();
    next.uploadGate.until = 0;
    let resumed = false;
    next.queue = { pausedForFlood: true, resume: () => { resumed = true; } };
    next.setFloodWait(1);
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.equal(resumed, true);
  } finally {
    next.clearFloodWait();
  }
});
