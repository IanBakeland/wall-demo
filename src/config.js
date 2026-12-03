// All tuning values in one place. Units are "world units" unless noted: the visible area
// is about 7.3 units high (see view in src/main.js). Live-tune from the DevTools console via
// window.dataWeb.CFG / window.dataWeb.uniforms.
//
// URL parameters (set by electron/main.js, or by hand in a browser):
//   ?n=256        particle texture size (n² particles; the watchdog lowers it after GPU failures)
//   ?theme=light  start theme
//   ?restarts=3   how many times the watchdog already recovered (shown in the panel)

// globalThis.location is undefined in Node, which lets the tests import modules that use CFG.
const params = new URLSearchParams(globalThis.location?.search);
export const CFG = {
  size: +params.get('n') || 448,   // particles = size² ≈ 200k (?n=256 for slower machines)
  seed: 7,
  pointSize: 2.3,
  // fluid: the web slowly folds like fabric (fold), with turbulence on top (flow)
  fold: 1.1,            // how far the web folds away from its rest shape
  foldScale: 0.33,      // size of the folds (smaller = bigger folds)
  foldSpeed: 0.07,
  noiseScale: 0.35,     // size of the turbulence swirls
  noiseSpeed: 0.05,
  flow: 0.4,            // strength of the turbulence
  homeK: 3,           // pull back to the (folded) place in the web
  drag: 2.2,
  maxSpeed: 7,
  filamentShare: 0.25,  // share of particles on links between materials
  // hands
  handRadius: 1.3,      // world units: particles this close are picked up
  grab: 2.6,            // how fast particles attach per second
  release: 0.26,        // how fast they let go (≈ 4 s of following)
  followK: 7,
  stir: 2.0,            // hand motion pushes the fluid
  orbitOpen: 1.2, orbitPinch: 0.28,
  handReach: 1.25,      // camera edge → slightly beyond the screen edge
  handSmooth: 0.45,
  pickDist: 1.6,        // world units: how close a pinch must be to a material to open it
  // collective memory
  memoryRate: 0.05,
  // sound
  volume: 0.6,
  mirror: true,
  theme: params.get('theme') || 'dark',   // 'dark' or 'light' (?theme=light)
};

export const RESTART_COUNT = +params.get('restarts') || 0;
