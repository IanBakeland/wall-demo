// Entry point of the wall. Creates every module, connects them, and runs the frame loop.
//
//   hands (mouse / MediaPipe) ──► simulation (GPU) ──► particles (render)
//          │                         ▲
//          ├──► collective memory ───┘  (materials near hands glow and are remembered)
//          ├──► cards + overlay (DOM / 2D canvas)
//          └──► sound (Web Audio)
//   watchdog: persists state every second and talks to electron/main.js
import * as THREE from 'three';
import { CFG, RESTART_COUNT } from './config.js';
import { CATEGORIES } from './data/materials.js';
import { THEMES } from './data/palette.js';
import { mulberry32, makeGauss } from './utils.js';
import { buildWeb, updateMemory } from './web.js';
import { createSimulation } from './simulation/simulation.js';
import { createParticles } from './simulation/particles.js';
import { createHands, createMouse, createTracking, updateHands } from './hands.js';
import { createCards } from './cards.js';
import { clearSwatches } from './swatches.js';
import { createSound } from './sound.js';
import { createOverlay } from './overlay.js';
import { createWatchdog, saveState, loadState } from './watchdog.js';

const $ = (id) => document.getElementById(id);
const ui = {
  panel: $('panel'), stats: $('stats'), msg: $('msg'), hint: $('hint'),
  camBtn: $('camBtn'), soundBtn: $('soundBtn'),
};
const setMsg = (text) => { ui.msg.textContent = text; };

// ─── Renderer + camera ──────────────────────────────────────────────────────
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true }); // CSS gradient shows through
renderer.setPixelRatio(Math.min(2, devicePixelRatio)); // cap at 2×: 3× costs a lot of fill rate for little gain
renderer.setSize(innerWidth, innerHeight, false);
renderer.setClearColor(0x000000, 0);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 100);
camera.position.z = 10;
// Visible half-size of the plane z = 0 in world units: tan(fov / 2) × camera distance.
const view = { halfHeight: Math.tan(THREE.MathUtils.degToRad(20)) * 10, halfWidth: 0 };
view.halfWidth = view.halfHeight * camera.aspect;

const _screen = new THREE.Vector3();
const toScreen = (v) => {
  const p = _screen.copy(v).project(camera);
  return [(p.x + 1) / 2 * innerWidth, (1 - p.y) / 2 * innerHeight];
};

// ─── The web + GPU simulation ───────────────────────────────────────────────
// One seeded generator feeds layout → particle homes → particle variation, in that order.
const rand = mulberry32(CFG.seed);
const gauss = makeGauss(rand);
for (const c of CATEGORIES) c.col = new THREE.Color(); // filled in by applyTheme()
const web = buildWeb(rand, gauss, view);
const { nodes } = web;
const sim = createSimulation(renderer, web, rand, gauss);
if (sim.error) setMsg('GPU simulation failed: ' + sim.error);
const particles = createParticles(sim, nodes, rand, renderer.getPixelRatio());
scene.add(particles.points);

// ─── Interaction, cards, sound, overlay ─────────────────────────────────────
const hands = createHands();
const mouse = createMouse(canvas, () => { ui.hint.style.opacity = 0; });
const video = $('video');
const tracking = createTracking(video, hands, {
  setMsg,
  onChange: (on) => { ui.camBtn.textContent = on ? 'Stop hand tracking' : 'Start hand tracking'; },
});
const sound = createSound(hands.length);
const cards = createCards(hands.length, { onOpen: (node) => sound.chime(node, view) });
const overlay = createOverlay($('overlay'), $('preview'), video);
let debug = false;

async function toggleSound() {
  await sound.toggle();
  ui.soundBtn.textContent = sound.on ? 'Sound off' : 'Sound on';
}
ui.camBtn.addEventListener('click', tracking.toggle);
ui.soundBtn.addEventListener('click', toggleSound);

// ─── Themes: dark (noir d'ivoire) or light (blanc ivoire) ────────────────────
function applyTheme(name) {
  CFG.theme = name;
  document.body.dataset.theme = name;
  for (const c of CATEGORIES) { c.color = c.colors[name]; c.col.set(c.color); }
  particles.setTheme(THEMES[name]);
  clearSwatches();
  cards.refresh();
}

// ─── State persistence + watchdog ───────────────────────────────────────────
function persist() {
  saveState({
    theme: CFG.theme,
    mirror: CFG.mirror,
    panelHidden: ui.panel.classList.contains('hidden'),
    debug,
    trackOn: tracking.on,
    nodes: nodes.map(n => ({ mem: +n.mem.toFixed(4), opens: n.opens })),
  });
}

function restore() {
  const s = loadState(nodes.length);
  if (!s) return;
  if (s.theme) CFG.theme = s.theme;
  if (s.mirror !== undefined) CFG.mirror = s.mirror;
  if (s.panelHidden) ui.panel.classList.add('hidden');
  if (s.debug !== undefined) debug = s.debug;
  s.nodes?.forEach((saved, i) => Object.assign(nodes[i], saved));
  // Resume hand tracking after a watchdog restart (small delay: let the first frames render).
  if (s.trackOn) setTimeout(() => { if (!tracking.on) tracking.toggle(); }, 400);
}

let fps = 60;
const watchdog = createWatchdog({
  renderer, canvas, restartCount: RESTART_COUNT, persist, setMsg,
  getFps: () => fps,
  getTheme: () => CFG.theme,
});
if (sim.error) setTimeout(() => watchdog.recover('gpu-computation-init-error'), 500);

// Console access for live tuning and testing, e.g. dataWeb.uniforms.uFlow.value = 1
window.dataWeb = { CFG, uniforms: sim.uniforms, watchdog, simulateCrash: watchdog.simulateCrash };

// ─── Panel + keyboard ───────────────────────────────────────────────────────
let lastStats = 0;
function updateStats(now) {
  if (now - lastStats < 300) return; // text updates cause layout; 3× per second is plenty
  lastStats = now;
  const remembered = nodes.filter(n => n.mem > 0.05).length;
  ui.stats.textContent =
    `fps          ${fps.toFixed(0)}\n` +
    `particles    ${(sim.count / 1000).toFixed(0)}k · ${nodes.length} materials\n` +
    `hands        ${tracking.on ? tracking.found + ' tracked' : 'camera off'}${!tracking.found && mouse.inside ? ' · mouse' : ''}\n` +
    `remembered   ${remembered} materials\n` +
    `sound        ${sound.on ? 'on' : 'off'}\n` +
    `watchdog     ${watchdog.status}`;
}

// In Electron, F / F11 / Esc are handled by electron/main.js and never reach the page;
// the 'f' case below is the fallback for a normal browser.
window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return; // leave Cmd+R, Ctrl+C… to the system
  if (e.key === 'W' && e.shiftKey) { watchdog.simulateCrash('freeze'); return; }
  switch (e.key.toLowerCase()) {
    case 'c': tracking.toggle(); break;
    case 'd': debug = !debug; break;
    case 'm': CFG.mirror = !CFG.mirror; break;
    case 'h': ui.panel.classList.toggle('hidden'); persist(); break;
    case 'r': nodes.forEach(n => { n.mem = 0; n.opens = 0; }); persist(); break;
    case 's': toggleSound(); break;
    case 't': applyTheme(CFG.theme === 'dark' ? 'light' : 'dark'); persist(); break;
    case 'f':
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
      break;
  }
});

// Also runs when the window moves to a screen with a different pixel density.
function resize() {
  const dpr = Math.min(2, devicePixelRatio);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  view.halfWidth = view.halfHeight * camera.aspect;
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight, false);
  particles.setPixelRatio(dpr); // point sizes are in device pixels
  overlay.resize(dpr);
}
window.addEventListener('resize', resize);
resize();

// ─── Main loop ──────────────────────────────────────────────────────────────
let last = performance.now(), time = 0;
function frame(now) {
  if (watchdog.simulatedFreeze) return;
  // Clamp dt: after a hitch (or a hidden tab) a huge step would explode the simulation.
  const rawDt = (now - last) / 1000;
  const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(1 / 30, rawDt) : 0.016;
  last = now; time += dt;
  if (!Number.isFinite(time) || time > 1e6) time = 0; // keep shader time bounded (float32 precision), ~11.5 days
  // Measure FPS from the real frame time, not the clamped dt (that would never report < 30 fps,
  // and the watchdog's low-FPS check could never fire). Smoothed so one hitch doesn't count.
  fps += (1 / Math.max(rawDt > 0 ? rawDt : dt, 1e-3) - fps) * 0.05;

  updateHands(hands, { track: tracking, mouse, video, view }, dt, now);
  sim.setHands(hands);
  updateMemory(nodes, hands, dt);
  sim.step(time, dt);
  particles.update(nodes);
  renderer.render(scene, camera);
  cards.update(hands, nodes, toScreen, dt);
  sound.update(hands, nodes, view, dt);
  overlay.draw({ hands, cardSlots: cards.slots, toScreen, view, debug, trackingOn: tracking.on });
  updateStats(now);

  watchdog.frameRendered({ theme: CFG.theme, particles: sim.count });
  requestAnimationFrame(frame);
}
restore();
applyTheme(CFG.theme);
requestAnimationFrame(frame);
