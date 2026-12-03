# DESIGN.md

Design and implementation guidelines for the Data Web wall. This documents the design as it is **implemented** in `src/styles.css`, `src/data/palette.js`, `src/simulation/shaders.js` and `src/config.js`. No Figma file or external design reference is part of this repository; the code is the source of truth.

## 1. Design direction

**"A living material library."** The wall should feel like a calm, slowly breathing fabric of materials rather than a data dashboard. It is architectural (restrained colours from Le Corbusier's palette, generous empty space) and organic (fluid motion, particles that react to touch-free gestures).

Principles:
1. **The particles are the interface.** No buttons, menus or icons on the wall itself. The info panel is for staff and is hidden (`H`) in the installation.
2. **Instant, wordless feedback.** A hand in front of the camera immediately stirs particles and shows a ring. Nobody should need to read instructions.
3. **Calm over spectacle.** Slow folding (`foldSpeed 0.07`), soft fades, no flashes or hard cuts. People pass the wall for hours; it must not tire them.
4. **Shared, not individual.** The collective memory makes the crowd's interest visible: explored materials glow and grow over the day.
5. **Content first when asked for.** Only a deliberate pinch opens text (a card). It closes as soon as the hand opens.

## 2. Colour

### Palette: Les Couleurs Le Corbusier (JUNG)
Defined in `src/data/palette.js` as `LC`. The hex values are **estimates from photos** and must be replaced with official values when available.

| Name | Hex | Used for |
| --- | --- | --- |
| noir d'ivoire 4320E | `#23232b` | light-theme text, particle shadows (light) |
| blanc ivoire 4320B | `#ece6d3` | light background, dark-theme text, Glass & Light (dark) |
| rouge vermillon 31 | `#a8172a` | Textile & Acoustics, primary button |
| rouge vermillon 59 | `#b71c25` | primary button hover |
| ombre naturelle 31 | `#4a463f` | Stone & Ceramics (light) |
| ombre naturelle claire | `#a39c94` | Stone & Ceramics (dark) |
| orange vif | `#c4391c` | Wood |
| vert olive vif | `#8f8f1a` | Bio-based |
| bleu outremer 59 | `#1f3fbf` | Surfaces & Tech |
| bleu outremer foncé | `#1c2556` | Metal (light) |
| bleu céruléen 31 | `#1f6a8e` | Metal (dark), Glass & Light (light) |

Each category has a colour **per theme** (`CATEGORIES[].colors` in `src/data/materials.js`), so it stays visible against both backgrounds.

### Themes
| | Dark: *noir d'ivoire* (default) | Light: *blanc ivoire* |
| --- | --- | --- |
| Background | radial gradient `#2c2c34 → #1f1f26 → #141418` | radial gradient `#f4efe0 → #ece6d3 → #ddd5c0` |
| Text / secondary | `#ece6d3` / `#9b968a` | `#23232b` / `#7a6f67` |
| Particle shadow / highlight | `#18181e` / `#f7f2e4` | `#23232b` / `#f7f2e4` |
| Shadow mix / lit boost | 0.2 / 1.3 | 0.35 / 1.0 |
| Overlay ink (lines, rings) | `rgb(236,230,211)` | `rgb(35,35,43)` |

The Electron window background (`BG_COLOR` in `electron/main.js`) matches the middle gradient colour, so there is no flash while a window loads.

### How particles are coloured
In the vertex shader (`particleVertexShader`), each particle starts from its material colour, then:
- **fake volumetric light:** particles moving towards a light direction (upper left, towards the viewer) are lighter, the others sink towards the shadow colour,
- **highlights:** fast or hand-attached particles blend towards the ivory highlight,
- **memory glow:** remembered materials get brighter (×1.25) and bigger (up to +70 %),
- **fog:** far particles (z beyond 9–13 units from the camera) fade to 25 % opacity.

## 3. Typography

System fonts only (offline, no font files): `ui-sans-serif, -apple-system, "Helvetica Neue", Arial, sans-serif`. Monospace (`ui-monospace, Menlo`) is used only for stats and key labels.

| Element | Size | Weight / style |
| --- | --- | --- |
| Panel title | 13 px | 600, letter-spacing .02em |
| Panel body, buttons | 12 px / 1.5 | 400 (buttons 600) |
| Stats, `kbd` | 11 px mono | — |
| Card category | 10 px | 600, uppercase, letter-spacing .08em, coloured in the category colour |
| Card title | 17 px | 600 |
| Card text | 12.5 px / 1.45 | 400 |
| Card meta | 11 px | 400 |
| Hint | 13 px | letter-spacing .03em |

Sizes are tuned for a laptop-sized test screen. On a large wall, scale the whole UI (not individual sizes) so the proportions stay intact.

## 4. Spacing and layout

- Screen-edge margin: **16 px** (panel, preview, card clamping).
- Panel: 270 px wide, padding 14/16 px, radius 10 px, translucent with `backdrop-filter: blur(8px)`.
- Buttons: full width, padding 7/10 px, radius 7 px, 10 px above (6 px between buttons).
- Card: **280 px** wide (`CARD_WIDTH` in `src/cards.js` must match), image 170 px high, body padding 12/14/14 px, radius 10 px, blur 10 px, soft warm shadow.
- The web: the 7 category centres are spread evenly across the central 78 % of the screen width (`-0.78 … +0.78 × halfWidth`), with materials scattered around each centre. The layout is computed once for the starting aspect ratio.
- The hint sits centred, 26 px from the bottom.

## 5. Components

| Component | Where | Notes |
| --- | --- | --- |
| Particle web | WebGL canvas `#gl` | Full-screen, transparent, so the CSS gradient is the background |
| Overlay | 2D canvas `#overlay` | Hand rings, leader line + dot from material to card. Never catches pointer events |
| Hand ring | overlay | 1 px, 18 % ink; radius 18 px open → 10 px pinched. Debug: real grab radius at 50 % ink |
| Material card | `.card` (one per hand) | Floats 40 px beside the hand, flips to the left near the right edge, glides after the hand (25 % per 60 Hz frame, refresh-rate independent). Shows category, name, description, partner, "opened n×" |
| Card image | `swatches.js` | Generated per category (stone speckles, wood grain, brushed/perforated metal, light glows, weave, fibres, cloudy plaster) until real photos exist |
| Info panel | `#panel` | Staff tool: status, buttons, shortcuts. Hidden with `H` in the installation |
| Hint | `#hint` | First-time instruction; fades out (1.5 s) on the first mouse move |
| Debug preview | `#preview` | 240×180 mirrored camera image with orange (`#ff7a3d`) landmarks |

New components should follow the same recipe: translucent ivory/noir surface, blur, 10 px radius, soft shadow, category colour only as an accent.

## 6. Interaction patterns

- **Hover / move:** particles within `handRadius` (1.3 units) gradually attach (`grab 2.6/s`) and orbit the hand; they let go slowly (`release 0.26/s`, about 4 s), leaving a trail. Hand speed stirs the surrounding fluid.
- **Pinch / hold mouse:** the orbit tightens (radius 1.2 → 0.28). With pinch > 0.65 the card of the nearest material within 1.6 units opens; it stays open until pinch < 0.35 (hysteresis against flicker).
- **Two hands:** each hand has its own swarm, card and sound voice. Swarms of hands close together merge.
- **Depth:** moving a hand closer to the camera pushes it deeper into the cloud (z −2…+2).
- **Mirror:** by default the camera image is mirrored, so the wall behaves like a mirror (`M` toggles).
- **Mouse fallback:** the mouse is hand 0 whenever no real hand is visible.
- **Collective memory:** materials near a hand heat up; heat slowly turns into memory (`memoryRate 0.05/s`); opening a card adds +0.15. Memory persists across restarts until `R`.

## 7. Motion and animation

- All motion is **frame-rate independent** (uses `dt` in seconds) and **eased**. There are no linear tweens or instant jumps.
- Web folding: very slow (`foldSpeed 0.07`), turbulence slower still (`noiseSpeed 0.05`).
- Hand smoothing: exponential (`handSmooth 0.45` per 60 Hz frame) to hide camera jitter; pinch eases at 10/s.
- Fades: card 0.35 s opacity, hint 1.5 s, sound fade-in 1.2 s and fade-out 0.4 s time constants.
- Sound follows the motion: the drone voices drift around the room, the "air" swells with hand speed, each category has its own pentatonic note, and a soft bell sounds when a card opens.
- The simulation step is capped at 1/30 s, so a hitch never makes particles jump.

## 8. Responsive behaviour

The target is one fixed screen (the wall), but the app adapts reasonably:
- canvas, overlay and pixel ratio (capped at 2×) follow window resizes and display changes,
- cards stay within the screen (vertical clamp, horizontal flip),
- the material layout does **not** re-flow after a resize (known limitation): start the app at the final resolution.

## 9. Accessibility

This is a gesture-driven public installation, so classic web accessibility only partly applies. What is in place, and what isn't:
- **Touch-free and input-flexible:** works with hands at any distance (pinch is relative to hand size), with either hand, and with a mouse.
- **No reliance on sound:** all information is visual; sound is optional and off by default.
- **Calm motion:** no flashing or strobing; motion is slow. There is no reduced-motion mode yet.
- **Contrast** (WCAG ratios, against the solid theme colour; cards and panel are translucent, so the real ratio depends on the particles behind them):
  - main text 12.5:1 (light) / 13.1:1 (dark): good
  - primary button text 7.4:1: good
  - secondary text and hint 3.9:1 (light) / 5.6:1 (dark): light theme is below the 4.5:1 AA level for small text
  - card category label "Metal" in dark theme (`#1f6a8e`) 2.8:1: too low
- **Keyboard:** all functions have shortcuts, but the cards themselves are not reachable by keyboard or screen reader. The canvas has no text alternative.

When changing colours, keep text at ≥ 4.5:1 and fix the two low-contrast cases above if the palette allows it.

## 10. Guidelines for future design changes

1. **Use the palette.** Add colours to `LC` in `src/data/palette.js` with their Le Corbusier reference; avoid one-off hex values in components.
2. **Change both themes.** Every visual change must be checked in dark *and* light (`T`).
3. **Keep CSS and JS constants in sync.** The card width (280 px), preview size (240×180) and window background colours exist in two places, each marked with a "must match" comment.
4. **Tune with the console first.** Try values live (`dataWeb.uniforms.uFlow.value = …`, `dataWeb.CFG.…`), then move the chosen values into `src/config.js`.
5. **Test on the real wall.** Sizes, contrast and particle density look very different on a projector or LED wall than on a laptop. Check with the panel hidden, from a few metres away.
6. **Watch the frame rate.** Visual changes in the shaders (more noise, bigger points, more particles) cost GPU time. Run `npm run measure` and keep the fps at the display refresh rate.
7. **Real content replaces placeholders without changing the layout:** card image 560×340 or larger (shown at 280×170), a short name, and 1–2 sentences of description.
