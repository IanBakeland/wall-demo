# AGENTS.md

Instructions for AI coding agents (and new developers) working on the Data Web wall. Read this before changing code. For what the project *is*, see [README.md](README.md); for how it should *look and feel*, see [DESIGN.md](DESIGN.md).

## Project in one paragraph

An Electron app showing a GPU particle "web" of 33 building materials on an exhibition wall (Architect@Work). Visitors interact with their hands (MediaPipe via webcam) or a mouse: particles follow the hand, a pinch opens a material card, and a collective memory records which materials were explored. It must run unattended 24/7, fully offline, and recover from crashes without ever showing a blank screen.

## Tech stack (pinned, do not upgrade casually)

- Plain JavaScript ES modules, **no bundler, no TypeScript, no framework**. The browser loads `src/*.js` directly through the import map in `index.html`.
- Three.js **0.160.0** + `GPUComputationRenderer`, MediaPipe Tasks Vision **0.10.14**: both loaded from `vendor/`, never from a CDN.
- Electron **45.3.3**, electron-builder 26 (macOS arm64, Windows x64/arm64).
- Node 22+ for tooling; tests use `node:test` (no Jest/Vitest).

## Commands

```bash
npm install
npm start                       # run the app (Windows: npx electron .)
npm test                        # unit tests, must pass before every commit
npm run measure                 # launches the real app, prints fps / JS ms per frame / allocations
npm run measure -- --crash=freeze        # also verifies watchdog recovery
npm run measure -- --crash=context-lost
npm run vendor                  # refresh vendor/ from node_modules after a version bump
npm run dist:mac | dist:win     # installers into dist/
```
`npm run measure` opens a real window. Run it after any change to `src/` or `electron/` and compare against the numbers in the `perf:` commit.

## Architecture

```
electron/          Main process (Node): window, kiosk flags, watchdog, app:// protocol
  main.js          shadow window swap, heartbeat timeout, GPU fallback to n=256
  preload.js       the ONLY bridge to the page: window.electronWatchdog
  protocol.js      serves files from the app folder (path-traversal safe)
index.html         markup + import map; no inline scripts or styles
src/               Renderer (browser): the wall itself
  main.js          composition root: creates modules, wires them, runs frame()
  config.js        CFG tuning values + URL params (?n, ?theme, ?restarts)
  data/            content (materials.js) and colours (palette.js), no logic
  simulation/      GLSL shaders, GPGPU setup, particle rendering
  web.js           layout, links, nearestNode, collective memory
  hands.js         mouse + MediaPipe → hands[]   (handFromLandmarks is pure)
  cards.js, swatches.js, overlay.js, sound.js
  watchdog.js      in-page watchdog + saveState/loadState/parseSavedState (pure)
  utils.js         seeded PRNG, gauss, clamp
scripts/           dev tools (vendor copy, measurement)
test/              node:test unit tests for pure logic
vendor/            committed third-party files; never edit by hand
```

Data flows one way per frame: `updateHands → sim.setHands → updateMemory → sim.step → particles.update → render → cards → sound → overlay → watchdog.frameRendered`. Modules expose `createX(...)` factories that return a small object. Runtime objects (renderer, hands, nodes, view) are passed in as arguments. Only static things are imported directly: `CFG`, the `data/` modules, and pure helpers (`utils.js`, `nearestNode` from `web.js`, `swatch` from `swatches.js`). Only `src/main.js` imports the `createX` factories.

## Rules future agents must respect

1. **Never break offline operation.** No CDN URLs, web fonts, analytics or `fetch` to the internet. New third-party code goes into `vendor/` (add it to `scripts/update-vendor.mjs`) and gets pinned in `package.json`.
2. **Keep the random call order.** `buildWeb` → `createSimulation` → `createParticles` all consume the same seeded `rand`. Adding, removing or reordering a `rand()`/`gauss()` call changes the artwork. If you must, do it deliberately and say so in the commit.
3. **Never let the screen go blank.** Don't remove or weaken watchdog checks, the first-frame handshake (`watchdog:first-frame` is sent at frame 2) or the shadow window swap. Any new failure mode (new hardware, new API) must either be handled locally or reported through `watchdog.recover(reason)`.
4. **No allocations in the frame loop.** Reuse vectors and arrays (see the `_prev`, `_vel`, `_screen` scratch vectors). No `clone()`, `new THREE.Vector3()`, `map()` or `filter()` on per-frame hot paths unless it is measured as harmless.
5. **Frame-rate independence.** Anything that moves over time uses `dt` (seconds), never "per frame". Displays run at 60–165 Hz.
6. **Saved state is untrusted.** Anything read from `localStorage` goes through `parseSavedState`. Bump `STORAGE_KEY` (`_v1` → `_v2`) if the format changes incompatibly.
7. **The page must also run without Electron.** Always use optional chaining for `window.electronWatchdog`. Test in a plain browser (`python3 -m http.server`) when touching `src/`.
8. **Electron security stays on:** `contextIsolation: true`, `nodeIntegration: false`, the page only talks to main through `preload.js`. Don't widen the permission allow-list (`media`, `fullscreen`) without a reason.
9. **Don't touch `vendor/` by hand** and don't upgrade Three.js, MediaPipe or Electron without running the full check (`npm test`, `npm run measure` incl. both `--crash` modes, packaged build).
10. **Don't change the visual identity** (colours, typography, motion) without following DESIGN.md.

## Coding conventions

- 2-space indent, single quotes, semicolons, `const` by default, arrow functions for small helpers.
- **Names:** `camelCase` for functions/variables, `UPPER_SNAKE_CASE` for module constants (`CARD_WIDTH`, `STORAGE_KEY`), `createThing()` for factories, `updateThing()` for per-frame functions. GLSL uniforms start with `u`, textures with `t` (`uFlow`, `tHome`).
- Tuning values belong in `CFG` (`src/config.js`) with a comment giving their meaning and unit. Fixed design constants that must match CSS live next to their use with a "must match" comment.
- Comments explain **why** (a workaround, a unit, a trade-off), not what the next line does. Keep the existing section headers (`// ─── Name ───`).
- Keep modules focused and short (currently 17–205 lines; `main.js` is the longest because it does the wiring). Split a module only when it gains a second responsibility, not "for later".
- Errors: hardware and browser APIs (camera, WebGL, audio, storage) can fail at a fair. Catch and degrade with a message in the panel (`setMsg`) instead of throwing.

## Adding functionality: checklist

1. Put content in `src/data/`, tuning in `CFG`, logic in a module with a `createX` factory, and wiring in `src/main.js`.
2. If it has pure logic (maths, parsing, matching), add a small test in `test/` (`*.test.mjs`). Don't add tests just for coverage.
3. Add a keyboard shortcut? Also update the `#keys` list in `index.html` and the README table.
4. Run `npm test` and `npm run measure`; check `pageErrors` is empty and fps/JS time did not regress.
5. Update README.md (and DESIGN.md for visual changes) in the same change. Document only what is implemented.
6. Commit in small logical steps with conventional messages (`feat:`, `fix:`, `perf:`, `refactor:`, `docs:`, `test:`, `chore:`). Never commit `dist/`, `node_modules/` or secrets.

## Known constraints and decisions

- GPU float render targets are required (WebGL2 or float-texture extensions). Without them `sim.error` is set and the watchdog retries; after 2 GPU failures main restarts with `?n=256`.
- The particle shader's uniform arrays are sized by the number of materials at startup (GLSL ES 1.0 has no dynamic arrays).
- Layout is computed once for the starting aspect ratio (known limitation, see README).
- MediaPipe runs with `delegate: 'GPU'` and `runningMode: 'VIDEO'`; the model only runs when the camera delivers a new frame.
- Audio may only start after a user gesture; it is deliberately not auto-resumed after a restart.
- `npm start` unsets `ELECTRON_RUN_AS_NODE` because some editors set it, which makes Electron behave like plain Node.
