const { app, BrowserWindow, shell, dialog } = require('electron');
const path = require('path');
const { createStaticServer } = require('./static-server');

const PORT = 58321;
const PUBLIC_DIR = path.join(__dirname, 'public');
const BASE_ORIGIN = `http://127.0.0.1:${PORT}`;

const server = createStaticServer(PUBLIC_DIR, BASE_ORIGIN);

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Studious-Ai',
    icon: path.join(__dirname, 'icon.png'),
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  // External links (meeting Join links, etc.) open in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, navigateUrl) => {
    if (isHttpUrl(navigateUrl) && new URL(navigateUrl).origin !== BASE_ORIGIN) {
      event.preventDefault();
      shell.openExternal(navigateUrl).catch(() => {});
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  win.loadURL(`${BASE_ORIGIN}/`);
}

let mainWindow = null;

function startServer() {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) {
      createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    app.setName('Studious-Ai');
    try {
      await startServer();
      createWindow();
    } catch (error) {
      dialog.showErrorBox(
        'Studious-Ai',
        `Could not start the local app server on port ${PORT}.\n\n${error.message}`
      );
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    } else {
      createWindow();
    }
  });
}