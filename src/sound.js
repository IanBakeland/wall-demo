// Sound: a calm, spatial ambience that follows the hands. Everything is synthesised live
// with the Web Audio API (no sound files). HRTF panners place sounds around the listener,
// so with headphones (or a stereo wall) the sound comes from where the hand is.
//
// Layers: a drone (open D chord) whose voices drift around the room · per hand, filtered
// noise ("air") that swells when you stir plus a quiet tone for the nearest material
// · a bell when a card opens. The whole graph is built once, on first use, because browsers
// only allow an AudioContext to start after a user gesture.
import { CFG } from './config.js';
import { clamp } from './utils.js';
import { nearestNode } from './web.js';

// D major pentatonic: each category has its own note, so moving through the web is audible.
const SCALE = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25];
const PAD = [73.42, 110.0, 146.83, 185.0, 220.0, 329.63]; // open D chord for the drone

const makePanner = ctx => new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 1, rolloffFactor: 0.8 });

// setTargetAtTime glides instead of jumping, which avoids clicks when positions change every frame.
function setPos(p, [x, y, z], t, immediate = false) {
  if (!p.positionX) { p.setPosition(x, y, z); return; } // older browsers (no AudioParam positions)
  if (immediate) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; return; }
  p.positionX.setTargetAtTime(x, t, 0.12);
  p.positionY.setTargetAtTime(y, t, 0.12);
  p.positionZ.setTargetAtTime(z, t, 0.12);
}

// World position → metres around the listener, who stands ~2 m in front of the screen.
const toAudio = (v, view) => [v.x / view.halfWidth * 3, v.y / view.halfHeight * 1.2, -2.2 + v.z * 0.6];

export function createSound(handCount) {
  const sound = { ctx: null, on: false, master: null, bus: null, padFilter: null, pads: [], voices: [] };

  function init() {
    const ctx = new AudioContext();
    sound.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    const master = new GainNode(ctx, { gain: 0 });
    master.connect(comp);

    // Long, soft reverb from a generated impulse response (decaying white noise).
    const len = ctx.sampleRate * 6, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.5);
    }
    const bus = ctx.createGain(); // everything goes into the bus: dry + reverb
    bus.connect(new GainNode(ctx, { gain: 0.45 })).connect(master);
    bus.connect(new ConvolverNode(ctx, { buffer: ir })).connect(new GainNode(ctx, { gain: 0.7 })).connect(master);
    sound.master = master; sound.bus = bus;

    // Drone: breathing voices that slowly drift around the room.
    const padFilter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 650, Q: 0.4 });
    padFilter.connect(bus);
    sound.padFilter = padFilter;
    const filterLfo = new OscillatorNode(ctx, { frequency: 1 / 40 });
    filterLfo.connect(new GainNode(ctx, { gain: 180 })).connect(padFilter.frequency);
    filterLfo.start();
    PAD.forEach((f, i) => {
      const g = new GainNode(ctx, { gain: 0.05 }), pan = makePanner(ctx);
      g.connect(pan).connect(padFilter);
      for (const [type, detune, level] of [['sine', -4, 1], ['triangle', 5, 0.35]]) {
        const o = new OscillatorNode(ctx, { type, frequency: f, detune });
        o.connect(new GainNode(ctx, { gain: level })).connect(g);
        o.start();
      }
      const lfo = new OscillatorNode(ctx, { frequency: 1 / (12 + Math.random() * 16) });
      lfo.connect(new GainNode(ctx, { gain: 0.035 })).connect(g.gain);
      lfo.start();
      sound.pads.push({ pan, angle: Math.random() * Math.PI * 2, speed: (0.03 + Math.random() * 0.05) * (i % 2 ? 1 : -1),
        r: 2 + Math.random() * 2, y: (Math.random() - 0.5) * 1.5 });
    });

    // Soft pink noise (Paul Kellet's filter) for the swarm's "air".
    const nb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), nd = nb.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < nd.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      nd[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12;
    }
    // One voice per hand: air that swells when you stir, plus a quiet tone for the nearest material.
    sound.voices = Array.from({ length: handCount }, () => {
      const pan = makePanner(ctx);
      pan.connect(bus);
      const noise = new AudioBufferSourceNode(ctx, { buffer: nb, loop: true });
      const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 500, Q: 0.8 });
      const air = new GainNode(ctx, { gain: 0 });
      noise.connect(bp).connect(air).connect(pan);
      noise.start(0, Math.random() * 3);
      const tone = new OscillatorNode(ctx, { type: 'sine', frequency: SCALE[0] });
      const toneGain = new GainNode(ctx, { gain: 0 });
      tone.connect(toneGain).connect(pan);
      tone.start();
      return { pan, bp, air, tone, toneGain };
    });
  }

  sound.toggle = async () => {
    if (!sound.ctx) init();
    const ctx = sound.ctx, t = ctx.currentTime;
    sound.on = !sound.on;
    sound.master.gain.cancelScheduledValues(t);
    if (sound.on) { await ctx.resume(); sound.master.gain.setTargetAtTime(CFG.volume, ctx.currentTime, 1.2); }
    else sound.master.gain.setTargetAtTime(0, t, 0.4); // fade out; the graph keeps running silently
  };

  sound.update = (hands, nodes, view, dt) => {
    if (!sound.on) return;
    const t = sound.ctx.currentTime;
    for (const p of sound.pads) {
      p.angle += p.speed * dt; // radians per second (was per frame, so 2× faster on a 120 Hz screen)
      setPos(p.pan, [Math.cos(p.angle) * p.r, p.y, Math.sin(p.angle) * p.r], t);
    }
    // The more the web remembers, the warmer and more open the drone.
    const avgMem = nodes.reduce((a, n) => a + n.mem, 0) / nodes.length;
    sound.padFilter.frequency.setTargetAtTime(600 + avgMem * 900, t, 2);
    hands.forEach((h, i) => {
      const v = sound.voices[i], speed = h.vel.length();
      if (h.active) setPos(v.pan, toAudio(h.pos, view), t);
      v.air.gain.setTargetAtTime(h.active ? 0.02 + Math.min(0.25, speed * 0.04) : 0, t, 0.25);
      v.bp.frequency.setTargetAtTime(350 + Math.min(2600, speed * 260), t, 0.2);
      const { node, dist } = nearestNode(nodes, h.pos);
      v.tone.frequency.setTargetAtTime(SCALE[node.cat], t, 0.6);
      v.toneGain.gain.setTargetAtTime(h.active ? 0.01 + 0.025 * (1 - clamp(dist / 2, 0, 1)) + 0.015 * h.pinch : 0, t, 0.4);
    });
  };

  /** Soft bell when a material opens, placed where the material is. */
  sound.chime = (n, view) => {
    if (!sound.on) return;
    const ctx = sound.ctx, t = ctx.currentTime, f = SCALE[n.cat] * 2;
    const pan = makePanner(ctx);
    setPos(pan, toAudio(n.pos, view), t, true);
    pan.connect(sound.bus);
    // Three slightly inharmonic partials decaying at different speeds sound like a small bell.
    [[1, 0.08], [2.01, 0.03], [3.0, 0.012]].forEach(([m, a], k) => {
      const o = new OscillatorNode(ctx, { frequency: f * m }), g = new GainNode(ctx, { gain: 0 });
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(a, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5 - k);
      o.connect(g).connect(pan);
      o.start(t); o.stop(t + 4); // stopped nodes are garbage-collected automatically
    });
  };

  return sound;
}
