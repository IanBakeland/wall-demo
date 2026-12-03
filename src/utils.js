// Small deterministic helpers. A seeded random generator means the web has the same
// shape on every start (and after every watchdog restart), so visitors see one stable piece.

/** Mulberry32: tiny, fast seeded PRNG returning floats in [0, 1). */
export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** Normal-distributed random numbers (Box–Muller) from a uniform generator. */
export const makeGauss = (rand) => () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(2 * Math.PI * rand());

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
