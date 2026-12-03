// Renders the simulated particles as one THREE.Points draw call. The geometry holds no real
// positions: each vertex only stores `ref`, the texel where its particle lives in the
// simulation textures, and the vertex shader reads the position from there.
import * as THREE from 'three';
import { CFG } from '../config.js';
import { CATEGORIES } from '../data/materials.js';
import { LC } from '../data/palette.js';
import { particleVertexShader, PARTICLE_FRAGMENT_SHADER } from './shaders.js';

export function createParticles(sim, nodes, rand, pixelRatio) {
  const size = CFG.size, count = sim.count;
  const geo = new THREE.BufferGeometry();
  const refs = new Float32Array(count * 2), rnds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    refs[i * 2] = (i % size + 0.5) / size;
    refs[i * 2 + 1] = (Math.floor(i / size) + 0.5) / size;
    rnds[i] = rand(); // per-particle size / brightness variation
  }
  // three needs a position attribute to know the vertex count; its values are unused.
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('ref', new THREE.BufferAttribute(refs, 2));
  geo.setAttribute('rnd', new THREE.BufferAttribute(rnds, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false,
    uniforms: {
      tPos: { value: null }, tVel: { value: null }, tHome: { value: sim.homeTexture },
      uSize: { value: CFG.pointSize }, uPR: { value: pixelRatio },
      // Shared THREE.Color objects: changing a category colour (theme switch) updates these too.
      uMatColor: { value: nodes.map(n => CATEGORIES[n.cat].col) },
      uMem: { value: nodes.map(() => 0) },
      uShadow: { value: new THREE.Color(LC.noirIvoire) },
      uLight: { value: new THREE.Color('#f7f2e4') },
      uShadowMix: { value: 0.3 }, uBoost: { value: 1.15 },
    },
    vertexShader: particleVertexShader(nodes.length),
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
  });
  const points = new THREE.Points(geo, material);
  points.frustumCulled = false; // the bounding box of the (unused) position attribute is meaningless
  const u = material.uniforms;

  return {
    points,

    /** Point at the latest simulation output and copy the collective memory per material. */
    update(nodes) {
      u.tPos.value = sim.positionTexture;
      u.tVel.value = sim.velocityTexture;
      nodes.forEach((n, i) => { u.uMem.value[i] = n.mem; }); // in place: no new array per frame
    },

    setPixelRatio(pr) { u.uPR.value = pr; },

    setTheme(theme) {
      u.uShadow.value.set(theme.shadow);
      u.uLight.value.set(theme.light);
      u.uShadowMix.value = theme.shadowMix;
      u.uBoost.value = theme.boost;
    },
  };
}
