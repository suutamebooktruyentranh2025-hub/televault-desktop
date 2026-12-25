const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

class AccountManager {
  constructor(userDataPath) {
    this.userDataPath = userDataPath;
    this.accountsFile = path.join(userDataPath, 'accounts.json');
    this.state = this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.accountsFile)) {
        this._migrateLegacyData();
      }
      if (fs.existsSync(this.accountsFile)) {
        const raw = fs.readFileSync(this.accountsFile, 'utf8');
        return JSON.parse(raw);
      }
    } catch (e) {
      console.error('[AccountManager] failed to load accounts', e);
    }
    return { activeId: null, accounts: {} };
  }

  _migrateLegacyData() {
    try {
      const oldTd = path.join(this.userDataPath, 'td');
      const oldDb = path.join(this.userDataPath, 'index.db');
      const oldApi = path.join(this.userDataPath, 'televault-tg-api-default_user.json');
      
      // If legacy data exists
      if (fs.existsSync(oldTd) || fs.existsSync(oldDb) || fs.existsSync(oldApi)) {
        console.log('[AccountManager] Migrating legacy data to default account...');
        const defaultPath = path.join(this.userDataPath, 'accounts', 'default');
        fs.mkdirSync(defaultPath, { recursive: true });
        
        if (fs.existsSync(oldTd)) fs.renameSync(oldTd, path.join(defaultPath, 'td'));
        if (fs.existsSync(oldDb)) fs.renameSync(oldDb, path.join(defaultPath, 'index.db'));
        if (fs.existsSync(oldApi)) {
          fs.renameSync(oldApi, path.join(this.userDataPath, 'televault-tg-api-default.json'));
        }
        
        const state = {
          activeId: 'default',
          accounts: {
            'default': { id: 'default', name: 'Legacy Account' }
          }
        };
        fs.writeFileSync(this.accountsFile, JSON.stringify(state, null, 2), 'utf8');
      }
    } catch (e) {
      console.error('[AccountManager] Legacy migration failed', e);
    }
  }

  _save() {
    try {
      fs.mkdirSync(this.userDataPath, { recursive: true });
      fs.writeFileSync(this.accountsFile, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (e) {
      console.error('[AccountManager] failed to save accounts', e);
    }
  }

  getActiveAccountId() {
    return this.state.activeId;
  }

  getAccount(id) {
    return this.state.accounts[id] || null;
  }

  isSelectable(account) {
    if (!account || account.signedOut || account.previousAccountId) return false;
    // Earlier versions saved just { id, name: 'Mới' } before login.
    // Telegram profiles include additional fields even when the username is empty.
    return account.name !== 'Mới' || Object.keys(account).some(key => key !== 'id' && key !== 'name');
  }

  getAccounts() {
    // The active draft is needed by the login screen to cancel an in-progress addition.
    return Object.values(this.state.accounts).filter(account =>
      !account.signedOut && (account.id === this.state.activeId || this.isSelectable(account))
    );
  }

  addOrUpdateAccount(id, payload = {}) {
    const accountId = id || randomUUID();
    const existing = this.state.accounts[accountId] || {};
    this.state.accounts[accountId] = { ...existing, id: accountId, ...payload };
    if (!this.state.activeId) {
      this.state.activeId = accountId;
    }
    this._save();
    return this.state.accounts[accountId];
  }

  beginAccountAddition() {
    const previousAccountId = this.getActiveAccountId();
    const current = this.getAccount(previousAccountId);
    if (current?.previousAccountId) return current;
    const draft = { id: randomUUID(), name: 'Mới', previousAccountId };
    this.state.accounts[draft.id] = draft;
    this.state.activeId = draft.id;
    this._save();
    return draft;
  }

  finishAccountAddition() {
    const current = this.getAccount(this.getActiveAccountId());
    if (!current) return;
    if (!current.signedOut && (current.loginCompleted || (!current.previousAccountId && current.name !== 'Mới'))) return;
    current.signedOut = false;
    delete current.previousAccountId;
    current.loginCompleted = true;
    this._save();
  }

  cancelAccountAddition(draftId, previousId) {
    if (!previousId || previousId === draftId || this.getActiveAccountId() !== draftId ||
        this.getAccount(draftId)?.previousAccountId !== previousId || !this.isSelectable(this.getAccount(previousId))) {
      return false;
    }
    this.state.activeId = previousId;
    return this.deleteAccount(draftId);
  }

  setActiveAccount(id) {
    if (this.isSelectable(this.state.accounts[id])) {
      this.state.activeId = id;
      this._save();
      return true;
    }
    return false;
  }

  deleteAccount(id) {
    if (this.state.accounts[id]) {
      delete this.state.accounts[id];
      if (this.state.activeId === id) {
        this.state.activeId = this.getAccounts()[0]?.id ?? null;
      }
      this._save();
      return true;
    }
    return false;
  }

  removeAccountData(id) {
    const trimmed = String(id || '').trim();
    if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed === '.' || trimmed === '..') {
      return false;
    }
    try {
      const accountDir = path.join(this.userDataPath, 'accounts', trimmed);
      fs.rmSync(accountDir, { recursive: true, force: true });
      return true;
    } catch (e) {
      console.error('[AccountManager] failed to remove account data:', e);
      return false;
    }
  }
}

module.exports = { AccountManager };
