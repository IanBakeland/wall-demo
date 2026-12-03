// Bridge between the sandboxed page and the main process. With contextIsolation the page
// cannot use Node/Electron directly; it only gets this small `window.electronWatchdog` API.
// In a normal browser this object is missing and src/watchdog.js falls back to reloading.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronWatchdog', {
  sendHeartbeat: (payload) => ipcRenderer.send('watchdog:heartbeat', payload),
  notifyFirstFrame: (payload) => ipcRenderer.send('watchdog:first-frame', payload),
  requestRestart: (reason) => ipcRenderer.send('watchdog:request-restart', { reason }),
  log: (level, message, meta) => ipcRenderer.send('watchdog:log', { level, message, meta }),
});
