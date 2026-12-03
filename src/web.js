// The "data web": every material is a node (a cloud of particles), and each node is
// linked to its two nearest neighbours (a filament of particles). Nodes also carry the
// collective memory: how much visitors have explored them.
import * as THREE from 'three';
import { CFG } from './config.js';
import { CATEGORIES } from './data/materials.js';
import { clamp } from './utils.js';

/**
 * Lays out the materials. Categories are spread left → right across the screen, materials
 * scatter around their category centre. Uses the shared seeded `rand`, so the call order
 * here decides the shape of the web: do not reorder the rand()/gauss() calls.
 */
export function buildWeb(rand, gauss, view) {
  const { halfWidth: HW, halfHeight: HH } = view;
  const nodes = [];
  CATEGORIES.forEach((c, ci) => {
    const cx = (-0.78 + 1.56 * (ci + 0.5) / CATEGORIES.length) * HW;
    const cy = (rand() - 0.5) * HH * 0.45;
    for (const [name, desc, image] of c.items) {
      nodes.push({
        id: nodes.length, name, desc, image, cat: ci,
        mem: 0,    // collective memory 0..1: grows while hands are near, persists across restarts
        heat: 0,   // short-term "a hand is here" 0..1 that drives memory growth
        opens: 0,  // how many times the card was opened
        pos: new THREE.Vector3(cx + gauss() * HW * 0.08, cy + gauss() * HH * 0.16, gauss() * 0.8),
        sigma: 0.35 + rand() * 0.35, // cloud radius
      });
    }
  });

  // Links: each node to its 2 nearest neighbours, without duplicating a→b / b→a.
  const links = [];
  nodes.forEach((n, i) => {
    nodes.map((m, j) => [j, n.pos.distanceTo(m.pos)]).filter(([j]) => j !== i)
      .sort((a, b) => a[1] - b[1]).slice(0, 2)
      .forEach(([j]) => { if (!links.some(l => l[0] === j && l[1] === i)) links.push([i, j]); });
  });
  return { nodes, links };
}

/** Closest node to `pos` on screen (x/y only, depth ignored), within `maxDist`. */
export function nearestNode(nodes, pos, maxDist = Infinity) {
  let node = null, dist = maxDist;
  for (const n of nodes) {
    const d = Math.hypot(pos.x - n.pos.x, pos.y - n.pos.y);
    if (d < dist) { dist = d; node = n; }
  }
  return { node, dist };
}

/** Collective memory: materials near an active hand heat up, and heat slowly turns into memory. */
export function updateMemory(nodes, hands, dt) {
  for (const n of nodes) {
    const near = hands.some(h => h.active && Math.hypot(h.pos.x - n.pos.x, h.pos.y - n.pos.y) < CFG.handRadius * 0.8);
    n.heat = clamp(n.heat + (near ? 2 : -0.7) * dt, 0, 1);
    n.mem = Math.min(1, n.mem + n.heat * CFG.memoryRate * dt);
  }
}
