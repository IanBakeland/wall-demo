// Landmark → hand conversion: pinch must work regardless of hand size (distance to camera).
import test from 'node:test';
import assert from 'node:assert';
import { handFromLandmarks } from '../src/hands.js';

const view = { halfWidth: 6, halfHeight: 3.6 };
const opts = { mirror: false, handReach: 1 };

// A simple flat hand centred at (cx, cy) with size s; `pinched` puts thumb tip on index tip.
function hand(cx, cy, s, pinched) {
  const lm = Array.from({ length: 21 }, () => ({ x: cx, y: cy }));
  lm[0] = { x: cx, y: cy + s * 0.5 };                 // wrist
  lm[9] = { x: cx, y: cy - s * 0.5 };                 // middle knuckle → hand size = s
  lm[5] = { x: cx - s * 0.2, y: cy - s * 0.4 };
  lm[13] = { x: cx + s * 0.2, y: cy - s * 0.4 };
  lm[17] = { x: cx + s * 0.4, y: cy - s * 0.3 };
  lm[8] = { x: cx - s * 0.2, y: cy - s };             // index tip
  lm[4] = pinched ? { ...lm[8] } : { x: cx - s * 0.8, y: cy };
  return lm;
}

test('open hand = no pinch, thumb on index = full pinch, at any distance', () => {
  for (const size of [0.1, 0.25, 0.4]) {
    assert.ok(handFromLandmarks(hand(0.5, 0.5, size, false), view, opts).pinch < 0.05, `open, size ${size}`);
    assert.strictEqual(handFromLandmarks(hand(0.5, 0.5, size, true), view, opts).pinch, 1, `pinched, size ${size}`);
  }
});

test('mirroring flips left and right', () => {
  const lm = hand(0.2, 0.5, 0.2, false);
  const plain = handFromLandmarks(lm, view, opts).pos.x;
  const mirrored = handFromLandmarks(lm, view, { ...opts, mirror: true }).pos.x;
  assert.ok(plain < 0 && mirrored > 0);
  assert.ok(Math.abs(plain + mirrored) < 1e-9);
});

test('depth stays within the cloud', () => {
  for (const size of [0.01, 0.17, 0.9]) {
    const z = handFromLandmarks(hand(0.5, 0.5, size, false), view, opts).pos.z;
    assert.ok(z >= -2 && z <= 2);
  }
});
