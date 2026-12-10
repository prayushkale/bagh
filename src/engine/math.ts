import * as THREE from 'three';

export const HASH_OFFSET = 1073741824;
export const MUD_CELL_SIZE = 0.56;
export const MAX_WAKE_STEPS = 12;

export interface SharedUniforms {
  [uniform: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uFocus: THREE.IUniform<number>;
  uProj: THREE.IUniform<number>;
  uAperture: THREE.IUniform<number>;
  uFade: THREE.IUniform<number>;
  uMirror: THREE.IUniform<number>;
  uWorldReveal: THREE.IUniform<number>;
  uReducedMotion: THREE.IUniform<number>;
}

export interface WakeUniformRecord {
  [uniform: string]: THREE.IUniform;
  uTiger: THREE.IUniform<THREE.Vector3>;
  uStep: THREE.IUniform<THREE.Vector4[]>;
  uStepN: THREE.IUniform<number>;
}

export interface WakeUniformController {
  uniforms: WakeUniformRecord;
  update: (
    tigerPos: { x: number; y: number; z: number },
    steps: ReadonlyArray<readonly [number, number, number, number]>
  ) => void;
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function wihash(value: number): number {
  let x = value >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

export function wh2(ix: number, iy: number, seed: number): number {
  const a = Math.imul((ix + HASH_OFFSET) | 0, 0x8da6b343) >>> 0;
  const b = wihash((((iy + HASH_OFFSET) | 0) ^ (seed >>> 0)) >>> 0);
  return wihash((a ^ b) >>> 0) / 4294967296;
}

export function wh3(ix: number, iy: number, iz: number, seed: number): number {
  const a = Math.imul((ix + HASH_OFFSET) | 0, 0x8da6b343) >>> 0;
  const b = Math.imul((iy + HASH_OFFSET) | 0, 0xd8163841) >>> 0;
  const c = wihash((((iz + HASH_OFFSET) | 0) ^ (seed >>> 0)) >>> 0);
  return wihash((a ^ b ^ c) >>> 0) / 4294967296;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function wnoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = wh2(ix, iz, 7);
  const b = wh2(ix + 1, iz, 7);
  const c = wh2(ix, iz + 1, 7);
  const d = wh2(ix + 1, iz + 1, 7);
  const ab = a + (b - a) * fx;
  const cd = c + (d - c) * fx;
  return ab + (cd - ab) * fz;
}

/**
 * Sundarbans tidal creek centerline and half-width at world z.
 * Widened (~0.76 m half-width) for a 250 kg Bengal tiger's stance so x = 0 stays submerged.
 */
export function tideRiver(z: number): [centerX: number, halfWidth: number] {
  const centerX = 0.11 * Math.sin(0.24 * z + 0.7) + 0.04 * Math.sin(0.67 * z + 2.0);
  const halfWidth = 0.76 + 0.09 * Math.sin(0.55 * z) + 0.05 * Math.sin(1.45 * z + 1.3);
  return [centerX, halfWidth];
}

/**
 * Signed distance-like shore field (< 0 inside the flooded tidal channel, > 0 on exposed mudbanks).
 */
export function tideShore(x: number, z: number): number {
  const [centerX, halfWidth] = tideRiver(z);
  return Math.abs(x - centerX) - halfWidth + 0.08 * (wnoise(x * 1.9, z * 1.1) - 0.5);
}

/**
 * Analytical Sundarbans mudbank & tidal bed height (m), matching COMMON_GLSL wHeight to < 1e-4 m.
 */
export function tideHeight(x: number, z: number, detail = 1): number {
  const e = tideShore(x, z);
  let h =
    0.048 * smoothstep(-0.04, 0.28, e) +
    0.14 * smoothstep(0.32, 1.85, e) +
    0.13 * smoothstep(1.6, 5.2, e) -
    0.045 * smoothstep(0.0, -0.16, e) +
    (wnoise(x * 2.1, z * 2.1) - 0.5) * 0.075 * smoothstep(0.03, 0.65, e);

  const cx0 = Math.floor(x / MUD_CELL_SIZE);
  const cz0 = Math.floor(z / MUD_CELL_SIZE);

  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const ci = cx0 + i;
      const cj = cz0 + j;
      const ctrX = (ci + 0.15 + 0.7 * wh2(ci, cj, 11)) * MUD_CELL_SIZE;
      const ctrZ = (cj + 0.15 + 0.7 * wh2(ci, cj, 23)) * MUD_CELL_SIZE;
      const ec = tideShore(ctrX, ctrZ);
      if (ec < -0.08 || wh2(ci, cj, 37) > (ec < 0.7 ? 0.8 : 0.45)) continue;

      const asp = 1.0 + 0.7 * wh2(ci, cj, 59);
      const baseRad = (0.08 + 0.15 * wh2(ci, cj, 41)) * (1.0 + 1.2 * smoothstep(0.5, 3.0, ec));
      const rad = Math.min(Math.min(baseRad, 0.5), (Math.abs(ctrX) - 0.32) / asp);
      if (rad < 0.04) continue;

      const ang = 6.2832 * wh2(ci, cj, 53);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const dx = x - ctrX;
      const dz = z - ctrZ;
      const qx = (ca * dx + sa * dz) / asp;
      const qz = -sa * dx + ca * dz;
      const t = 1.0 - (qx * qx + qz * qz) / (rad * rad);
      if (t <= 0.0) continue;

      const isHardClay = wh2(ci, cj, 67) < 0.28;
      const top = rad * (0.4 + 0.28 * wh2(ci, cj, 71));
      const hm =
        top *
        (isHardClay
          ? Math.pow(t, 0.55) * (1.0 + detail * 0.24 * (wnoise(x * 45.0, z * 45.0) - 0.5))
          : t * Math.sqrt(t));
      h += hm;
    }
  }
  return h;
}

export function createSharedUniforms(): SharedUniforms {
  return {
    uTime: { value: 0 },
    uFocus: { value: 1.4 },
    uProj: { value: 1000 },
    uAperture: { value: 8 },
    uFade: { value: 1 },
    uMirror: { value: 0 },
    uWorldReveal: { value: 0.12 },
    uReducedMotion: { value: 0 },
  };
}

export function createWakeUniforms(): WakeUniformController {
  const stepVecs = Array.from({ length: MAX_WAKE_STEPS }, () => new THREE.Vector4());
  const uniforms: WakeUniformRecord = {
    uTiger: { value: new THREE.Vector3() },
    uStep: { value: stepVecs },
    uStepN: { value: 0 },
  };
  return {
    uniforms,
    update(tigerPos, steps) {
      uniforms.uTiger.value.set(tigerPos.x, tigerPos.y, tigerPos.z);
      const count = Math.min(steps.length, MAX_WAKE_STEPS);
      for (let i = 0; i < count; i++) {
        const s = steps[i];
        stepVecs[i].set(s[0], s[1], s[2], s[3]);
      }
      uniforms.uStepN.value = count;
    },
  };
}
