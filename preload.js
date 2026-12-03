const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronWatchdog', {
  sendHeartbeat: (payload) => ipcRenderer.send('watchdog:heartbeat', payload),
  notifyFirstFrame: (payload) => ipcRenderer.send('watchdog:first-frame', payload),
  requestRestart: (reason) => ipcRenderer.send('watchdog:request-restart', { reason }),
  log: (level, message, meta) => ipcRenderer.send('watchdog:log', { level, message, meta }),
  onPrepareSwap: (callback) => ipcRenderer.on('watchdog:prepare-swap', (_event, data) => callback(data)),
});

