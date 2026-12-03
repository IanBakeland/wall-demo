// Hands: up to two "hands" move through the web. They come from MediaPipe hand tracking
// (webcam), or from the mouse whenever no real hand is visible, so the wall always reacts.
import * as THREE from 'three';
import { CFG } from './config.js';
import { clamp } from './utils.js';

// Resolved relative to this file, so it works over app:// (Electron) and http:// alike.
const MEDIAPIPE_URL = new URL('../vendor/mediapipe', import.meta.url).href;
const MODEL_URL = new URL('../vendor/models/hand_landmarker.task', import.meta.url).href;
const LOST_AFTER_MS = 300; // a tracked hand that is not seen for this long becomes inactive
// Reused every frame instead of allocating new vectors (avoids garbage-collection hiccups).
const _prev = new THREE.Vector3(), _vel = new THREE.Vector3(), _mouse = new THREE.Vector3();

export function createHands(count = 2) {
  return Array.from({ length: count }, () => ({
    active: false,
    pos: new THREE.Vector3(),    // smoothed position (world units)
    target: new THREE.Vector3(), // latest raw position
    vel: new THREE.Vector3(),    // smoothed velocity, stirs the fluid
    pinch: 0, pinchT: 0,         // smoothed / raw pinch, 0 = open hand, 1 = thumb on index finger
    seen: 0,                     // last detection time; 0 = driven by the mouse
    landmarks: null,             // raw MediaPipe landmarks for the debug preview
  }));
}

export function createMouse(canvas, onMove) {
  const mouse = { x: 0, y: 0, inside: false, down: false };
  canvas.addEventListener('pointermove', e => {
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.inside = true;
    onMove();
  });
  canvas.addEventListener('pointerleave', () => { mouse.inside = false; mouse.down = false; });
  canvas.addEventListener('pointerdown', () => { mouse.down = true; });
  window.addEventListener('pointerup', () => { mouse.down = false; });
  return mouse;
}

/**
 * Webcam + MediaPipe HandLandmarker. The model (~7.5 MB WASM + model file) is only loaded the
 * first time tracking is switched on, so startup stays fast. `delegate: 'GPU'` runs inference
 * through WebGL; MediaPipe falls back to CPU by itself if that fails.
 */
export function createTracking(video, hands, { setMsg, onChange }) {
  const track = { on: false, starting: false, stream: null, landmarker: null, lastVideoTime: -1, found: 0, toggle };

  async function loadLandmarker() {
    const vision = await import(`${MEDIAPIPE_URL}/vision_bundle.mjs`);
    const fileset = await vision.FilesetResolver.forVisionTasks(`${MEDIAPIPE_URL}/wasm`);
    return vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
      runningMode: 'VIDEO', numHands: 2,
    });
  }

  async function toggle() {
    if (track.starting) return;
    if (track.on) {
      track.stream.getTracks().forEach(t => t.stop());
      track.on = false;
      hands.forEach(h => { h.active = false; h.landmarks = null; });
      onChange(false);
      return;
    }
    track.starting = true;
    setMsg('Starting camera and loading the hand model…');
    // Camera and model load in parallel. If anything fails, the camera must still be released
    // (otherwise its light stays on), even if it only opens after the failure.
    // Wrapped in a promise: on insecure (http://) pages mediaDevices is undefined and would throw here.
    const cameraReady = Promise.resolve().then(() =>
      navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }));
    try {
      const [stream, landmarker] = await Promise.all([cameraReady, track.landmarker || loadLandmarker()]);
      track.landmarker = landmarker; track.stream = stream;
      video.srcObject = stream;
      await video.play();
      track.on = true;
      onChange(true);
      setMsg('Hold a hand up to the camera.');
      setTimeout(() => setMsg(''), 4000);
    } catch (err) {
      cameraReady.then(stream => stream.getTracks().forEach(t => t.stop()), () => {});
      setMsg(`Hand tracking unavailable (${err.name || 'error'}: ${err.message}). ` +
        'Open the page via a local server and allow the camera.');
    }
    track.starting = false;
  }

  return track;
}

/**
 * Converts 21 MediaPipe landmarks (normalised 0..1 camera coordinates) into a world position
 * and a pinch amount. Landmark 0 = wrist, 4 = thumb tip, 8 = index tip, 5/9/13/17 = knuckles.
 * Distances are divided by the hand size (wrist → middle knuckle), so pinch detection works
 * the same whether a visitor stands close to the camera or far away.
 */
export function handFromLandmarks(lm, view, { mirror, handReach }) {
  const palm = [0, 5, 9, 13, 17].reduce((a, i) => ({ x: a.x + lm[i].x / 5, y: a.y + lm[i].y / 5 }), { x: 0, y: 0 });
  const dist = (a, b) => Math.hypot(lm[a].x - lm[b].x, lm[a].y - lm[b].y);
  const size = dist(0, 9);
  const nx = mirror ? 1 - palm.x : palm.x; // mirrored = moves like a mirror image, which feels natural
  return {
    pos: new THREE.Vector3(
      (nx - 0.5) * 2 * view.halfWidth * handReach,
      (0.5 - palm.y) * 2 * view.halfHeight * handReach,
      clamp((size - 0.17) * 14, -2, 2)),       // bigger hand = closer to the camera = deeper into the cloud
    pinch: 1 - clamp((dist(4, 8) / size - 0.25) / 0.55, 0, 1),
  };
}

export function updateHands(hands, { track, mouse, video, view }, dt, now) {
  if (track.on && video.readyState >= 2 && video.currentTime !== track.lastVideoTime) {
    track.lastVideoTime = video.currentTime; // only run the model on new camera frames
    const res = track.landmarker.detectForVideo(video, now);
    const detected = (res.landmarks || []).map(lm => ({ ...handFromLandmarks(lm, view, CFG), lm }));
    // Match detections to hand slots by distance, so a swarm stays with "its" hand
    // instead of jumping when MediaPipe reports the hands in a different order.
    const used = [false, false];
    for (const d of detected) {
      let bi = -1, bd = Infinity;
      hands.forEach((h, i) => {
        if (used[i]) return;
        const dd = h.active ? h.target.distanceTo(d.pos) : 1e3 + i;
        if (dd < bd) { bd = dd; bi = i; }
      });
      used[bi] = true;
      const h = hands[bi];
      if (!h.active) { h.pos.copy(d.pos); h.vel.set(0, 0, 0); } // appear in place, don't fly in
      h.active = true; h.target.copy(d.pos); h.pinchT = d.pinch; h.seen = now; h.landmarks = d.lm;
    }
  }
  track.found = hands.filter(h => h.active && now - h.seen < LOST_AFTER_MS).length;
  for (const h of hands) if (h.active && now - h.seen > LOST_AFTER_MS && h.seen > 0) { h.active = false; h.landmarks = null; }

  // The mouse acts as hand 0 whenever no real hand is visible.
  if (!track.found) {
    const h = hands[0];
    if (mouse.inside) {
      const t = _mouse.set((mouse.x / innerWidth - 0.5) * 2 * view.halfWidth, (0.5 - mouse.y / innerHeight) * 2 * view.halfHeight, 0);
      if (!h.active) { h.pos.copy(t); h.vel.set(0, 0, 0); }
      h.active = true; h.seen = 0; h.target.copy(t); h.pinchT = mouse.down ? 1 : 0;
    } else if (h.seen === 0) h.active = false;
  }

  // Smoothing: frame-rate independent exponential smoothing of position, and a damped
  // velocity estimate (raw camera positions jitter a few pixels per frame).
  for (const h of hands) {
    _prev.copy(h.pos);
    h.pos.lerp(h.target, 1 - Math.pow(1 - CFG.handSmooth, dt * 60));
    h.pinch += (h.pinchT - h.pinch) * Math.min(1, dt * 10);
    _vel.subVectors(h.pos, _prev).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 12);
    h.vel.lerp(_vel, 1 - Math.pow(0.7, dt * 60)); // 30 % per 60 Hz frame, independent of refresh rate
  }
}
