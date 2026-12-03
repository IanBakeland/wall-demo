// GPU particle simulation (GPGPU). Particle state lives in two float textures on the GPU:
// texturePosition (xyz + seed) and textureVelocity (xyz + hand attachment). Each frame
// GPUComputationRenderer runs the velocity shader, then the position shader, ping-ponging
// between render targets. See src/simulation/shaders.js for the physics.
import * as THREE from 'three';
import { GPUComputationRenderer } from 'three/addons/misc/GPUComputationRenderer.js';
import { CFG } from '../config.js';
import { VELOCITY_SHADER, POSITION_SHADER } from './shaders.js';

export function createSimulation(renderer, { nodes, links }, rand, gauss) {
  const size = CFG.size, count = size * size;
  const gpu = new GPUComputationRenderer(size, size, renderer);
  const pos0 = gpu.createTexture(), vel0 = gpu.createTexture();

  // Home positions: most particles belong to a material cloud, the rest (filamentShare)
  // sit along a link between two materials. Note: rand() call order defines the web's shape.
  const homeData = new Float32Array(count * 4);
  const posData = pos0.image.data; // velocity texture stays all zero (createTexture() is zero-filled)
  for (let i = 0; i < count; i++) {
    let x, y, z, mi;
    if (rand() > CFG.filamentShare) {
      mi = rand() * nodes.length | 0;
      const n = nodes[mi];
      x = n.pos.x + gauss() * n.sigma * 1.3; y = n.pos.y + gauss() * n.sigma; z = n.pos.z + gauss() * n.sigma;
    } else {
      const [a, b] = links[rand() * links.length | 0], t = rand();
      const A = nodes[a].pos, B = nodes[b].pos;
      mi = t < 0.5 ? a : b; // filament particles take the colour of the closer material
      x = A.x + (B.x - A.x) * t + gauss() * 0.09;
      y = A.y + (B.y - A.y) * t + gauss() * 0.09;
      z = A.z + (B.z - A.z) * t + gauss() * 0.09;
    }
    const o = i * 4;
    homeData[o] = posData[o] = x;
    homeData[o + 1] = posData[o + 1] = y;
    homeData[o + 2] = posData[o + 2] = z;
    homeData[o + 3] = mi;
    posData[o + 3] = rand(); // per-particle seed
  }
  const homeTexture = new THREE.DataTexture(homeData, size, size, THREE.RGBAFormat, THREE.FloatType);
  homeTexture.needsUpdate = true;

  const velVar = gpu.addVariable('textureVelocity', VELOCITY_SHADER, vel0);
  const posVar = gpu.addVariable('texturePosition', POSITION_SHADER, pos0);
  gpu.setVariableDependencies(velVar, [posVar, velVar]);
  gpu.setVariableDependencies(posVar, [posVar, velVar]);

  const uniforms = velVar.material.uniforms;
  Object.assign(uniforms, {
    uTime: { value: 0 }, uDt: { value: 0.016 }, tHome: { value: homeTexture },
    uHand: { value: [new THREE.Vector4(), new THREE.Vector4()] },   // xyz = position, w = active
    uHandVel: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uPinch: { value: [0, 0] },
    uFold: { value: CFG.fold }, uFoldScale: { value: CFG.foldScale }, uFoldSpeed: { value: CFG.foldSpeed },
    uNoiseScale: { value: CFG.noiseScale }, uNoiseSpeed: { value: CFG.noiseSpeed }, uFlow: { value: CFG.flow },
    uHomeK: { value: CFG.homeK }, uDrag: { value: CFG.drag }, uMaxSpeed: { value: CFG.maxSpeed },
    uRadius: { value: CFG.handRadius }, uGrab: { value: CFG.grab }, uRelease: { value: CFG.release },
    uFollowK: { value: CFG.followK }, uStir: { value: CFG.stir },
    uOrbitOpen: { value: CFG.orbitOpen }, uOrbitPinch: { value: CFG.orbitPinch },
  });
  const posUniforms = posVar.material.uniforms;
  posUniforms.uDt = { value: 0.016 };

  // Returns an error string if float render targets are unsupported (old/mobile GPUs).
  const error = gpu.init();

  return {
    count, uniforms, homeTexture, error,

    /** Copies hand state into the shader uniforms (max. 2 hands). */
    setHands(hands) {
      hands.forEach((h, i) => {
        uniforms.uHand.value[i].set(h.pos.x, h.pos.y, h.pos.z, h.active ? 1 : 0);
        if (h.active) uniforms.uHandVel.value[i].copy(h.vel);
        else uniforms.uHandVel.value[i].set(0, 0, 0);
        uniforms.uPinch.value[i] = h.pinch;
      });
    },

    step(time, dt) {
      uniforms.uTime.value = time;
      uniforms.uDt.value = dt;
      posUniforms.uDt.value = dt;
      gpu.compute();
    },

    get positionTexture() { return gpu.getCurrentRenderTarget(posVar).texture; },
    get velocityTexture() { return gpu.getCurrentRenderTarget(velVar).texture; },
  };
}
