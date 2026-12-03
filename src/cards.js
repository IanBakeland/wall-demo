// Material cards: pinch (or hold the mouse) near a material to open its card. There is one
// card per hand, so two visitors (or two hands) can open materials side by side.
import { CFG } from './config.js';
import { CATEGORIES, PARTNER } from './data/materials.js';
import { clamp } from './utils.js';
import { nearestNode } from './web.js';
import { swatch } from './swatches.js';

const CARD_WIDTH = 280;   // must match .card width in src/styles.css
const OPEN_AT = 0.65;     // pinch needed to open…
const CLOSE_AT = 0.35;    // …and to stay open (hysteresis: a half-open pinch doesn't flicker)
const FOLLOW = 0.25;      // how quickly the card glides after the hand (share per 60 Hz frame)

export function createCards(count, { onOpen }) {
  const slots = Array.from({ length: count }, () => {
    const el = document.createElement('div');
    el.className = 'card';
    el.innerHTML = '<img alt=""><div class="body"><div class="cat"></div><h2></h2><p></p>' +
      '<div class="meta"><span class="partner"></span><span class="opens"></span></div></div>';
    document.body.appendChild(el);
    return { el, open: false, node: null, x: 0, y: 0, anchorX: 0, anchorY: 0 };
  });

  function fill(slot) {
    const { el, node: n } = slot, c = CATEGORIES[n.cat];
    el.querySelector('img').src = n.image || swatch(n);
    el.querySelector('.cat').textContent = c.name;
    el.querySelector('.cat').style.color = c.color;
    el.querySelector('h2').textContent = n.name;
    el.querySelector('p').textContent = n.desc;
    el.querySelector('.partner').textContent = PARTNER;
    el.querySelector('.opens').textContent = `opened ${n.opens}×`;
  }

  function update(hands, nodes, toScreen, dt) {
    const follow = 1 - Math.pow(1 - FOLLOW, dt * 60); // same glide speed at 60, 120 or 144 Hz
    hands.forEach((h, i) => {
      const slot = slots[i];
      const want = h.active && h.pinch > (slot.open ? CLOSE_AT : OPEN_AT);
      if (want && !slot.open) {
        const { node } = nearestNode(nodes, h.pos, CFG.pickDist);
        if (node) {
          slot.open = true; slot.node = node;
          node.opens++;
          node.mem = Math.min(1, node.mem + 0.15); // opening counts extra for the collective memory
          [slot.x, slot.y] = toScreen(h.pos);
          fill(slot);
          slot.el.classList.add('show');
          onOpen(node);
        }
      } else if (!want && slot.open) {
        slot.open = false; slot.node = null;
        slot.el.classList.remove('show');
      }
      if (!slot.open) return;

      // The card floats next to the hand, flipping to the left near the right edge.
      const [hx, hy] = toScreen(h.pos), height = slot.el.offsetHeight;
      const right = hx + 40 + CARD_WIDTH < innerWidth - 16;
      const x = right ? hx + 40 : hx - 40 - CARD_WIDTH;
      const y = clamp(hy - height / 2, 16, innerHeight - height - 16);
      slot.x += (x - slot.x) * follow; slot.y += (y - slot.y) * follow;
      slot.el.style.transform = `translate(${slot.x}px, ${slot.y}px)`;
      // Where the leader line from the material meets the card (src/overlay.js).
      slot.anchorX = right ? slot.x : slot.x + CARD_WIDTH;
      slot.anchorY = slot.y + 85;
    });
  }

  /** Redraw open cards after a theme change (new category colours and swatches). */
  function refresh() {
    for (const slot of slots) if (slot.open) fill(slot);
  }

  return { slots, update, refresh };
}
