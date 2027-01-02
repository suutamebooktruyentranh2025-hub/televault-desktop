const { app, BrowserWindow, ipcMain, shell, protocol, net, nativeImage, clipboard } = require('electron');
const os = require('os');
const path = require('path');
const { resolveTvLocalFilePath } = require('./lib/protocol/tvLocalProtocol');

const isDev = !app.isPackaged;

const appIconPath = path.join(__dirname, 'assets', 'icon.png');

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: 'TeleVault',
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.on('app-command', (_event, command) => {
    if (command === 'browser-backward' || command === 'browser-forward') {
      win.webContents.send('window:navigate', command === 'browser-backward' ? 'back' : 'forward');
    }
  });

  if (process.platform === 'darwin') {
    win.on('swipe', (_event, direction) => {
      if (direction === 'left' || direction === 'right') {
        win.webContents.send('window:navigate', direction === 'left' ? 'back' : 'forward');
      }
    });
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Resilience: Auto-retry loading when Vite/localhost or network drops (e.g. after OS sleep/wake)
  let retryTimer = null;
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.warn(`[Window] did-fail-load: code ${errorCode} (${errorDescription}) for ${validatedURL}`);
    if (isDev && validatedURL.includes('localhost:5173')) {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        if (!win.isDestroyed()) {
          console.log('[Window] Retrying to load dev server URL...');
          win.loadURL('http://localhost:5173').catch(() => {});
        }
      }, 1500);
    }
  });

  // Resilience: Handle renderer crash, V8 heap exhaustion, or OS killed process
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Window] render-process-gone:', details);
    if (!win.isDestroyed()) {
      if (details.reason !== 'clean-exit') {
        console.warn(`[Window] Renderer crashed (${details.reason}), reloading in 1s...`);
        setTimeout(() => {
          if (!win.isDestroyed()) {
            if (isDev) {
              win.loadURL('http://localhost:5173').catch(() => {});
            } else {
              win.loadFile(path.join(__dirname, '..', 'dist', 'index.html')).catch(() => {});
            }
          }
        }, 1000);
      }
    }
  });

  win.webContents.on('unresponsive', () => {
    console.warn('[Window] WebContents became unresponsive (long-running synchronous task).');
  });

  win.webContents.on('responsive', () => {
    console.log('[Window] WebContents became responsive again.');
  });

  win.on('closed', () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  });

  if (isDev) {
    win.loadURL('http://localhost:5173');
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  return win;
}

app.whenReady().then(async () => {
  if (process.platform === 'darwin' && app.dock && require('fs').existsSync(appIconPath)) {
    const iconImage = nativeImage.createFromPath(appIconPath);
    if (!iconImage.isEmpty()) {
      app.dock.setIcon(iconImage);
    }
  }

  protocol.handle('tv-local', (request) => {
    const result = resolveTvLocalFilePath(request.url, [app.getPath('userData'), os.tmpdir()]);
    if (!result.ok) {
      return new Response(result.status === 403 ? 'Forbidden' : 'Bad Request', { status: result.status });
    }
    return net.fetch(result.fileUrl);
  });

  // Register IPC handlers once, outside createWindow to prevent duplicate registration on macOS activate
  ipcMain.on('window:minimize', () => BrowserWindow.getFocusedWindow()?.minimize());
  ipcMain.on('window:maximize', () => {
    const win = BrowserWindow.getFocusedWindow();
    if (win?.isMaximized()) win.unmaximize();
    else win?.maximize();
  });
  ipcMain.on('window:close', () => BrowserWindow.getFocusedWindow()?.close());

  ipcMain.handle('shell:openExternal', async (_evt, { url }) => {
    const target = String(url || '').trim();
    if (!target || !/^(https?:|mailto:)/i.test(target)) {
      return { ok: false, error: 'invalid_url' };
    }
    await shell.openExternal(target);
    return { ok: true };
  });

  ipcMain.handle('shell:pickDirectory', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const result = await require('electron').dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return { ok: false };
    return { ok: true, path: result.filePaths[0] };
  });

  ipcMain.handle('shell:readClipboardText', () => String(clipboard.readText() || ''));

  ipcMain.handle('shell:showItemInFolder', async (_evt, { path: targetPath } = {}) => {
    const fs = require('fs');
    const resolved = typeof targetPath === 'string' ? targetPath.trim() : '';
    if (resolved && fs.existsSync(resolved)) {
      shell.showItemInFolder(resolved);
      return { ok: true };
    }
    const downloadsDir = app.getPath('downloads');
    await shell.openPath(downloadsDir);
    return { ok: true, fallback: true };
  });

  const { registerSessionHandlers } = require('./lib/ipc/sessionHandlers');
  const sessionController = registerSessionHandlers({ userDataPath: app.getPath('userData') });
  createWindow();

  let isQuitting = false;
  app.on('before-quit', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    Promise.resolve(sessionController.shutdown())
      .catch((e) => console.error('[Shutdown error]', e))
      .finally(() => app.quit());
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
