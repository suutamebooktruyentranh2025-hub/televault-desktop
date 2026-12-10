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

test('logOutTelegram removes index.db along with -wal and -shm files', async () => {
  const dir = makeTempDir();
  const indexPath = path.join(dir, 'index.db');
  fs.writeFileSync(indexPath, 'db');
  fs.writeFileSync(`${indexPath}-wal`, 'wal');
  fs.writeFileSync(`${indexPath}-shm`, 'shm');

  try {
    const coordinator = new TelegramCoordinator({ userDataPath: dir });
    coordinator.db = { close: () => {} };

    const timer = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('logOutTelegram deadlocked')), 500),
    );
    await Promise.race([coordinator.logOutTelegram(null), timer]);

    assert.equal(fs.existsSync(indexPath), false);
    assert.equal(fs.existsSync(`${indexPath}-wal`), false);
    assert.equal(fs.existsSync(`${indexPath}-shm`), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
