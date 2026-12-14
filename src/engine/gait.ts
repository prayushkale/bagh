import * as THREE from 'three';

export const TIGER_PAW_BONES = [
  'tiger_L_PawF',
  'tiger_R_PawF',
  'tiger_L_PawH',
  'tiger_R_PawH',
] as const;

export interface PawGaitInfo {
  index: number;
  name: string;
  isForepaw: boolean;
  minY: number;
  phase: number;
  lift: number;
  at: THREE.Vector3;
}

export interface PawTouchdownEvent {
  pawIndex: number;
  x: number;
  z: number;
  simTime: number;
  animTime: number;
  strength: number;
  isForepaw: boolean;
}

export type RippleTuple = [x: number, z: number, age: number, strength: number];

export interface GaitProfile {
  speed: number;
  duration: number;
  groundY: number;
  paws: PawGaitInfo[];
  rootZ: (animTime: number) => number;
  ripples: (
    time: number,
    maxAge?: number,
    speedScale?: number,
    includePrewarm?: boolean
  ) => RippleTuple[];
}

/**
 * Samples 240 steps across the quadruped walk clip to measure exact stance velocities,
 * touchdown/liftoff phases, lowest sole height, and a zero-slip cumulative displacement curve.
 */
export function analyzeQuadrupedGait(
  root: THREE.Object3D,
  mesh: THREE.SkinnedMesh,
  mixer: THREE.AnimationMixer,
  clip: THREE.AnimationClip,
  pawBoneNames: readonly string[] = TIGER_PAW_BONES
): GaitProfile {
  const action = mixer.clipAction(clip);
  action.play();

  const duration = clip.duration;
  const steps = 240;
  const dt = duration / steps;

  const pawObjs = pawBoneNames.map((name) => {
    const obj = root.getObjectByName(name);
    if (!obj) {
      throw new Error(`Missing expected paw bone "${name}" in tiger rig`);
    }
    return obj;
  });

  const samples: THREE.Vector3[][] = pawObjs.map(() => []);
  const tmp = new THREE.Vector3();
  let minMeshY = Infinity;

  const posCount = mesh.geometry.attributes.position.count;

  for (let k = 0; k <= steps; k++) {
    const sampleTime = k === steps ? 0 : (k / steps) * duration;
    mixer.setTime(sampleTime);
    root.updateMatrixWorld(true);

    for (let j = 0; j < pawObjs.length; j++) {
      samples[j].push(pawObjs[j].getWorldPosition(tmp).clone());
    }

    if (k % 10 === 0) {
      mesh.skeleton.update();
      for (let vi = 0; vi < posCount; vi += 2) {
        mesh.getVertexPosition(vi, tmp);
        tmp.applyMatrix4(mesh.matrixWorld);
        if (tmp.y < minMeshY) {
          minMeshY = tmp.y;
        }
      }
    }
  }

  let totalSpeed = 0;
  let totalStanceSamples = 0;
  const stepSpeedSum = new Float32Array(steps);
  const stepSpeedCount = new Float32Array(steps);

  const paws: PawGaitInfo[] = samples.map((track, idx) => {
    let minY = Infinity;
    for (let k = 0; k < steps; k++) {
      if (track[k].y < minY) minY = track[k].y;
    }

    // Detect exact swing-to-stance water-surface entry: pick the start of the longest
    // continuous low-height stance run so tiny pelvis-bob ripples can never trigger false crossings
    const stanceEps = 0.012;
    const inStance = track.map((p) => p.y <= minY + stanceEps);

    for (let k = 0; k < steps; k++) {
      if (inStance[k] && inStance[k + 1]) {
        const v = -(track[k + 1].z - track[k].z) / dt;
        if (v > 0.01) {
          totalSpeed += v;
          totalStanceSamples++;
          stepSpeedSum[k] += v;
          stepSpeedCount[k]++;
        }
      }
    }

    // Find the longest cyclic contiguous run of `inStance === true`
    let bestStart = 0;
    let bestLen = 0;
    for (let k = 0; k < steps; k++) {
      const prev = (k - 1 + steps) % steps;
      if (inStance[k] && !inStance[prev]) {
        let len = 0;
        while (len < steps && inStance[(k + len) % steps]) len++;
        if (len > bestLen) {
          bestLen = len;
          bestStart = k;
        }
      }
    }

    const tdPrev = (bestStart - 1 + steps) % steps;
    const targetY = minY + stanceEps;
    const denom = track[tdPrev].y - track[bestStart].y;
    const tdFrac =
      Math.abs(denom) > 1e-6 ? Math.min(Math.max((track[tdPrev].y - targetY) / denom, 0), 1) : 0;
    const liftStep = (bestStart + bestLen) % steps;

    const exactStep = (tdPrev + tdFrac) % steps;
    const atPos = track[tdPrev].clone().lerp(track[bestStart], tdFrac);
    const name = pawBoneNames[idx];
    const isForepaw = name.includes('PawF') || idx < 2;
    return {
      index: idx,
      name,
      isForepaw,
      minY,
      phase: (exactStep / steps) * duration,
      lift: (liftStep / steps) * duration,
      at: atPos,
    };
  });

  const meanSpeed = totalStanceSamples > 0 ? totalSpeed / totalStanceSamples : 0.8;

  const cumZ = new Float32Array(steps + 1);
  for (let k = 0; k < steps; k++) {
    const instSpeed =
      stepSpeedCount[k] > 0 ? stepSpeedSum[k] / stepSpeedCount[k] : meanSpeed;
    // Guarantee strictly positive forward prowl speed at every micro-interval
    cumZ[k + 1] = cumZ[k] + Math.max(instSpeed, meanSpeed * 0.25) * dt;
  }
  const cycleDist = cumZ[steps];

  const rootZ = (animTime: number): number => {
    const cycle = Math.floor(animTime / duration);
    const local = ((animTime - cycle * duration) / duration) * steps;
    const idx = Math.min(Math.max(Math.floor(local), 0), steps - 1);
    const frac = local - idx;
    return cycle * cycleDist + cumZ[idx] + (cumZ[idx + 1] - cumZ[idx]) * frac;
  };

  // Refine groundY at forepaw mid-stance so planted paws wade ~1.8 cm into shallow tidal water (y = 0)
  mixer.setTime((paws[0].phase + 0.12 * duration) % duration);
  root.updateMatrixWorld(true);
  mesh.skeleton.update();
  const plantedPos = pawObjs[0].getWorldPosition(new THREE.Vector3());
  let soleY = minMeshY;
  let foundNearPaw = false;
  let nearMinY = Infinity;
  for (let vi = 0; vi < posCount; vi++) {
    mesh.getVertexPosition(vi, tmp);
    tmp.applyMatrix4(mesh.matrixWorld);
    if (tmp.distanceTo(plantedPos) < 0.14 && tmp.y < nearMinY) {
      nearMinY = tmp.y;
      foundNearPaw = true;
    }
  }
  if (foundNearPaw) {
    soleY = nearMinY;
  }
  // Offset slightly (+0.018 m) so tiger paws submerge ankle-deep (~1.8 cm) into the y = 0 water sheet
  const groundY = soleY + 0.018;

  const ripples = (
    time: number,
    maxAge = 2.0,
    speedScale = 1.0,
    includePrewarm = false
  ): RippleTuple[] => {
    const scale = Math.max(speedScale, 0.05);
    const animNow = time * scale;
    const animWindow = maxAge * scale;
    const out: RippleTuple[] = [];

    const cMin = Math.floor((animNow - animWindow) / duration) - 1;
    const cMax = Math.floor(animNow / duration) + 1;

    for (let pIdx = 0; pIdx < paws.length; pIdx++) {
      const paw = paws[pIdx];
      const strength = paw.isForepaw ? 1.0 : 0.74;
      for (let c = cMin; c <= cMax; c++) {
        const tdAnim = c * duration + paw.phase;
        if (tdAnim < 0 && !includePrewarm) continue;
        const age = (animNow - tdAnim) / scale;
        if (age < 0 || age > maxAge) continue;
        out.push([paw.at.x, paw.at.z + rootZ(tdAnim), age, strength]);
      }
    }

    out.sort((a, b) => a[2] - b[2]);
    return out;
  };

  return {
    speed: cycleDist / duration,
    duration,
    groundY,
    paws,
    rootZ,
    ripples,
  };
}
