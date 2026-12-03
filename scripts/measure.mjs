// Smoke test + performance measurement of the real Electron app.
//
//   npm run measure                       measure a scripted 10 s mouse gesture
//   npm run measure -- --crash=freeze     …then simulate a crash and check the recovery
//   npm run measure -- --crash=context-lost
//
// Starts the app with the Chrome DevTools Protocol (CDP) enabled, waits for the first frames,
// moves the mouse through the web (holding the button for a while to open a card), and
// prints JSON. It opens a real window on your screen and quits it afterwards.
// Numbers depend on the machine and display refresh rate: compare runs on the same machine.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const crashMode = process.argv.find(a => a.startsWith('--crash='))?.split('=')[1];
const PORT = 9333, GESTURE_MS = 10000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE; // set by some editors/terminals; would start Electron as plain Node
const electron = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron');
const app = spawn(electron, ['.', `--remote-debugging-port=${PORT}`], { cwd: root, env, shell: process.platform === 'win32' });
let log = '';
app.stdout.on('data', d => { log += d; });
app.stderr.on('data', d => { log += d; });

async function connect() {
  for (let i = 0; i < 80; i++) {
    await sleep(250);
    try {
      const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = pages.find(t => t.type === 'page' && t.url.startsWith('app://'));
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
        return ws;
      }
    } catch { /* app still starting */ }
  }
  throw new Error('App did not open a page within 20 s');
}

const out = {};
try {
  const ws = await connect();
  let id = 0;
  const pending = new Map(), errors = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m.error); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  const metrics = async () => Object.fromEntries((await send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));

  await send('Runtime.enable');
  await send('Performance.enable');
  await sleep(3000); // let startup work (shader compile, first GC) settle

  // Allocation rate: sampling heap profiler, including objects already garbage-collected.
  await send('HeapProfiler.enable');
  await send('HeapProfiler.startSampling', { samplingInterval: 512, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  const m0 = await metrics(), f0 = await evaluate('dataWeb.watchdog.frameCount');
  const [w, h] = await evaluate('[innerWidth, innerHeight]');
  const t0 = Date.now();
  let pressed = false;
  while (Date.now() - t0 < GESTURE_MS) {
    const t = (Date.now() - t0) / 1000;
    const x = w / 2 + Math.cos(t * 0.8) * w * 0.3, y = h / 2 + Math.sin(t * 1.1) * h * 0.25;
    const press = t > 3 && t < 7; // hold the button for 4 s → opens a material card
    if (press !== pressed) {
      pressed = press;
      await send('Input.dispatchMouseEvent', { type: press ? 'mousePressed' : 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: press ? 'left' : 'none', buttons: press ? 1 : 0 });
    await sleep(16);
  }
  const m1 = await metrics(), f1 = await evaluate('dataWeb.watchdog.frameCount');
  const profile = (await send('HeapProfiler.stopSampling')).profile;
  const totalBytes = node => node.selfSize + node.children.reduce((a, c) => a + totalBytes(c), 0);
  const secs = m1.Timestamp - m0.Timestamp, frames = f1 - f0;

  Object.assign(out, {
    fps: +(frames / secs).toFixed(1),
    jsMsPerFrame: +((m1.ScriptDuration - m0.ScriptDuration) * 1000 / frames).toFixed(3),
    allocKBPerSec: +(totalBytes(profile.head) / 1024 / secs).toFixed(1),
    layoutsPerSec: +((m1.LayoutCount - m0.LayoutCount) / secs).toFixed(1),
    heapMB: +(m1.JSHeapUsedSize / 1048576).toFixed(1),
    cardOpened: await evaluate('[...document.querySelectorAll(".card")].some(c => c.querySelector("h2").textContent !== "")'),
    // Loads the hand model the same way src/hands.js does (no camera needed).
    handModel: await evaluate(`(async () => { try {
      const mp = new URL('./vendor/mediapipe', location.href).href;
      const vision = await import(mp + '/vision_bundle.mjs');
      const fileset = await vision.FilesetResolver.forVisionTasks(mp + '/wasm');
      await vision.HandLandmarker.createFromOptions(fileset, { baseOptions: {
        modelAssetPath: new URL('./vendor/models/hand_landmarker.task', location.href).href, delegate: 'GPU' },
        runningMode: 'VIDEO', numHands: 2 });
      return 'loaded'; } catch (e) { return 'FAILED: ' + e.message; } })()`),
    pageErrors: errors,
  });

  if (crashMode) {
    const before = log.length, start = Date.now();
    await evaluate(`dataWeb.simulateCrash(${JSON.stringify(crashMode)})`);
    while (Date.now() - start < 15000 && !/Completing window swap/.test(log.slice(before))) await sleep(100);
    const swap = log.slice(before).match(/Completing window swap \(([^)]+)\)/);
    out.crash = { mode: crashMode, recovered: !!swap, trigger: swap?.[1] ?? null, ms: swap ? Date.now() - start : null };
  }
  ws.close();
} catch (err) {
  out.failure = err.message;
}

const stamp = re => Date.parse(log.match(re)?.[1]);
out.startupMs = stamp(/\[Watchdog (\S+)\] \[INFO\] Active window rendered first/) - stamp(/\[Watchdog (\S+)\] \[INFO\] PowerSaveBlocker/);
out.mainProcessErrors = log.split('\n').filter(l => /\[ERROR\]/.test(l));
app.kill();
console.log(JSON.stringify(out, null, 2));
process.exit(out.failure ? 1 : 0);
