// The web must have the same shape on every start: after a watchdog restart visitors
// should see the same piece, and saved memory must map onto the same materials.
import test from 'node:test';
import assert from 'node:assert';
import { buildWeb, nearestNode } from '../src/web.js';
import { CATEGORIES } from '../src/data/materials.js';
import { mulberry32, makeGauss } from '../src/utils.js';

const view = { halfWidth: 3.64 * 16 / 9, halfHeight: 3.64 };
const build = () => { const rand = mulberry32(7); return buildWeb(rand, makeGauss(rand), view); };

test('same seed gives the same web', () => {
  const a = build(), b = build();
  assert.deepStrictEqual(a.links, b.links);
  a.nodes.forEach((n, i) => assert.ok(n.pos.equals(b.nodes[i].pos)));
});

test('every material is a node, links are unique and never self-links', () => {
  const { nodes, links } = build();
  assert.strictEqual(nodes.length, CATEGORIES.reduce((a, c) => a + c.items.length, 0));
  const keys = links.map(([a, b]) => [Math.min(a, b), Math.max(a, b)].join('-'));
  assert.strictEqual(new Set(keys).size, links.length);
  assert.ok(links.every(([a, b]) => a !== b));
});

test('nearestNode respects the maximum distance', () => {
  const { nodes } = build();
  const target = nodes[5];
  assert.strictEqual(nearestNode(nodes, target.pos).node, target);
  assert.strictEqual(nearestNode(nodes, { x: 1e3, y: 1e3 }, 1.6).node, null);
});
