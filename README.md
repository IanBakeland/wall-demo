# Data Web · Architect@Work wall

An interactive wall installation for the arrival area of **Architect@Work**, a trade fair for architects and interior designers. About 200,000 glowing particles form a slowly folding "web" of building materials. Visitors move their hands (or a mouse) through the web: particles stick to their hands and swirl around them, materials light up, and a pinch opens a card about the material. Every material a visitor explores is remembered, so over the day the web becomes a shared picture of what the crowd found interesting.

The prototype runs as a desktop app (Electron) on macOS and Windows, works fully offline, and keeps itself running unattended for days thanks to a built-in watchdog.

> **Status:** working prototype ("hand test"). The material texts, images and partner names are placeholders until Architect@Work delivers real content.

---

## 1. Project overview

**What it is.** An interactive data visualisation for an exhibition wall. Each of the 33 materials (stone, wood, metal, glass, textile, bio-based, surfaces) is a cloud of particles, and related materials are connected by thin filaments.

**The experience it addresses.** A trade-fair entrance is busy. People walk past and have only seconds of attention. The wall has to:
- react immediately and without instructions (just move a hand),
- work for one visitor or two hands at once,
- reward curiosity (pinch → material card, chime),
- show the *collective* interest of all visitors (the collective memory: often-explored materials glow brighter and grow).

**Purpose.** A tested, stable prototype of the "Data Web" concept, so the interaction, the look and the technical feasibility (frame rate, hand tracking, 24/7 stability) can be judged on the real hardware before the final content is added.

## 2. Technology stack

| Technology | Version | What it does here | Why it was chosen |
| --- | --- | --- | --- |
| **JavaScript (ES modules)** | ES2022 | All application code | Runs natively in Chromium; no build step needed |
| **GLSL** (WebGL 2 shaders) | ES 1.0 syntax | Particle physics and drawing on the GPU | The only practical way to move 200k particles at 60+ fps |
| **[Three.js](https://threejs.org)** | 0.160.0 | WebGL renderer, camera, maths | Mature, well documented, has `GPUComputationRenderer` for GPU simulations |
| **GPUComputationRenderer** (Three.js addon) | 0.160.0 | Runs the simulation shaders on float textures | Saves writing the ping-pong render-target code by hand |
| **[MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker)** | 0.10.14 | Hand tracking from a normal webcam (21 points per hand, 2 hands) | Runs in the browser (WebAssembly + GPU), no special hardware, works offline |
| **Web Audio API** | browser built-in | Generated spatial sound (drone, "air", chimes) | No audio files needed; HRTF panning places sound where the hand is |
| **[Electron](https://www.electronjs.org)** | 45.3.3 | Desktop app wrapper | Full-screen kiosk control, process monitoring for the watchdog, camera without pop-ups, keeps the display awake |
| **[electron-builder](https://www.electron.build)** | 26.18.0 | Creates `.dmg` / `.exe` installers | Standard tool for packaging Electron apps |
| **Node.js test runner** | Node 22 built-in | Unit tests (`npm test`) | No extra test framework needed |

**Hardware:** a computer with a decent GPU, a screen/projector (the wall), and a webcam (any USB/built-in webcam; 640×480 is enough). Headphones or a stereo speaker setup are recommended for the spatial sound.

**External services:** none. Everything, including the hand-tracking model, is bundled in `vendor/`.

## 3. Architecture overview

The app has two layers that run in separate processes:

```
┌──────────────────────────── Electron main process (electron/) ───────────────────────────┐
│  main.js      creates the window, watches heartbeats, swaps in a new window on failure  │
│  protocol.js  serves the app's files as app://bundle/... (offline, no network port)     │
└───────────────▲──────────────────────────────────────────────┬──────────────────────────┘
                │ heartbeat / first-frame / restart request     │ loads app://bundle/index.html
                │ (IPC through preload.js)                      ▼
┌──────────────────────────── Renderer: the web page (index.html + src/) ──────────────────┐
│                                                                                          │
│  webcam ─► MediaPipe ─┐                                                                  │
│                       ├─► hands.js ─► simulation/ (GPU) ─► particles.js ─► WebGL canvas  │
│  mouse ───────────────┘       │            ▲                                             │
│                               ├─► web.js (collective memory) ┘                           │
│                               ├─► cards.js + overlay.js (cards, leader lines)            │
│                               └─► sound.js (Web Audio)                                   │
│                                                                                          │
│  watchdog.js: saves state every second, checks render loop / WebGL / fps / memory        │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

**One frame, step by step** (`src/main.js` → `frame()`):
1. `updateHands` reads the newest webcam result (or the mouse) and smooths the hand positions.
2. `sim.setHands` passes the hands to the GPU, and `updateMemory` lets materials near a hand "heat up".
3. `sim.step` runs two shaders over a 448×448 float texture. Each pixel is one particle: first velocity, then position.
4. `renderer.render` draws all particles in a single draw call. The vertex shader reads each particle's position from the texture.
5. The cards, sound and 2D overlay are updated, and the watchdog notes that a frame was drawn.

**How the GPU simulation works.** Particles never pass through JavaScript after startup. Their position and velocity live in floating-point textures on the GPU. Every particle has a "home" in the web. The velocity shader pulls it back towards that home, but the home itself slowly folds (noise), and curl noise adds fluid-like turbulence. A hand close to a particle gradually "attaches" it, after which it orbits the hand. A pinch tightens the orbit. Two hands close together merge their swarms.

**The watchdog (never a blank screen).** An exhibition wall must survive driver resets, memory leaks and crashes without anyone touching it. There are two layers:

| Layer | Where | Detects | Action |
| --- | --- | --- | --- |
| In-page | `src/watchdog.js` | render loop stopped > 3.5 s, WebGL context lost, < 3 fps for ~8 s, JS heap > 88 %, uncaught errors that stop rendering | Saves state, asks main for a restart (in a normal browser: reloads the page) |
| Main process | `electron/main.js` | no heartbeat for 6.5 s, renderer crash, "unresponsive", GPU process crash, page failed to load | **Shadow window swap**: builds a hidden new window, waits for its first real frame, shows it on top, then destroys the old one |

During the swap the old window keeps showing its last frame, so visitors see no blank or white screen. The collective memory, theme, panel state, debug mode and hand tracking are restored from `localStorage`. After two GPU failures the app drops from 200k to 65k particles (`?n=256`).

## 4. Project structure

```
Wall_demo/
├── index.html               Page markup + import map ("three" → vendor/three)
├── src/                     The interactive wall (runs in the browser / renderer)
│   ├── main.js              Entry point: creates and connects all modules, frame loop, keyboard
│   ├── config.js            All tuning values (CFG) and URL parameters
│   ├── styles.css           Panel, cards, hint, light/dark theme
│   ├── data/
│   │   ├── materials.js     The 7 categories and 33 materials (placeholder content)
│   │   └── palette.js       Le Corbusier colours + per-theme particle lighting
│   ├── simulation/
│   │   ├── shaders.js       GLSL: noise, velocity, position, particle drawing
│   │   ├── simulation.js    GPU simulation setup (GPUComputationRenderer)
│   │   └── particles.js     The THREE.Points object that draws the particles
│   ├── web.js               Layout of materials and links, collective memory, nearest material
│   ├── hands.js             Mouse + MediaPipe hand tracking → up to 2 hands
│   ├── cards.js             Material cards that follow the hand
│   ├── swatches.js          Generated placeholder images for the cards
│   ├── sound.js             Web Audio ambience
│   ├── overlay.js           2D lines, hand rings, debug camera preview
│   ├── watchdog.js          In-page watchdog + saving/restoring state
│   └── utils.js             Seeded random numbers, clamp
├── electron/                The desktop app shell (Node.js / Electron main process)
│   ├── main.js              Window, kiosk flags, watchdog, shadow window swap
│   ├── preload.js           The small API the page may use (window.electronWatchdog)
│   └── protocol.js          Serves files over app://
├── vendor/                  Offline copies of three, MediaPipe (JS + WASM) and the hand model
├── scripts/
│   ├── update-vendor.mjs    npm run vendor: copy libraries from node_modules into vendor/
│   └── measure.mjs          npm run measure: smoke + performance test of the real app
├── test/                    Unit tests (npm test)
├── AGENTS.md                Rules for AI coding agents / new developers
└── DESIGN.md                Visual and interaction design guidelines
```

**Where does new code go?**
- New material content → `src/data/materials.js`
- A value you want to tune (speed, size, radius) → `src/config.js`
- Particle behaviour → `src/simulation/shaders.js` (+ a uniform in `simulation.js`)
- A new visible UI element → markup in `index.html`, style in `src/styles.css`, logic in its own module, wired up in `src/main.js`
- Anything about the window, kiosk behaviour or crash recovery → `electron/`

## 5. Installation

**Prerequisites**
- [Node.js](https://nodejs.org) 22 or newer (tested with 22.23) and npm
- macOS (Apple Silicon) or Windows 10/11 (x64 or ARM64)
- A webcam for hand tracking (optional: the mouse works too)

**Install**
```bash
git clone https://github.com/IanBakeland/wall-demo.git
cd wall-demo
npm install
```
`npm install` downloads Electron and electron-builder. The libraries the app itself loads are already committed in `vendor/`, so no further setup or environment variables are needed.

## 6. Running the project

```bash
npm start
```
This opens the wall in a 1440×900 window. Press **F** for fullscreen.

> **Windows:** `npm start` uses `env -u ELECTRON_RUN_AS_NODE`, which doesn't exist in `cmd`/PowerShell. Use `npx electron .` instead. (The `env -u` is there because some editors set `ELECTRON_RUN_AS_NODE`, which makes Electron start as plain Node.)

**In a normal browser (for quick design work).** The page also runs without Electron. Serve the folder over HTTP, for example:
```bash
python3 -m http.server 8000
# open http://localhost:8000
```
`localhost` counts as secure, so the camera works. Without Electron there is no main-process watchdog; the in-page watchdog reloads the page instead.

**Keyboard**

| Key | Action |
| --- | --- |
| `C` | Hand tracking on/off (first time: loads the model, asks for the camera) |
| pinch / hold mouse | Open the card of the nearest material |
| `S` | Sound on/off (browsers only allow audio after a key press or click) |
| `T` | Dark / light theme |
| `H` | Hide the info panel (for the real installation) |
| `F`, `F11`, `Esc` | Fullscreen on / toggle / off |
| `D` | Debug: camera preview with landmarks, real grab radius |
| `M` | Mirror the camera |
| `R` | Reset the collective memory |
| `Shift+W` | Simulate a freeze to test the watchdog |

**URL parameters** (set automatically by Electron, or by hand in a browser): `?n=256` (fewer particles), `?theme=light`.

**Live tuning** in the DevTools console (Electron: View → Toggle Developer Tools, `Alt+Cmd+I` on macOS / `Ctrl+Shift+I` on Windows): `dataWeb.uniforms.uFlow.value = 1`, `dataWeb.CFG.handRadius = 2`, `dataWeb.simulateCrash('context-lost')`.

## 7. Build and deployment

```bash
npm run dist:mac   # macOS Apple Silicon .dmg
npm run dist:win   # Windows x64 + ARM64 installers (.exe, NSIS)
npm run dist:all   # both
```
The installers appear in `dist/`. Only `electron/`, `index.html`, `src/`, `vendor/` and `package.json` are packaged (see `build.files` in `package.json`).

**Installing on the exhibition machine**
1. Install from the `.dmg` / `.exe`.
2. macOS: the app is signed ad hoc (no paid Apple certificate), so Gatekeeper warns the first time. Right-click the app → **Open**, or run `xattr -cr "/Applications/Data Web Wall Demo.app"`.
3. Start the app, press **F** (fullscreen), **H** (hide panel) and **C** (hand tracking). The watchdog keeps all of these after a recovery: fullscreen through the window swap, the rest through `localStorage`.
4. Recommended: set the OS to start the app at login and turn off OS updates during the fair.

## 8. Technical decisions

- **GPU simulation instead of CPU particles.** Moving 200k particles in JavaScript would take most of a frame's time budget. On the GPU each particle is one pixel of a texture, and the JS cost per frame stays around 0.2–0.3 ms (measured with `npm run measure` on an Apple Silicon Mac). The trade-off: physics is written in GLSL, which is harder to debug, and float render targets are needed (the app shows an error and the watchdog retries when they are missing).
- **Curl noise for the "fluid".** Curl noise is divergence-free, so particles swirl like smoke instead of clumping. It is also the heaviest part of the frame: 8 vector-noise calls (24 simplex-noise evaluations) per particle per frame. That's why there's a 256² fallback.
- **One seeded random generator.** The web is generated from seed 7. Every start and every watchdog restart shows exactly the same web, and the saved memory of material *i* always belongs to the same material.
- **MediaPipe in the browser instead of special hardware.** A webcam is cheap and robust at a fair; depth sensors such as Leap Motion or Kinect need drivers, have a small range and are another thing that can fail. MediaPipe runs on the GPU through WebAssembly. Limitations: it needs reasonable lighting, tracks at most 2 hands, and depth is only estimated from the apparent hand size.
- **Pinch relative to hand size.** The distance between thumb and index finger is divided by the size of the hand, so a pinch works the same for someone close to the camera and someone 2 m away.
- **The mouse is a hand.** Whenever no hand is visible the mouse drives hand 0. This makes development without a camera possible and gives a fallback if the camera fails.
- **Electron instead of a browser in kiosk mode.** Electron can watch the renderer from a separate process (heartbeats, crash events, GPU process), swap windows without a blank screen, grant the camera without pop-ups and prevent display sleep. A plain browser cannot recover from a frozen tab by itself.
- **Custom `app://` protocol instead of `file://` or a local server.** ES modules, import maps and WebAssembly streaming don't work reliably on `file://`. A local HTTP server would open a network port, and on Windows that triggers a firewall prompt.
- **No bundler.** The code is plain ES modules loaded through an import map. There is no build step to break, and the code that runs is the code you read. The cost: no minification, which doesn't matter for a local app.
- **Vendored libraries.** `vendor/` holds exact copies of the files the app loads, so the wall never depends on a CDN or internet connection at the venue. `npm run vendor` recreates them from the pinned versions in `package.json`.

## 9. Testing

```bash
npm test                               # unit tests (12 tests, < 1 s)
npm run measure                        # starts the real app, scripted mouse gesture, prints metrics
npm run measure -- --crash=freeze      # + checks the watchdog recovers from a frozen render loop
npm run measure -- --crash=context-lost  # + checks recovery from a lost WebGL context
```

**What the unit tests cover:** the `app://` handler cannot serve files outside the app folder; pinch detection works at any distance and mirroring is correct; corrupt or outdated saved state cannot break startup; the web layout is deterministic and its links are valid.

**What has been verified on the real app** (macOS, Apple Silicon, 120 Hz display; see the commit messages for numbers):
- startup to first rendered frame ≈ 250–380 ms (warm start)
- particles render, a card opens with a mouse hold, the hand model loads over `app://`
- recovery via shadow window swap after a simulated freeze, a forced WebGL context loss and sustained low fps
- the packaged app (electron-builder) starts and works
- the page also runs in a plain browser over HTTP

**Known limitations of the testing**
- No automated test drives a real camera. Hand tracking was checked by loading the model; tracking quality has to be tested by hand with `D` (debug preview).
- Windows builds were not run in this setup.
- GPU time per frame can't be read in Chromium, so fps is only measured up to the display refresh rate.
- No user-test results are recorded in this repository.

## 10. Development notes

**Important implementation details**
- The order of `rand()` calls in `web.js`, `simulation.js` and `particles.js` decides the shape of the web. Reordering them changes the artwork (the `web.test.mjs` determinism test won't notice a different but stable shape, so check visually).
- `uMatColor` and `uMem` arrays in the vertex shader are sized by the number of materials. Adding materials works automatically, but saved memory from an older material list is discarded (by design).
- `CATEGORIES` gets `color`/`col` fields at runtime (`applyTheme` in `src/main.js`); the particle shader shares those `THREE.Color` objects, so a theme switch needs no shader rebuild.
- Watchdog timings live in `WATCHDOG` (`electron/main.js`) and at the top of `src/watchdog.js`.

**Known issues**
- Resizing the window keeps the layout calculated for the starting aspect ratio. Start the app at the final screen size.
- The Le Corbusier hex values are estimates from photos (see `src/data/palette.js`).
- All text, images and partner names are placeholders.
- Sound is not resumed after a watchdog restart (browsers require a key press first).
- The simulation time resets after ~11.5 days of non-stop running (float precision), which causes one small jump in the animation.
- electron-builder warns that ad-hoc signing with hardened runtime may need the `disable-library-validation` entitlement. The current macOS build starts fine, but check this if the app won't launch on another Mac.

**Possible future improvements**
- Real content (texts, photos, partners) from Architect@Work, ideally loaded from a JSON file.
- Recompute the layout on resize, or a fixed design resolution for the wall.
- Cheaper noise (e.g. analytical-derivative noise) to allow more particles on weaker GPUs.
- A small remote dashboard showing the collective memory after the fair.

## 11. Additional documentation

- [AGENTS.md](AGENTS.md): conventions and rules for developers and AI coding agents working on this project
- [DESIGN.md](DESIGN.md): visual language, colours, typography, interaction and animation guidelines
