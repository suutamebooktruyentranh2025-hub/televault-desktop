const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('both sign-out paths can restart login in the same Electron process', async t => {
  const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-relogin-'));
  t.after(() => fs.rmSync(userDataPath, { force: true, recursive: true }));
  const handlers = new Map();
  const events = [];
  const electron = require.resolve('electron');
  const original = require.cache[electron];
  t.after(() => {
    if (original) require.cache[electron] = original;
    else delete require.cache[electron];
  });
  require.cache[electron] = { loaded: true, exports: {
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} },
    BrowserWindow: { getAllWindows: () => [] },
  }};
  const store = require('../../auth/telegramApiCredentialsStore');
  t.mock.method(store, 'load', () => ({ apiId: 1, apiHash: 'test' }));
  t.mock.method(store, 'save', () => {});
  const vault = require('../vaultHandlers');
  t.mock.method(vault, 'safeBroadcast', (name, state) => {
    if (name === 'session:changed') events.push([state.phase, state.authState]);
  });
  const { EventEmitter } = require('node:events');
  const clients = [];
  t.mock.method(require('../../telegram/bootstrap'), 'bootstrapTelegram', async () => {
    const client = new EventEmitter();
    clients.push(client);
    client.login = callbacks => {
      client.callbacks = callbacks;
      return new Promise(() => {});
    };
    client.invoke = async request => {
      if (request._ === 'logOut') client.emit('update', {
        _: 'updateAuthorizationState', authorization_state: { _: 'authorizationStateLoggingOut' },
      });
    };
    client.close = async () => {};
    return { client, db: { close() {}, getSetting: () => '0' } };
  });
  const { registerSessionHandlers } = require('../sessionHandlers');
  const session = registerSessionHandlers({ userDataPath });
  await session.hydrate();
  void clients[0].callbacks.getPhoneNumber().catch(() => {});
  await new Promise(resolve => setImmediate(resolve));
  events.length = 0;
  const signedOut = await handlers.get('session:signOut')();
  await new Promise(resolve => setImmediate(resolve));
  const refreshed = await handlers.get('session:getState')();
  assert.equal(signedOut.phase, 'telegramApiSetup');
  assert.equal(refreshed.phase, 'telegramApiSetup');
  assert.ok(events.length > 0);
  assert.ok(events.every(([phase]) => phase !== 'auth'));

  for (const method of ['Phone', 'Code', 'Email', 'EmailCode', 'Registration', 'Password']) {
    const state = await handlers.get('session:submit' + method)(null, {});
    assert.equal(state.authError, null, method + ' after shutdown: ' + state.authError);
  }

  const login = await handlers.get('session:saveTelegramApi')(null, { apiId: 1, apiHash: 'test' });
  assert.equal(login.ok, true);
  assert.equal(login.state.phase, 'auth');

  async function enterPhone(client) {
    const pending = client.callbacks.getPhoneNumber();
    const state = await handlers.get('session:submitPhone')(null, { phone: 'test' });
    assert.equal(state.authError, null);
    assert.equal(await pending, 'test');
  }

  await enterPhone(clients[1]);
  const afterLogout = await handlers.get('session:signOutTelegram')();
  assert.equal(afterLogout.telegramRestartRecommended, false);
  assert.equal(clients.length, 3);
  await enterPhone(clients[2]);
  clients[1].emit('update', {
    _: 'updateAuthorizationState', authorization_state: { _: 'authorizationStateWaitCode' },
  });
  assert.equal(session.getState().authState, 'waitPhone');
  const code = clients[2].callbacks.getAuthCode();
  await handlers.get('session:submitCode')(null, { code: 'test' });
  assert.equal(await code, 'test');
  const password = clients[2].callbacks.getPassword();
  await handlers.get('session:submitPassword')(null, { password: 'test' });
  assert.equal(await password, 'test');
});
