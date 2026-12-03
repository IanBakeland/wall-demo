// 2D overlay drawn on top of the WebGL canvas: leader lines from an opened material to its
// card, a ring around each hand, and (debug mode) the camera preview with landmarks.
// A separate 2D canvas is simpler than drawing lines in WebGL and costs very little.
import { CFG } from './config.js';
import { CATEGORIES } from './data/materials.js';
import { THEMES } from './data/palette.js';

const PREVIEW_W = 240, PREVIEW_H = 180; // must match the #preview canvas size in index.html

export function createOverlay(canvas, preview, video) {
  const ctx = canvas.getContext('2d'), pctx = preview.getContext('2d');
  let previewShown = false;

  function resize(dpr) {
    canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // draw in CSS pixels, render sharp on retina
  }

  function draw({ hands, cardSlots, toScreen, view, debug, trackingOn }) {
    const ink = THEMES[CFG.theme].ink;
    ctx.clearRect(0, 0, innerWidth, innerHeight);

    for (const slot of cardSlots) {
      if (!slot.open) continue;
      const [x, y] = toScreen(slot.node.pos);
      ctx.strokeStyle = `rgba(${ink},.45)`;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(slot.anchorX, slot.anchorY); ctx.stroke();
      ctx.fillStyle = CATEGORIES[slot.node.cat].color;
      ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    }

    // Normal mode: a small ring that tightens as you pinch. Debug: the real grab radius.
    const pxPerUnit = innerHeight / (2 * view.halfHeight);
    for (const h of hands) {
      if (!h.active) continue;
      const [x, y] = toScreen(h.pos);
      ctx.strokeStyle = `rgba(${ink},${debug ? 0.5 : 0.18})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, (debug ? CFG.handRadius * pxPerUnit : 10 + (1 - h.pinch) * 8), 0, Math.PI * 2);
      ctx.stroke();
    }

    const showPreview = debug && trackingOn;
    if (showPreview !== previewShown) { // style writes every frame would trigger style recalcs
      previewShown = showPreview;
      preview.style.display = showPreview ? 'block' : 'none';
    }
    if (showPreview) {
      pctx.save();
      if (CFG.mirror) { pctx.translate(PREVIEW_W, 0); pctx.scale(-1, 1); }
      pctx.drawImage(video, 0, 0, PREVIEW_W, PREVIEW_H);
      pctx.fillStyle = '#ff7a3d';
      for (const h of hands) if (h.landmarks) for (const p of h.landmarks) pctx.fillRect(p.x * PREVIEW_W - 2, p.y * PREVIEW_H - 2, 4, 4);
      pctx.restore();
    }
  }

  return { resize, draw };
}
