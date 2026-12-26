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
  t.mock.method(store, 'load', ({ userId }) => userId === 'missing' ? null : { apiId: 1, apiHash: 'test' });
  t.mock.method(store, 'save', () => {});
  const vault = require('../vaultHandlers');
  t.mock.method(vault, 'safeBroadcast', (name, state) => {
    if (name === 'session:changed') events.push([state.phase, state.authState]);
  });
  const { EventEmitter } = require('node:events');
  const clients = [];
  t.mock.method(require('../../telegram/bootstrap'), 'bootstrapTelegram', async ({ userDataPath }) => {
    const client = new EventEmitter();
    client.account = path.basename(userDataPath);
    clients.push(client);
    client.login = callbacks => {
      client.callbacks = callbacks;
      return new Promise(() => {});
    };
    client.invoke = async request => {
      if (request._ === 'logOut') client.revoked = true;
      if (request._ === 'logOut') client.emit('update', {
        _: 'updateAuthorizationState', authorization_state: { _: 'authorizationStateLoggingOut' },
      });
    };
    client.close = async () => {};
    return { client, db: { close() {}, getSetting: () => '0' } };
  });
  const { registerSessionHandlers } = require('../sessionHandlers');
  const session = registerSessionHandlers({ userDataPath });
  await t.test('session IPC does not expose account deletion or factory reset', () => {
    assert.equal(handlers.has('session:removeAccount'), false);
    assert.equal(handlers.has('session:factoryReset'), false);
    assert.equal(handlers.has('session:cancelAddAccount'), true);
  });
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

  const { AccountManager } = require('../../auth/AccountManager');
  const { TelegramCoordinator } = require('../../telegram/telegramCoordinator');
  t.mock.method(TelegramCoordinator.prototype, '_runSync', async function () {
    this.channel = { dispose() {} };
    this.syncComplete = true;
    this.onChange();
  });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  function authorize(client) {
    client.emit('update', { _: 'updateAuthorizationState', authorization_state: { _: 'authorizationStateReady' } });
  }

  await t.test('switch, reset and sign-out exclude one another in both orders', async t => {
    const dir = path.join(userDataPath, 'transitions');
    const accounts = new AccountManager(dir);
    accounts.addOrUpdateAccount('a', { name: 'A' });
    accounts.addOrUpdateAccount('b', { name: 'B' });
    const cleared = [];
    t.mock.method(store, 'clear', ({ userId }) => cleared.push(userId));
    const controller = registerSessionHandlers({ userDataPath: dir });
    await controller.hydrate();
    const reset = handlers.get('session:resetTelegramApi');
    const switchToB = () => handlers.get('session:switchAccount')(null, 'b');
    const logout = handlers.get('session:signOut');
    await Promise.all([reset(), switchToB(), logout()]);
    assert.equal(controller.getState().activeAccountId, 'a');
    assert.ok(!new AccountManager(dir).getAccount('a').signedOut);
    await Promise.all([switchToB(), reset(), logout()]);
    assert.equal(controller.getState().activeAccountId, 'b');
    await Promise.all([logout(), reset()]);
    assert.deepEqual(cleared, ['a']);
  });

  for (const method of ['signOut', 'signOutTelegram']) {
    await t.test(method + ' opens login and allows only explicitly selected, signed-in accounts', async () => {
      const dir = path.join(userDataPath, method);
      const accounts = new AccountManager(dir);
      accounts.addOrUpdateAccount('a', { name: 'A' });
      accounts.addOrUpdateAccount('draft', { name: 'Mới' });
      accounts.addOrUpdateAccount('missing', { name: 'Missing' });
      accounts.addOrUpdateAccount('out', { name: 'Out', signedOut: true });
      accounts.addOrUpdateAccount('b', { name: 'B' });
      const controller = registerSessionHandlers({ userDataPath: dir });
      await controller.hydrate();
      authorize(clients.at(-1));
      await tick();
      events.length = 0;
      const indexPath = path.join(dir, 'accounts', 'a', 'index.db');
      fs.mkdirSync(path.dirname(indexPath), { recursive: true });
      fs.writeFileSync(indexPath, 'local settings');
      const originalClient = clients.at(-1);
      const action = handlers.get('session:' + method);
      const [result, duplicate] = await Promise.all([action(), action()]);
      assert.equal(duplicate.activeAccountId, 'a');
      assert.equal(originalClient.revoked, true);
      assert.equal(fs.readFileSync(indexPath, 'utf8'), 'local settings');
      assert.equal(result.activeAccountId, 'a');
      assert.ok(['telegramApiSetup', 'auth'].includes(result.phase));
      assert.deepEqual(result.accounts.map(a => a.id), ['b']);
      assert.equal(new AccountManager(dir).getAccount('a').signedOut, true);
      const count = clients.length;
      for (const id of ['a', 'out', 'missing', 'draft']) {
        const blocked = await handlers.get('session:switchAccount')(null, id);
        assert.equal(blocked.activeAccountId, 'a');
        assert.equal(clients.length, count);
      }
      await handlers.get('session:switchAccount')(null, 'b');
      assert.equal(clients.at(-1).account, 'b');
      authorize(clients.at(-1));
      await tick();
      assert.equal(controller.getState().phase, 'ready');
      const refused = await handlers.get('session:switchAccount')(null, 'a');
      assert.equal(refused.activeAccountId, 'b');
      assert.ok(!refused.accounts.some(a => a.id === 'a'));
      const last = await handlers.get('session:signOut')();
      assert.equal(last.activeAccountId, 'b');
      assert.deepEqual(last.accounts, []);
      const beforeRestart = clients.length;
      const reopened = await registerSessionHandlers({ userDataPath: dir }).hydrate();
      assert.equal(reopened.phase, 'telegramApiSetup');
      assert.equal(clients.length, beforeRestart);
    });
  }

  await t.test('an expired selection shows the real login step and can sign in again', async () => {
    const dir = path.join(userDataPath, 'expired');
    const accounts = new AccountManager(dir);
    accounts.addOrUpdateAccount('a', { name: 'A' });
    accounts.addOrUpdateAccount('older', { name: 'Older' });
    accounts.addOrUpdateAccount('b', { name: 'B' });
    const controller = registerSessionHandlers({ userDataPath: dir });
    await controller.hydrate();
    authorize(clients.at(-1));
    await tick();
    await handlers.get('session:signOut')();
    const result = await handlers.get('session:switchAccount')(null, 'b');
    assert.equal(result.activeAccountId, 'b');
    const phone = clients.at(-1).callbacks.getPhoneNumber();
    await tick();
    assert.equal(controller.getState().phase, 'auth');
    assert.equal(controller.getState().authState, 'waitPhone');
    assert.deepEqual(controller.getState().accounts.map(a => a.id), ['older']);
    await handlers.get('session:submitPhone')(null, { phone: 'test' });
    assert.equal(await phone, 'test');
    authorize(clients.at(-1));
    await tick();
    assert.equal(controller.getState().phase, 'ready');
    assert.equal(new AccountManager(dir).getAccount('b').signedOut, false);
  });
});
