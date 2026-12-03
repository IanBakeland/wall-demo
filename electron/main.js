// Electron main process: owns the wall window and keeps it alive 24/7.
//
// The renderer (index.html + src/) sends a heartbeat every second. If heartbeats stop,
// the renderer crashes, or the GPU process dies, we build a *new* hidden window, wait
// until it has drawn real particles, show it on top, and only then destroy the old one.
// Visitors therefore never see a blank screen during recovery ("shadow window swap").
const { app, BrowserWindow, ipcMain, protocol, session, powerSaveBlocker } = require('electron');
const path = require('path');
const { handleRequest } = require('./protocol');

const ROOT = path.join(__dirname, '..');

// ─── Chromium flags for an unattended exhibition wall ───────────────────────
app.commandLine.appendSwitch('ignore-gpu-blocklist');              // use the GPU even on "blocklisted" drivers
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('disable-renderer-backgrounding');    // keep full speed when not focused
app.commandLine.appendSwitch('disable-background-timer-throttling'); // watchdog timers must keep ticking
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows'); // the hidden replacement window must render
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Must be registered before app 'ready'. `standard` + `secure` make app:// behave like https,
// which ES modules, fetch, WebAssembly streaming and getUserMedia (camera) require.
protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

const WATCHDOG = {
  checkIntervalMs: 1500,       // how often we check renderer health
  heartbeatTimeoutMs: 6500,    // no heartbeat for this long = frozen renderer
  startupGraceMs: 12000,       // max time for the first window to render its first frame
  swapReadyTimeoutMs: 4500,    // show the replacement anyway if its first frame takes longer
  minRestartCooldownMs: 2500,  // avoid restart storms
  maxHighResFailures: 2,       // after this many GPU failures, drop from 448² (200k) to 256² (65k) particles
  stableAfterMs: 15000,        // running this long without trouble resets the GPU failure counter
};
const BG_COLOR = { dark: '#1f1f26', light: '#ece6d3' }; // matches the CSS backgrounds, avoids a flash

let activeWindow = null;
let replacementWindow = null;
let finalizePendingSwap = null; // set while a replacement window is waiting for its first frame
let watchdogTimer = null;
let powerSaveId = null;
let isQuitting = false;

const state = {
  lastHeartbeat: Date.now(),
  windowCreatedAt: Date.now(),
  firstFrameReceived: false,
  restartInProgress: false,
  lastRestartAt: 0,
  restartCount: 0,
  consecutiveGpuFailures: 0,
  particleSize: 448,
  theme: 'dark',
};

function log(level, msg, meta = {}) {
  const extra = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  console.log(`[Watchdog ${new Date().toISOString()}] [${level.toUpperCase()}] ${msg}${extra}`);
}

// The renderer reads these query parameters on startup (see src/config.js).
function appUrl() {
  const params = new URLSearchParams({
    n: state.particleSize,
    theme: state.theme,
    restarts: state.restartCount,
  });
  return `app://bundle/index.html?${params}`;
}

// ─── Windows ────────────────────────────────────────────────────────────────
function createWallWindow({ show = false, bounds = null, fullscreen = false } = {}) {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    ...bounds,
    fullscreen,
    show,
    backgroundColor: BG_COLOR[state.theme],
    autoHideMenuBar: true,
    title: 'Data Web · Architect@Work',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  // Only the visible window may trigger a restart; a crashing replacement is caught
  // by the swap timeout + heartbeat check instead.
  const isActive = () => !isQuitting && win === activeWindow;

  win.webContents.on('render-process-gone', (_e, details) => {
    if (!isActive()) return;
    log('error', 'Renderer process gone', details);
    triggerSeamlessRestart(`render-process-gone:${details.reason}`);
  });
  win.webContents.on('unresponsive', () => {
    if (!isActive()) return;
    log('warn', 'Window became unresponsive');
    triggerSeamlessRestart('window-unresponsive');
  });
  win.webContents.on('did-fail-load', (_e, errorCode, errorDescription) => {
    if (!isActive()) return;
    log('error', 'Window failed to load', { errorCode, errorDescription });
    setTimeout(() => { if (!win.isDestroyed()) win.loadURL(appUrl()); }, 500);
  });

  // Fullscreen is handled here (not in the page) because only the main process can
  // toggle native fullscreen. preventDefault() stops the key from reaching the page.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const plainF = input.key.toLowerCase() === 'f' && !input.control && !input.meta && !input.alt;
    if (input.key === 'F11' || plainF) {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      win.setFullScreen(false);
      event.preventDefault();
    }
  });

  win.on('closed', () => {
    if (win === activeWindow) activeWindow = null;
    if (win === replacementWindow) replacementWindow = null;
  });

  win.loadURL(appUrl());
  return win;
}

/**
 * Shadow window swap: build a hidden replacement with the same bounds, wait for its
 * 'watchdog:first-frame' message (or a timeout), show it, then destroy the old window.
 * The old window keeps showing its last frame the whole time, so the screen never blanks.
 */
function triggerSeamlessRestart(reason = 'unknown') {
  if (isQuitting) return;
  const now = Date.now();
  if (state.restartInProgress || now - state.lastRestartAt < WATCHDOG.minRestartCooldownMs) {
    log('info', `Restart skipped (in progress or cooling down): ${reason}`);
    return;
  }
  state.restartInProgress = true;
  state.lastRestartAt = now;
  state.restartCount += 1;

  // Repeated GPU trouble usually means the machine can't sustain 200k particles: degrade gracefully.
  if (/gpu|context-lost|webgl/.test(reason)) {
    state.consecutiveGpuFailures += 1;
    if (state.consecutiveGpuFailures >= WATCHDOG.maxHighResFailures && state.particleSize > 256) {
      state.particleSize = 256;
      log('warn', 'Falling back to 256² particles after repeated GPU errors');
    }
  }
  log('warn', `Seamless restart #${state.restartCount}`, { reason });

  const oldWin = activeWindow && !activeWindow.isDestroyed() ? activeWindow : null;
  const nextWin = createWallWindow({
    show: !oldWin, // nothing on screen to hide behind → show straight away
    bounds: oldWin ? oldWin.getBounds() : null,
    fullscreen: oldWin ? oldWin.isFullScreen() : false,
  });
  replacementWindow = nextWin;

  let swapped = false;
  const finalize = (trigger) => {
    if (swapped || isQuitting) return;
    swapped = true;
    clearTimeout(fallbackTimer);
    finalizePendingSwap = null;
    state.restartInProgress = false;
    if (nextWin.isDestroyed()) return;

    log('info', `Completing window swap (${trigger})`);
    activeWindow = nextWin;
    replacementWindow = null;
    state.windowCreatedAt = state.lastHeartbeat = Date.now();
    state.firstFrameReceived = true;
    nextWin.setBackgroundColor(BG_COLOR[state.theme]);
    nextWin.show();
    nextWin.focus();
    // Small delay so the compositor has shown the new window before the old one disappears.
    if (oldWin) setTimeout(() => { if (!oldWin.isDestroyed()) oldWin.destroy(); }, 120);
  };
  const fallbackTimer = setTimeout(() => finalize('timeout-fallback'), WATCHDOG.swapReadyTimeoutMs);
  finalizePendingSwap = finalize;
  if (!oldWin) nextWin.once('ready-to-show', () => finalize('ready-to-show'));
}

function startWatchdogLoop() {
  clearInterval(watchdogTimer);
  watchdogTimer = setInterval(() => {
    if (isQuitting || state.restartInProgress) return;
    if (!activeWindow || activeWindow.isDestroyed()) {
      log('warn', 'No active window, creating one');
      triggerSeamlessRestart('missing-active-window');
      return;
    }
    const now = Date.now();
    const sinceCreated = now - state.windowCreatedAt;
    const sinceHeartbeat = now - state.lastHeartbeat;
    if (!state.firstFrameReceived && sinceCreated > WATCHDOG.startupGraceMs) {
      log('error', `Startup timeout (${sinceCreated}ms without a first frame)`);
      triggerSeamlessRestart('startup-timeout');
    } else if (state.firstFrameReceived && sinceHeartbeat > WATCHDOG.heartbeatTimeoutMs) {
      log('error', `Heartbeat missed for ${sinceHeartbeat}ms`);
      triggerSeamlessRestart('heartbeat-timeout');
    }
  }, WATCHDOG.checkIntervalMs);
}

// ─── IPC from the renderer watchdog (see electron/preload.js) ───────────────
ipcMain.on('watchdog:heartbeat', (event, payload = {}) => {
  if (BrowserWindow.fromWebContents(event.sender) !== activeWindow) return;
  state.lastHeartbeat = Date.now();
  state.firstFrameReceived = true;
  if (payload.theme && payload.theme !== state.theme && BG_COLOR[payload.theme]) {
    state.theme = payload.theme;
    activeWindow.setBackgroundColor(BG_COLOR[state.theme]);
  }
  if (state.consecutiveGpuFailures > 0 && Date.now() - state.windowCreatedAt > WATCHDOG.stableAfterMs) {
    state.consecutiveGpuFailures = 0;
  }
});

ipcMain.on('watchdog:first-frame', (event, payload = {}) => {
  const sender = BrowserWindow.fromWebContents(event.sender);
  if (BG_COLOR[payload.theme]) state.theme = payload.theme;
  if (sender && sender === replacementWindow && finalizePendingSwap) {
    finalizePendingSwap('first-frame-rendered');
  } else if (sender && sender === activeWindow) {
    state.firstFrameReceived = true;
    state.lastHeartbeat = Date.now();
    if (!activeWindow.isVisible()) { activeWindow.show(); activeWindow.focus(); }
    log('info', 'Active window rendered first frame', payload);
  }
});

ipcMain.on('watchdog:request-restart', (_e, { reason } = {}) => {
  log('warn', `Renderer requested restart: ${reason}`);
  triggerSeamlessRestart(`renderer-request:${reason || 'unspecified'}`);
});

ipcMain.on('watchdog:log', (_e, { level = 'info', message = '', meta = {} } = {}) => {
  log(level, `[Renderer] ${message}`, meta);
});

// ─── App lifecycle ──────────────────────────────────────────────────────────
app.whenReady().then(() => {
  protocol.handle('app', async (request) => {
    const response = await handleRequest(ROOT, request);
    if (!response.ok) log('error', `app:// ${response.status} for ${request.url}`);
    return response;
  });

  // Grant the camera (MediaPipe hand tracking) without a permission pop-up covering the wall.
  const allowed = new Set(['media', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  powerSaveId = powerSaveBlocker.start('prevent-display-sleep');
  log('info', `PowerSaveBlocker active (id=${powerSaveId})`);

  activeWindow = createWallWindow({ show: true });
  state.windowCreatedAt = state.lastHeartbeat = Date.now();
  startWatchdogLoop();
});

// The GPU process is shared by all windows; if it dies, WebGL is gone everywhere.
app.on('child-process-gone', (_e, details) => {
  if (isQuitting) return;
  log('error', `Child process gone: ${details.type} (${details.reason})`, details);
  if (details.type === 'GPU') triggerSeamlessRestart(`gpu-process-gone:${details.reason}`);
});

app.on('before-quit', () => {
  isQuitting = true;
  clearInterval(watchdogTimer);
  if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) powerSaveBlocker.stop(powerSaveId);
});

// Kiosk behaviour: closing the window does not quit (the watchdog reopens it). Quit with Cmd/Ctrl+Q.
app.on('window-all-closed', () => {
  if (isQuitting) app.quit();
});

process.on('uncaughtException', (err) => {
  log('error', `Uncaught exception in main process: ${err.message}`, { stack: err.stack });
  if (!isQuitting && (!activeWindow || activeWindow.isDestroyed())) triggerSeamlessRestart('main-uncaught-exception');
});
process.on('unhandledRejection', (reason) => {
  log('error', `Unhandled rejection in main process: ${String(reason)}`);
});
