// Saved state comes from localStorage and may be old or corrupt: it must never break startup.
import test from 'node:test';
import assert from 'node:assert';
import { parseSavedState } from '../src/watchdog.js';

test('missing or broken JSON gives null', () => {
  assert.strictEqual(parseSavedState(null, 3), null);
  assert.strictEqual(parseSavedState('{not json', 3), null);
  assert.strictEqual(parseSavedState('"a string"', 3), null);
});

test('valid state is restored', () => {
  const raw = JSON.stringify({ theme: 'light', mirror: false, panelHidden: true, debug: false, trackOn: true,
    nodes: [{ mem: 0.5, opens: 2 }, { mem: 0, opens: 0 }] });
  assert.deepStrictEqual(parseSavedState(raw, 2), {
    theme: 'light', mirror: false, panelHidden: true, debug: false, trackOn: true,
    nodes: [{ mem: 0.5, opens: 2 }, { mem: 0, opens: 0 }],
  });
});

test('invalid fields are dropped or clamped', () => {
  const raw = JSON.stringify({ theme: 'pink', mirror: 'yes', nodes: [{ mem: 7, opens: -1 }, { mem: 'x' }, null] });
  assert.deepStrictEqual(parseSavedState(raw, 3), {
    nodes: [{ mem: 1, opens: 0 }, { mem: 0, opens: 0 }, { mem: 0, opens: 0 }],
  });
});

test('node data from a different set of materials is ignored', () => {
  const raw = JSON.stringify({ theme: 'dark', nodes: [{ mem: 1, opens: 1 }] });
  assert.deepStrictEqual(parseSavedState(raw, 33), { theme: 'dark' });
});
