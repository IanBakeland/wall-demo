// In-page watchdog (layer 1 of the recovery system; layer 2 lives in electron/main.js).
//
// Every second it saves the app state, checks that the render loop is still running, that
// WebGL still has a context, that FPS and memory are healthy, and sends a heartbeat to the
// Electron main process. When something is wrong it asks main for a seamless window swap.
// In a plain browser (no Electron) it reloads the page instead.
import { clamp } from './utils.js';

const STORAGE_KEY = 'aaw_wall_watchdog_state_v1';
const STALL_MS = 3500;            // no frame for this long = render loop stalled
const LOW_FPS = 3, LOW_FPS_SECONDS = 8;
const HEAP_LIMIT_RATIO = 0.88;    // restart *before* Chromium runs out of JS memory

/** Persist state so a restarted window continues where the old one stopped. */
export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ts: Date.now(), ...state }));
  } catch { /* storage full or disabled: losing memory is better than crashing the wall */ }
}

export function loadState(nodeCount) {
  try {
    return parseSavedState(localStorage.getItem(STORAGE_KEY), nodeCount);
  } catch {
    return null;
  }
}

/**
 * Validates saved JSON field by field: storage can hold data from an older version or be
 * corrupted, and a bad value must never stop the wall from starting. Unknown or invalid
 * fields are dropped; node data is only used if the number of materials still matches.
 */
export function parseSavedState(raw, nodeCount) {
  if (!raw) return null;
  let s;
  try { s = JSON.parse(raw); } catch { return null; }
  if (!s || typeof s !== 'object') return null;
  const out = {};
  if (s.theme === 'dark' || s.theme === 'light') out.theme = s.theme;
  for (const key of ['mirror', 'panelHidden', 'debug', 'trackOn']) {
    if (typeof s[key] === 'boolean') out[key] = s[key];
  }
  if (Array.isArray(s.nodes) && s.nodes.length === nodeCount) {
    out.nodes = s.nodes.map(n => ({
      mem: Number.isFinite(n?.mem) ? clamp(n.mem, 0, 1) : 0,
      opens: Number.isInteger(n?.opens) && n.opens >= 0 ? n.opens : 0,
    }));
  }
  return out;
}

/**
 * @param renderer    THREE.WebGLRenderer, to check for a lost context
 * @param canvas      the WebGL canvas, for context-loss events
 * @param restartCount how often this session already recovered (from the URL)
 * @param getFps / getTheme  live values for the heartbeat
 * @param persist     saves the current app state (called every second and before a restart)
 * @param setMsg      shows a message in the panel
 */
export function createWatchdog({ renderer, canvas, restartCount, getFps, getTheme, persist, setMsg }) {
  const electron = window.electronWatchdog; // undefined in a normal browser
  const watchdog = {
    lastFrameTime: performance.now(),
    frameCount: 0,
    firstFrameSent: false,
    lowFpsSeconds: 0,
    restarting: false,
    simulatedFreeze: false,
    status: restartCount > 0 ? `active (${restartCount}× recovered)` : 'active',
  };

  function recover(reason) {
    if (watchdog.restarting) return;
    watchdog.restarting = true;
    watchdog.status = `recovering (${reason})…`;
    persist();
    if (electron) {
      electron.log('warn', `Triggering recovery: ${reason}`);
      electron.requestRestart(reason);
    } else {
      const next = new URL(location.href);
      next.searchParams.set('restarts', String(restartCount + 1));
      next.searchParams.set('theme', getTheme());
      location.replace(next.href);
    }
  }

  // GPU driver reset, sleep/wake, or too much VRAM: WebGL is gone and cannot be trusted
  // to restore itself with all GPGPU textures intact, so we rebuild from scratch.
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    recover('webgl-context-lost');
  });
  canvas.addEventListener('webglcontextcreationerror', () => recover('webgl-context-creation-error'));

  window.addEventListener('error', e => {
    electron?.log('error', `Uncaught error: ${e.message}`);
    // Only restart if the error actually stopped rendering; harmless errors are just logged.
    if (performance.now() - watchdog.lastFrameTime > 1500) recover(`runtime-error:${e.message || 'unknown'}`);
  });
  window.addEventListener('unhandledrejection', e => {
    electron?.log('error', `Unhandled rejection: ${String(e.reason)}`);
  });

  setInterval(() => {
    if (watchdog.restarting) return;
    persist();

    const gl = renderer.getContext();
    if (!gl || gl.isContextLost()) return recover('gl-context-lost-check');

    const frameAge = performance.now() - watchdog.lastFrameTime;
    if (frameAge > STALL_MS) return recover(`render-loop-stalled-${Math.round(frameAge)}ms`);

    watchdog.lowFpsSeconds = getFps() < LOW_FPS ? watchdog.lowFpsSeconds + 1 : 0;
    if (watchdog.lowFpsSeconds >= LOW_FPS_SECONDS) return recover('sustained-low-fps');

    const mem = performance.memory; // Chromium only
    if (mem?.jsHeapSizeLimit > 0 && mem.usedJSHeapSize / mem.jsHeapSizeLimit > HEAP_LIMIT_RATIO) {
      return recover('preventive-heap-limit');
    }

    electron?.sendHeartbeat({ fps: Math.round(getFps()), frameCount: watchdog.frameCount, theme: getTheme(), restarts: restartCount });
  }, 1000);

  /** Call at the end of every rendered frame. */
  watchdog.frameRendered = (info) => {
    watchdog.lastFrameTime = performance.now();
    watchdog.frameCount += 1;
    // Frame 2, not 1: the first frame also compiles shaders; the second proves real rendering.
    if (!watchdog.firstFrameSent && watchdog.frameCount >= 2) {
      watchdog.firstFrameSent = true;
      electron?.notifyFirstFrame({ ...info, restarts: restartCount });
    }
  };

  /** Test hook: Shift+W or dataWeb.simulateCrash('freeze' | 'context-lost') in the console. */
  watchdog.simulateCrash = (mode = 'freeze') => {
    setMsg(`Simulating Three.js ${mode} — Watchdog will auto-recover…`);
    if (mode === 'context-lost') {
      const ext = renderer.getContext().getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
      else recover('simulated-context-loss');
    } else {
      watchdog.simulatedFreeze = true; // main loop stops scheduling frames
      setTimeout(() => recover('simulated-render-stall'), 1800);
    }
  };

  watchdog.recover = recover;
  return watchdog;
}
