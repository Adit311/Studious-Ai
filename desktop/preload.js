const { contextBridge } = require('electron');

// The app's offline build treats any non-web platform as local-storage mode.
// Expose the small Capacitor surface it checks so the same UI runs offline in
// the desktop shell without a backend or service worker.
contextBridge.exposeInMainWorld('Capacitor', {
  getPlatform: () => 'electron',
});