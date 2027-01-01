const { app, BrowserWindow, shell, dialog } = require('electron');
const path = require('path');
const { createStaticServer } = require('./static-server');

const DEFAULT_PORT = 58321;
const PORT_STRIDE = 10;
const PREFERRED_PORT = Number.parseInt(process.env.DESKTOP_PORT || String(DEFAULT_PORT), 10);
const PUBLIC_DIR = path.join(__dirname, 'public');
let baseOrigin = `http://127.0.0.1:${DEFAULT_PORT}`;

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
    if (isHttpUrl(navigateUrl) && new URL(navigateUrl).origin !== baseOrigin) {
      event.preventDefault();
      shell.openExternal(navigateUrl).catch(() => {});
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  win.loadURL(`${baseOrigin}/`);
}

let mainWindow = null;

function listenOnPort(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

function startServer() {
  const start =
    Number.isFinite(PREFERRED_PORT) && PREFERRED_PORT > 0 ? PREFERRED_PORT : DEFAULT_PORT;
  const lastPort = start + PORT_STRIDE - 1;
  const tried = [];

  return (async () => {
    for (let port = start; port <= lastPort; port += 1) {
      const server = createStaticServer(PUBLIC_DIR, `http://127.0.0.1:${port}`);
      try {
        await listenOnPort(server, port);
        return { server, port };
      } catch (error) {
        if (error && error.code === 'EADDRINUSE') {
          tried.push(port);
          continue;
        }
        throw error;
      }
    }

    const error = new Error(
      `Could not bind a desktop port. Tried: ${tried.join(', ') || `${start}-${lastPort}`}.`
    );
    error.code = 'DESKTOP_PORT_EXHAUSTED';
    error.ports = tried;
    throw error;
  })();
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
      const { port } = await startServer();
      baseOrigin = `http://127.0.0.1:${port}`;
      createWindow();
    } catch (error) {
      const tried = error.ports && error.ports.length ? error.ports.join(', ') : '58321-58330';
      dialog.showErrorBox(
        'Studious-Ai',
        `Could not start the local app server.\n\n${error.message}\n\nTried ports: ${tried}.\nFree one of these ports or set DESKTOP_PORT to a preferred port.`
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