// Copies the browser files of three and @mediapipe/tasks-vision from node_modules into vendor/.
// The app loads vendor/ directly (no bundler, no CDN), so it runs fully offline.
//
// To upgrade: change the version in package.json, `npm install`, `npm run vendor`, then test.
// The hand model (vendor/models/hand_landmarker.task) is not on npm; see README.md.
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  ['node_modules/three/build/three.module.js', 'vendor/three/build/three.module.js'],
  ['node_modules/three/examples/jsm/misc/GPUComputationRenderer.js', 'vendor/three/addons/misc/GPUComputationRenderer.js'],
  ['node_modules/@mediapipe/tasks-vision/vision_bundle.mjs', 'vendor/mediapipe/vision_bundle.mjs'],
  // Both WASM builds: MediaPipe picks the SIMD one when the CPU/browser supports it.
  ...['vision_wasm_internal', 'vision_wasm_nosimd_internal'].flatMap(name => ['js', 'wasm'].map(ext =>
    [`node_modules/@mediapipe/tasks-vision/wasm/${name}.${ext}`, `vendor/mediapipe/wasm/${name}.${ext}`])),
];

for (const [from, to] of files) {
  mkdirSync(dirname(join(root, to)), { recursive: true });
  cpSync(join(root, from), join(root, to));
  console.log(`${from} -> ${to}`);
}
