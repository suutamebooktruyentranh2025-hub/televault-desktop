const fs = require('fs');
const path = require('path');
const { BrowserWindow } = require('electron');
const { serializeEntry } = require('../../vault/listing');

const activeSearchBySender = new WeakMap();

function beginVaultSearch(sender) {
  if (!sender) return () => false;
  const request = {};
  activeSearchBySender.set(sender, request);
  return () => sender.isDestroyed() || activeSearchBySender.get(sender) !== request;
}

/** @param {string} dir @returns {Array<{ rel: string, full: string }>} */
function walkFilesEntries(dir, prefix = '') {
  /** @type {Array<{ rel: string, full: string }>} */
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (fs.statSync(full).isDirectory()) out.push(...walkFilesEntries(full, rel));
    else out.push({ rel: rel.replace(/\\/g, '/'), full });
  }
  return out;
}

function safeSend(win, channel, ...args) {
  try {
    if (!win || typeof win.isDestroyed !== 'function' || win.isDestroyed()) return;
    const wc = win.webContents;
    if (!wc || typeof wc.isDestroyed !== 'function' || wc.isDestroyed()) return;
    if (typeof wc.isCrashed === 'function' && wc.isCrashed()) return;
    wc.send(channel, ...args);
  } catch {
    // Render frame was disposed before WebFrameMain could be accessed (e.g. reload, navigation, close)
  }
}

function safeBroadcast(channel, ...args) {
  if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== 'function') return;
  for (const win of BrowserWindow.getAllWindows()) {
    safeSend(win, channel, ...args);
  }
}

function broadcastVaultChanged() {
  safeBroadcast('vault:changed');
}

function broadcastTransfersChanged() {
  safeBroadcast('transfers:changed');
}

function broadcastSharedVaultsChanged() {
  safeBroadcast('sharedVault:changed');
}

function broadcastTrashProgress(payload) {
  safeBroadcast('vault:trashProgress', payload);
}

function broadcastDeleteProgress(payload) {
  safeBroadcast('vault:deleteProgress', payload);
}

function broadcastMoveProgress(payload) {
  safeBroadcast('vault:moveProgress', payload);
}

module.exports = {
  beginVaultSearch,
  serializeEntry,
  walkFilesEntries,
  safeSend,
  safeBroadcast,
  broadcastVaultChanged,
  broadcastTransfersChanged,
  broadcastSharedVaultsChanged,
  broadcastTrashProgress,
  broadcastDeleteProgress,
  broadcastMoveProgress,
};

