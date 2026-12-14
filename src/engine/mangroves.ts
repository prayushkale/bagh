import * as THREE from 'three';
import {
  clamp,
  lerp,
  mulberry32,
  smoothstep,
  tideHeight,
  wh2,
  type SharedUniforms,
  type WakeUniformRecord,
} from './math';
import { POINT_SPRITE_FRAG_GLSL } from '../shaders/common.glsl';
import {
  AIR_MOTE_COUNT,
  FIREFLIES_FRAG_GLSL,
  FIREFLIES_VERT_GLSL,
  FIREFLY_BOX_L,
  FIREFLY_BOX_W,
  FIREFLY_BOX_Z_OFFSET,
  FIREFLY_COUNT,
  MANGROVE_OCCLUDER_FRAG_GLSL,
  MANGROVE_OCCLUDER_VERT_GLSL,
  MANGROVE_POINTS_VERT_GLSL,
  MARSH_REEDS_VERT_GLSL,
  MAX_TREES_PER_SLOT,
  REED_CELL_SIZE,
} from '../shaders/mangroves.glsl';

const SLOT_LEN_Z = 5.6;
const NUM_VARIATION_TEMPLATES = 4;
const NUM_SCROLL_SLOTS = 13;
const REED_GRID_DIM = 116;
const REED_BLADE_PTS = 18;

interface MangroveSpeciesSpec {
  H: [number, number];
  R0: [number, number];
  kids: [number, number];
  propRoots: [number, number];
  pneumatophores: [number, number];
  lv: number;
  sp: number;
  ds: number;
  leafPts: 13 | 7 | 3;
  leafLen: [number, number];
  clumpRad: [number, number];
  clumpCount: number;
  goldVeins: number;
  lean: [number, number];
  trunkFrac: [number, number];
  branchAng: [number, number];
  limbFrac: [number, number];
}

const MANGROVE_SPECIES: readonly MangroveSpeciesSpec[] = [
  // Tier 0: Near-channel Rhizophora mucronata with dense arching stilt prop-roots & pneumatophores
  {
    H: [2.7, 3.6],
    R0: [0.16, 0.24],
    kids: [3, 4],
    propRoots: [8, 11],
    pneumatophores: [14, 22],
    lv: 3,
    sp: 0.018,
    ds: 0.010,
    leafPts: 13,
    leafLen: [0.05, 0.08],
    clumpRad: [0.22, 0.34],
    clumpCount: 64,
    goldVeins: 4,
    lean: [0.14, 0.34],
    trunkFrac: [0.18, 0.26],
    branchAng: [0.80, 1.22],
    limbFrac: [0.48, 0.64],
  },
  // Tier 1: Mid-bank Sonneratia / Bruguiera mangrove
  {
    H: [2.5, 3.5],
    R0: [0.10, 0.15],
    kids: [2, 3],
    propRoots: [5, 7],
    pneumatophores: [8, 14],
    lv: 3,
    sp: 0.026,
    ds: 0.015,
    leafPts: 7,
    leafLen: [0.055, 0.085],
    clumpRad: [0.18, 0.26],
    clumpCount: 42,
    goldVeins: 2,
    lean: [0.04, 0.18],
    trunkFrac: [0.22, 0.30],
    branchAng: [0.62, 1.02],
    limbFrac: [0.45, 0.56],
  },
  // Tier 2: Far Sundarbans canopy backdrop mangrove
  {
    H: [3.2, 4.8],
    R0: [0.14, 0.22],
    kids: [3, 4],
    propRoots: [2, 4],
    pneumatophores: [0, 0],
    lv: 2,
    sp: 0.052,
    ds: 0.032,
    leafPts: 3,
    leafLen: [0.12, 0.18],
    clumpRad: [0.36, 0.56],
    clumpCount: 84,
    goldVeins: 1,
    lean: [0.0, 0.12],
    trunkFrac: [0.24, 0.32],
    branchAng: [0.65, 1.05],
    limbFrac: [0.45, 0.60],
  },
];

const LEAF_STENCILS: Record<13 | 7 | 3, ReadonlyArray<readonly [number, number]>> = {
  13: [
    [1, 0], [0.84, 0.16], [0.84, -0.16], [0.64, 0.27], [0.64, -0.27],
    [0.42, 0.30], [0.42, -0.30], [0.20, 0.22], [0.20, -0.22],
    [0.02, 0], [0.30, 0], [0.55, 0], [0.78, 0],
  ],
  7: [
    [1, 0], [0.70, 0.24], [0.70, -0.24], [0.35, 0.24], [0.35, -0.24], [0.02, 0], [0.50, 0],
  ],
  3: [
    [1, 0], [0.45, 0.25], [0.45, -0.25],
  ],
};

interface BranchCurve {
  p: THREE.Vector3[];
  r: number[];
  len: number;
  lvl: number;
  s0: number;
  sd: number;
  tw: number;
  gold: Set<number>;
  end: THREE.Vector3;
  isRoot: boolean;
}

export interface MangroveTreePlacement {
  x: number;
  z: number;
  kind: number;
  side: number;
  r: number;
}

export interface MangroveClusterTemplate {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  occluder: THREE.BufferGeometry;
  trees: MangroveTreePlacement[];
  pneumatophoreCount: number;
}

export interface MangroveSystem {
  group: THREE.Group;
  reeds: THREE.Points;
  fireflies: THREE.Points;
  update: (
    rootZ: number,
    headPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    isMobile: boolean,
    tigerGlints?: THREE.Vector4[],
    fx?: {
      roarOrigin?: THREE.Vector3;
      roarImpulse?: number;
      pointerAttract?: THREE.Vector4;
    }
  ) => void;
}

function randRange([lo, hi]: [number, number], rng: () => number): number {
  return lo + (hi - lo) * rng();
}

function orthoBasis(dir: THREE.Vector3): { u: THREE.Vector3; v: THREE.Vector3 } {
  const u = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  u.addScaledVector(dir, -u.dot(dir)).normalize();
  const v = new THREE.Vector3().crossVectors(dir, u);
  return { u, v };
}

function parallelTransportFrames(pts: THREE.Vector3[]): { N: THREE.Vector3[]; B: THREE.Vector3[] } {
  const n = pts.length;
  const T: THREE.Vector3[] = [];
  const N: THREE.Vector3[] = [];
  const B: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    T.push(
      new THREE.Vector3()
        .subVectors(pts[Math.min(i + 1, n - 1)], pts[Math.max(i - 1, 0)])
        .normalize()
    );
  }
  let curN = orthoBasis(T[0]).u;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      curN = N[i - 1].clone().addScaledVector(T[i], -N[i - 1].dot(T[i])).normalize();
    }
    N.push(curN);
    B.push(new THREE.Vector3().crossVectors(T[i], curN));
  }
  return { N, B };
}

function createDotAccumulator() {
  const pos: number[] = [];
  const nrm: number[] = [];
  const att: number[] = [];
  return {
    pos,
    nrm,
    att,
    dot(
      x: number,
      y: number,
      z: number,
      nx: number,
      ny: number,
      nz: number,
      treeIdx: number,
      arcS: number,
      kind: number,
      seed: number
    ) {
      if (y < -0.18) return;
      pos.push(x, y, z);
      nrm.push(nx, ny, nz);
      att.push(treeIdx, arcS, kind, seed);
    },
  };
}

function growRhizophoraSkeleton(
  rng: () => number,
  spec: MangroveSpeciesSpec,
  bankSide: number
): { branches: BranchCurve[]; pneumatophores: Array<[number, number, number]> } {
  const H = randRange(spec.H, rng);
  const R0 = randRange(spec.R0, rng);
  const twistRate = (rng() < 0.5 ? -1 : 1) * Math.tan(lerp(0.20, 0.38, rng()));
  const branches: BranchCurve[] = [];

  const traceSegment = (cfg: {
    p0: THREE.Vector3;
    d0: THREE.Vector3;
    len: number;
    r0: number;
    r1: number;
    lvl: number;
    s0: number;
    sd?: number;
    tro: number;
    wig: number;
    isRoot?: boolean;
  }): BranchCurve => {
    const steps = Math.max(4, Math.ceil(cfg.len / 0.038));
    const ds = cfg.len / steps;
    const p = [cfg.p0.clone()];
    const r = [cfg.r0];
    const dir = cfg.d0.clone().normalize();
    const ph = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
    const fq = [lerp(2.0, 4.4, rng()), lerp(2.0, 4.4, rng()), lerp(2.0, 4.4, rng())];

    for (let k = 1; k <= steps; k++) {
      const s = k * ds;
      dir.x += cfg.wig * Math.sin(ph[0] + fq[0] * s) * ds;
      dir.z += cfg.wig * Math.sin(ph[2] + fq[2] * s) * ds;
      dir.y += (cfg.tro + 0.35 * cfg.wig * Math.sin(ph[1] + fq[1] * s)) * ds;
      dir.normalize();
      p.push(p[k - 1].clone().addScaledVector(dir, ds));
      r.push(lerp(cfg.r0, cfg.r1, Math.pow(k / steps, 0.72)));
    }
    const curve: BranchCurve = {
      p,
      r,
      len: cfg.len,
      lvl: cfg.lvl,
      s0: cfg.s0,
      sd: cfg.sd ?? 1,
      tw: twistRate / Math.max(r[steps >> 1], 0.035),
      gold: new Set(),
      end: dir.clone(),
      isRoot: cfg.isRoot ?? false,
    };
    branches.push(curve);
    return curve;
  };

  const tangentAt = (b: BranchCurve, idx: number): THREE.Vector3 =>
    new THREE.Vector3()
      .subVectors(b.p[Math.min(idx + 1, b.p.length - 1)], b.p[Math.max(idx - 1, 0)])
      .normalize();

  const tropisms = [0.35, 0.28, 0.10, 0.14];

  const spawnChild = (
    parent: BranchCurve,
    idx: number,
    tiltAng: number,
    azimAng: number,
    len: number,
    rad: number
  ) => {
    const t = tangentAt(parent, idx);
    const { u, v } = orthoBasis(t);
    const dir = t
      .multiplyScalar(Math.cos(tiltAng))
      .addScaledVector(u, Math.cos(azimAng) * Math.sin(tiltAng))
      .addScaledVector(v, Math.sin(azimAng) * Math.sin(tiltAng));
    const nextLvl = parent.lvl + 1;
    const isTip = nextLvl >= spec.lv;
    const child = traceSegment({
      p0: parent.p[idx],
      d0: dir,
      len,
      r0: rad,
      r1: rad * (isTip ? 0.20 : 0.56),
      lvl: nextLvl,
      s0: parent.s0 + (parent.len * idx) / (parent.p.length - 1),
      tro: tropisms[Math.min(nextLvl, 3)],
      wig: 0.85,
    });
    if (rng() < ([0, 0.5, 0.3, 0.1][nextLvl] ?? 0)) child.gold.add(0);
    subdivideCrown(child);
  };

  function subdivideCrown(b: BranchCurve) {
    if (b.lvl >= spec.lv) return;
    const last = b.p.length - 1;
    const nKids =
      b.lvl === 0
        ? spec.kids[0] + Math.floor(rng() * (spec.kids[1] - spec.kids[0] + 1))
        : 2 + (rng() < 0.35 ? 1 : 0);
    const baseAz = b.lvl === 0 ? (bankSide > 0 ? Math.PI : 0) + (rng() - 0.5) * 0.6 : rng() * 6.28;

    for (let k = 0; k < nKids; k++) {
      const isMain = b.lvl === 0;
      const len = isMain ? H * randRange(spec.limbFrac, rng) : b.len * lerp(0.55, 0.75, rng());
      spawnChild(
        b,
        last,
        isMain ? randRange(spec.branchAng, rng) : lerp(0.55, 0.95, rng()),
        baseAz + ((k + 0.35 * (rng() - 0.5)) / nKids) * Math.PI * 2,
        len,
        b.r[last] * Math.pow(1 / nKids, 0.42) * lerp(0.85, 1.0, rng())
      );
    }
    if (b.lvl === 1) {
      const sideCount = rng() < 0.6 ? 1 : 2;
      for (let k = 0; k < sideCount; k++) {
        const idx = Math.round(lerp(0.35, 0.75, rng()) * last);
        spawnChild(b, idx, lerp(0.7, 1.1, rng()), rng() * 6.28, b.len * lerp(0.4, 0.6, rng()), b.r[idx] * 0.5);
      }
    }
  }

  // Main gnarled mangrove trunk leaning toward tidal creek
  const leanVec = new THREE.Vector3(-bankSide * randRange(spec.lean, rng), 1, (rng() - 0.5) * 0.22);
  const trunk = traceSegment({
    p0: new THREE.Vector3(0, 0.12, 0),
    d0: leanVec,
    len: 0.35 + H * randRange(spec.trunkFrac, rng),
    r0: R0 * 0.88,
    r1: R0 * 0.74,
    lvl: 0,
    s0: 0.12,
    tro: tropisms[0],
    wig: 0.52,
  });
  for (let g = 0; g < spec.goldVeins; g++) {
    trunk.gold.add(Math.floor((g / spec.goldVeins) * 1000 + rng() * 80));
  }
  subdivideCrown(trunk);

  // Arching Rhizophora stilt prop-roots springing high from the trunk & plunging into wet mud!
  const nProps = spec.propRoots[0] + Math.floor(rng() * (spec.propRoots[1] - spec.propRoots[0] + 1));
  for (let i = 0; i < nProps; i++) {
    // Bias prop-roots slightly toward the tidal channel (-bankSide) so vertical dark root cages frame Chapter II
    const azim = ((i + 0.45 * (rng() - 0.5)) / nProps) * Math.PI * 2;
    const spawnHeight = lerp(0.22, Math.min(0.95, trunk.p[trunk.p.length - 1].y * 0.85), rng());
    let attachIdx = trunk.p.findIndex((pt) => pt.y >= spawnHeight);
    if (attachIdx < 0) attachIdx = Math.floor(trunk.p.length * 0.5);

    const outHoriz = lerp(0.55, 0.92, rng());
    const initUp = lerp(-0.15, 0.18, rng()); // arches outward first, then plunges down via strong -tro!
    const rootLen = spawnHeight + lerp(0.45, 0.92, rng());
    const prop = traceSegment({
      p0: trunk.p[attachIdx],
      d0: new THREE.Vector3(
        Math.cos(azim) * outHoriz - bankSide * 0.18,
        initUp,
        Math.sin(azim) * outHoriz
      ),
      len: rootLen,
      r0: R0 * lerp(0.28, 0.44, rng()),
      r1: R0 * 0.16,
      lvl: 1,
      s0: spawnHeight,
      sd: -1,
      tro: -1.45, // Catenary plunge straight down into the tidal mudflat!
      wig: 0.45,
      isRoot: true,
    });
    if (rng() < 0.38) prop.gold.add(0);

    // Secondary stilt-root fork mid-arch (classic Rhizophora root lattice!)
    if (prop.p.length > 6 && rng() < 0.65) {
      const forkIdx = Math.floor(prop.p.length * lerp(0.35, 0.60, rng()));
      const forkAz = azim + (rng() - 0.5) * 0.9;
      traceSegment({
        p0: prop.p[forkIdx],
        d0: new THREE.Vector3(Math.cos(forkAz) * 0.55, -0.55, Math.sin(forkAz) * 0.55),
        len: Math.max(0.35, prop.p[forkIdx].y + 0.30),
        r0: prop.r[forkIdx] * 0.72,
        r1: R0 * 0.12,
        lvl: 2,
        s0: prop.p[forkIdx].y,
        sd: -1,
        tro: -1.55,
        wig: 0.38,
        isRoot: true,
      });
    }
  }

  // Conical vertical pneumatophore breathing-roots rising out of the mud around the tree
  const nPneum =
    spec.pneumatophores[0] +
    Math.floor(rng() * (spec.pneumatophores[1] - spec.pneumatophores[0] + 1));
  const pneumatophores: Array<[number, number, number]> = [];
  for (let i = 0; i < nPneum; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = lerp(0.35, 1.35, Math.sqrt(rng()));
    const px = Math.cos(ang) * dist;
    const pz = Math.sin(ang) * dist;
    const ph = lerp(0.14, 0.34, rng() * rng());
    pneumatophores.push([px, pz, ph]);
    traceSegment({
      p0: new THREE.Vector3(px, -0.06, pz),
      d0: new THREE.Vector3((rng() - 0.5) * 0.12, 1.0, (rng() - 0.5) * 0.12),
      len: ph + 0.06,
      r0: lerp(0.018, 0.030, rng()),
      r1: 0.006,
      lvl: 2,
      s0: 0,
      sd: 1,
      tro: 0.4,
      wig: 0.25,
      isRoot: true,
    });
  }

  return { branches, pneumatophores };
}

function sampleBarkDots(
  acc: ReturnType<typeof createDotAccumulator>,
  b: BranchCurve,
  spec: MangroveSpeciesSpec,
  treeIdx: number,
  rng: () => number
) {
  const { N, B } = parallelTransportFrames(b.p);
  const segs = b.p.length - 1;
  const segLen = b.len / segs;
  const cols = Math.max(4, Math.min(88, Math.round((2 * Math.PI * b.r[segs >> 1]) / spec.sp)));
  const goldCols = new Set([...b.gold].map((g) => g % cols));

  for (let c = 0; c < cols; c++) {
    const phi0 = ((c + 0.6 * (rng() - 0.5)) / cols) * Math.PI * 2;
    const seed = rng();
    const isGold = goldCols.has(c);
    const radJit = (1 + 0.08 * (rng() - 0.5) + 0.04 * Math.sin(phi0 * 5)) * (isGold ? 1.03 : 1);
    const stepS = spec.ds * (isGold ? 0.62 : ([1, 1, 1.45, 2.1][b.lvl] ?? 2.0));

    for (let s = rng() * stepS; s < b.len; s += stepS * (0.75 + 0.5 * rng())) {
      if (!isGold && rng() > 0.85) continue;
      const fIdx = s / segLen;
      const i0 = Math.min(Math.floor(fIdx), segs - 1);
      const frac = fIdx - i0;
      const rad = lerp(b.r[i0], b.r[i0 + 1], frac) * radJit;
      const phi = phi0 + b.tw * s + 0.15 * Math.sin(s * 2.3 + c * 1.7);
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);

      const nx = lerp(N[i0].x, N[i0 + 1].x, frac) * cp + lerp(B[i0].x, B[i0 + 1].x, frac) * sp;
      const ny = lerp(N[i0].y, N[i0 + 1].y, frac) * cp + lerp(B[i0].y, B[i0 + 1].y, frac) * sp;
      const nz = lerp(N[i0].z, N[i0 + 1].z, frac) * cp + lerp(B[i0].z, B[i0 + 1].z, frac) * sp;
      const nl = Math.hypot(nx, ny, nz) || 1;

      acc.dot(
        lerp(b.p[i0].x, b.p[i0 + 1].x, frac) + (nx / nl) * rad,
        lerp(b.p[i0].y, b.p[i0 + 1].y, frac) + (ny / nl) * rad,
        lerp(b.p[i0].z, b.p[i0 + 1].z, frac) + (nz / nl) * rad,
        nx / nl,
        ny / nl,
        nz / nl,
        treeIdx,
        b.s0 + b.sd * s,
        isGold ? 1 : 0,
        seed
      );
    }
  }
}

function sampleCanopyLeaves(
  acc: ReturnType<typeof createDotAccumulator>,
  b: BranchCurve,
  spec: MangroveSpeciesSpec,
  treeIdx: number,
  rng: () => number
) {
  if (b.isRoot) return;
  const up = new THREE.Vector3(0, 1, 0);
  const spawnClump = (center: THREE.Vector3, rad: number, count: number) => {
    if (center.y < 0.85) return;
    const dir = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const axis1 = new THREE.Vector3();
    const axis2 = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      dir.set(rng() * 2 - 1, rng() * 2 - 0.65, rng() * 2 - 1).normalize();
      const d = rad * lerp(0.55, 1.0, rng());
      pos.set(center.x + dir.x * d, center.y + dir.y * d * 0.7, center.z + dir.z * d);
      const { u, v } = orthoBasis(dir);
      const rot = rng() * Math.PI * 2;
      const len = randRange(spec.leafLen, rng);
      const seed = rng();

      axis1
        .copy(u)
        .multiplyScalar(Math.cos(rot))
        .addScaledVector(v, Math.sin(rot))
        .addScaledVector(up, -0.35)
        .normalize();
      axis2.crossVectors(dir, axis1).normalize();

      for (const [lu, lv] of LEAF_STENCILS[spec.leafPts]) {
        const uOff = lu - 0.15;
        acc.dot(
          pos.x + (axis1.x * uOff + axis2.x * lv) * len,
          pos.y + (axis1.y * uOff + axis2.y * lv) * len,
          pos.z + (axis1.z * uOff + axis2.z * lv) * len,
          dir.x,
          dir.y,
          dir.z,
          treeIdx,
          rad,
          2,
          seed
        );
      }
    }
  };

  const last = b.p.length - 1;
  if (b.lvl >= spec.lv) {
    const r = randRange(spec.clumpRad, rng);
    spawnClump(
      b.p[last].clone().addScaledVector(b.end, r * 0.4),
      r,
      Math.round(spec.clumpCount * Math.pow(r / spec.clumpRad[1], 2))
    );
  }
  if (b.lvl === spec.lv - 1) {
    for (let s = 0.3 * b.len; s < 0.95 * b.len; s += lerp(0.14, 0.22, rng())) {
      const r = 0.7 * randRange(spec.clumpRad, rng);
      spawnClump(
        b.p[Math.round((s / b.len) * last)],
        r,
        Math.round((0.5 * spec.clumpCount * Math.pow(r / spec.clumpRad[1], 2)) / 0.49)
      );
    }
  }
}

function appendTubeOccluder(
  occ: { pos: number[]; tree: number[]; idx: number[] },
  b: BranchCurve,
  treeIdx: number
) {
  const sides = b.r[0] > 0.10 ? 9 : b.r[0] > 0.045 ? 7 : 5;
  const { N, B } = parallelTransportFrames(b.p);
  const baseVert = occ.pos.length / 3;
  const rings: number[] = [];
  for (let i = 0; i < b.p.length; i += 3) rings.push(i);
  if (rings[rings.length - 1] !== b.p.length - 1) rings.push(b.p.length - 1);

  for (const ri of rings) {
    const c = b.p[ri];
    const rad = b.r[ri] * 0.88;
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const ca = Math.cos(a) * rad;
      const sa = Math.sin(a) * rad;
      occ.pos.push(
        c.x + N[ri].x * ca + B[ri].x * sa,
        c.y + N[ri].y * ca + B[ri].y * sa,
        c.z + N[ri].z * ca + B[ri].z * sa
      );
      occ.tree.push(treeIdx);
    }
  }

  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < sides; s++) {
      const i0 = baseVert + r * sides + s;
      const i1 = baseVert + r * sides + ((s + 1) % sides);
      occ.idx.push(i0, i0 + sides, i1, i1, i0 + sides, i1 + sides);
    }
  }
}

function packSortedDotGeometry(
  acc: ReturnType<typeof createDotAccumulator>,
  rng: () => number
): THREE.BufferGeometry {
  const total = acc.pos.length / 3;
  const goldIndices: number[] = [];
  const restIndices: number[] = [];

  for (let i = 0; i < total; i++) {
    if (Math.round(acc.att[4 * i + 2]) % 3 === 1) {
      goldIndices.push(i);
    } else {
      restIndices.push(i);
    }
  }

  // Shuffle non-gold dots so setDrawRange distance thinning stays spatially uniform!
  for (let i = restIndices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = restIndices[i];
    restIndices[i] = restIndices[j];
    restIndices[j] = tmp;
  }

  const order = goldIndices.concat(restIndices);
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  const att = new Float32Array(total * 4);

  for (let outIdx = 0; outIdx < total; outIdx++) {
    const src = order[outIdx];
    pos[3 * outIdx] = acc.pos[3 * src];
    pos[3 * outIdx + 1] = acc.pos[3 * src + 1];
    pos[3 * outIdx + 2] = acc.pos[3 * src + 2];
    nrm[3 * outIdx] = acc.nrm[3 * src];
    nrm[3 * outIdx + 1] = acc.nrm[3 * src + 1];
    nrm[3 * outIdx + 2] = acc.nrm[3 * src + 2];
    att[4 * outIdx] = acc.att[4 * src];
    att[4 * outIdx + 1] = acc.att[4 * src + 1];
    att[4 * outIdx + 2] = acc.att[4 * src + 2];
    att[4 * outIdx + 3] = acc.att[4 * src + 3];
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aN', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('aA', new THREE.BufferAttribute(att, 4));
  geo.userData = { n: total, ng: goldIndices.length };
  return geo;
}

export function generateMangroveCluster(slotSeed: number): MangroveClusterTemplate {
  const rng = mulberry32(1000 + slotSeed * 7919);
  const trees: MangroveTreePlacement[] = [];

  const placeTree = (
    kind: number,
    xRange: [number, number],
    zRange: [number, number],
    forcedSide?: number
  ) => {
    if (trees.length >= MAX_TREES_PER_SLOT) return;
    for (let attempt = 0; attempt < 40; attempt++) {
      const side = forcedSide ?? (rng() < 0.5 ? -1 : 1);
      const x = side * randRange(xRange, rng);
      const z = randRange(zRange, rng);
      const minSep = kind === 2 ? 1.8 : 2.05;
      if (trees.every((t) => Math.hypot(t.x - x, t.z - z) > minSep)) {
        trees.push({
          x,
          z,
          kind,
          side,
          r: MANGROVE_SPECIES[kind].R0[1],
        });
        return;
      }
    }
  };

  // Flanking Rhizophora mangroves on left and right creek mudbanks (clear of the +-0.9m tidal channel)
  placeTree(0, [1.35, 2.05], [0.18 * SLOT_LEN_Z, 0.82 * SLOT_LEN_Z], -1);
  placeTree(0, [1.35, 2.05], [0.18 * SLOT_LEN_Z, 0.82 * SLOT_LEN_Z], 1);
  for (let i = 0; i < 3; i++) placeTree(1, [2.3, 5.6], [0, SLOT_LEN_Z]);
  for (let i = 0; i < 5; i++) placeTree(2, [5.8, 16.5], [0, SLOT_LEN_Z]);

  const nearAcc = createDotAccumulator();
  const farAcc = createDotAccumulator();
  const occ = { pos: [] as number[], tree: [] as number[], idx: [] as number[] };
  let pneumatophoreCount = 0;

  trees.forEach((t, treeIdx) => {
    const spec = MANGROVE_SPECIES[t.kind];
    const { branches, pneumatophores } = growRhizophoraSkeleton(rng, spec, t.side);
    pneumatophoreCount += pneumatophores.length;

    const targetAcc = t.kind === 2 ? farAcc : nearAcc;
    const dotStart = targetAcc.pos.length;
    const occStart = occ.pos.length;

    for (const b of branches) {
      sampleBarkDots(targetAcc, b, spec, treeIdx, rng);
      sampleCanopyLeaves(targetAcc, b, spec, treeIdx, rng);
      // Include prop-root & trunk dark occluders so foreground stilt-roots silhouette cleanly in Chapter II!
      if (b.r[0] > (t.kind === 2 ? 0.042 : 0.022)) {
        appendTubeOccluder(occ, b, treeIdx);
      }
    }

    for (let p = dotStart; p < targetAcc.pos.length; p += 3) {
      targetAcc.pos[p] += t.x;
      targetAcc.pos[p + 2] += t.z;
      targetAcc.att[(p / 3) * 4 + 2] += 3 * t.kind;
    }
    for (let p = occStart; p < occ.pos.length; p += 3) {
      occ.pos[p] += t.x;
      occ.pos[p + 2] += t.z;
    }
  });

  const occGeo = new THREE.BufferGeometry();
  occGeo.setAttribute('position', new THREE.Float32BufferAttribute(occ.pos, 3));
  occGeo.setAttribute('aTree', new THREE.Float32BufferAttribute(occ.tree, 1));
  occGeo.setIndex(occ.idx);

  return {
    near: packSortedDotGeometry(nearAcc, rng),
    far: packSortedDotGeometry(farAcc, rng),
    occluder: occGeo,
    trees,
    pneumatophoreCount,
  };
}

export function createMangroveEcosystem(
  shared: SharedUniforms,
  wakeUniforms: WakeUniformRecord
): MangroveSystem {
  const templates = Array.from({ length: NUM_VARIATION_TEMPLATES }, (_, i) =>
    generateMangroveCluster(i)
  );

  const headUniform = { value: new THREE.Vector3() };
  const frustum = new THREE.Frustum();
  const projScreenMatrix = new THREE.Matrix4();
  const slotBox = new THREE.Box3();
  const mangroveGroup = new THREE.Group();

  const makePointsMaterial = (
    uBase: THREE.IUniform<Float32Array>,
    uKeep: THREE.IUniform<number>
  ) =>
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        ...wakeUniforms,
        uBase,
        uKeep,
        uHead: headUniform,
      },
      vertexShader: MANGROVE_POINTS_VERT_GLSL,
      fragmentShader: POINT_SPRITE_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

  const slots = Array.from({ length: NUM_SCROLL_SLOTS }, () => {
    const uBase = { value: new Float32Array(MAX_TREES_PER_SLOT) };
    const keepUniforms = [{ value: 1 }, { value: 1 }];
    const slot = {
      cellIdx: null as number | null,
      uBase,
      keepUniforms,
      drawMain: [0, 0, 0],
      drawMirror: [0, 0, 0],
      keepMain: [1, 1],
      keepMirror: [1, 1],
      objs: [] as Array<THREE.Points | THREE.Mesh>,
    };

    const nearPts = new THREE.Points(templates[0].near, makePointsMaterial(uBase, keepUniforms[0]));
    const farPts = new THREE.Points(templates[0].far, makePointsMaterial(uBase, keepUniforms[1]));
    const occMesh = new THREE.Mesh(
      templates[0].occluder,
      new THREE.ShaderMaterial({
        uniforms: {
          uMirror: shared.uMirror,
          uTiger: wakeUniforms.uTiger,
          uHead: headUniform,
          uBase,
        },
        vertexShader: MANGROVE_OCCLUDER_VERT_GLSL,
        fragmentShader: MANGROVE_OCCLUDER_FRAG_GLSL,
        side: THREE.DoubleSide,
      })
    );

    slot.objs = [nearPts, farPts, occMesh];
    slot.objs.forEach((obj, idx) => {
      obj.frustumCulled = false;
      obj.onBeforeRender = (_r, _s, _c, geo) => {
        const isMirror = shared.uMirror.value > 0.5;
        geo.setDrawRange(0, isMirror ? slot.drawMirror[idx] : slot.drawMain[idx]);
        if (idx < 2) {
          keepUniforms[idx].value = isMirror ? slot.keepMirror[idx] : slot.keepMain[idx];
        }
      };
      mangroveGroup.add(obj);
    });
    return slot;
  });

  // 2. Estuarine Marsh Reeds (shuffled deterministically by cell so mobile setDrawRange thins uniformly in 360°)
  const totalReedCells = REED_GRID_DIM * REED_GRID_DIM;
  const totalReedVerts = totalReedCells * REED_BLADE_PTS;
  const reedCellOrder = new Int32Array(totalReedCells);
  for (let i = 0; i < totalReedCells; i++) reedCellOrder[i] = i;
  const reedShuffleRng = mulberry32(8801);
  for (let i = totalReedCells - 1; i > 0; i--) {
    const j = Math.floor(reedShuffleRng() * (i + 1));
    const tmp = reedCellOrder[i];
    reedCellOrder[i] = reedCellOrder[j];
    reedCellOrder[j] = tmp;
  }

  const reedAttr = new Float32Array(totalReedVerts * 3);
  let rp = 0;
  for (let ci = 0; ci < totalReedCells; ci++) {
    const idx = reedCellOrder[ci];
    const iz = Math.floor(idx / REED_GRID_DIM);
    const ix = idx - iz * REED_GRID_DIM;
    for (let k = 0; k < REED_BLADE_PTS; k++) {
      reedAttr[rp++] = ix - REED_GRID_DIM * 0.5;
      reedAttr[rp++] = iz - REED_GRID_DIM * 0.5;
      reedAttr[rp++] = k / (REED_BLADE_PTS - 1);
    }
  }
  const reedGeo = new THREE.BufferGeometry();
  reedGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalReedVerts * 3), 3));
  reedGeo.setAttribute('aG', new THREE.BufferAttribute(reedAttr, 3));
  reedGeo.setDrawRange(0, totalReedVerts);

  const reedOrigin = new THREE.Vector2();
  const reeds = new THREE.Points(
    reedGeo,
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        ...wakeUniforms,
        uGOrigin: { value: reedOrigin },
        uHead: headUniform,
      },
      vertexShader: MARSH_REEDS_VERT_GLSL,
      fragmentShader: POINT_SPRITE_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  reeds.frustumCulled = false;

  // 3. 300 Spore-Fireflies + 3,200 Humid Nocturnal Air Motes
  const totalFlies = FIREFLY_COUNT + AIR_MOTE_COUNT;
  const flyRng = mulberry32(777);
  const seeds = new Float32Array(totalFlies * 4);
  const kinds = new Float32Array(totalFlies);

  for (let i = 0; i < totalFlies; i++) {
    for (let c = 0; c < 4; c++) seeds[4 * i + c] = flyRng();
    kinds[i] = i < FIREFLY_COUNT ? 1 : 0;
  }

  const flyDynBuf = new THREE.InterleavedBuffer(new Float32Array(totalFlies * 4), 4);
  flyDynBuf.setUsage(THREE.DynamicDrawUsage);

  const fract = (v: number) => v - Math.floor(v);
  const fireflyStates = Array.from({ length: FIREFLY_COUNT }, (_, idx) => {
    const s1 = seeds[4 * idx];
    const s2 = seeds[4 * idx + 1];
    const s3 = seeds[4 * idx + 2];
    const s4 = seeds[4 * idx + 3];
    const h1 = fract(s1 * 7.31 + s4);
    const h2 = fract(s2 * 5.17 + s3);
    const h3 = fract(s3 * 3.73 + s1);
    // ~55% warm amber fireflies (kind = 2), ~45% pale bioluminescent teal fireflies (kind = 1)
    kinds[idx] = h1 >= 0.45 ? 2 : 1;
    return {
      idx,
      s1,
      s2,
      s3,
      s4,
      h1,
      h2,
      h3,
      isAmber: kinds[idx] === 2,
      light: new THREE.Vector4(),
      distSq: 0,
    };
  });

  const flyGeo = new THREE.BufferGeometry();
  flyGeo.setAttribute('position', new THREE.InterleavedBufferAttribute(flyDynBuf, 3, 0));
  flyGeo.setAttribute('aFlash', new THREE.InterleavedBufferAttribute(flyDynBuf, 1, 3));
  flyGeo.setAttribute('aS', new THREE.BufferAttribute(seeds, 4));
  flyGeo.setAttribute('aK', new THREE.BufferAttribute(kinds, 1));
  flyGeo.setDrawRange(0, totalFlies);

  const roarOriginUniform = { value: new THREE.Vector3() };
  const roarImpulseUniform = { value: 0 };
  const pointerAttractUniform = { value: new THREE.Vector4(0, 0, 0, 0) };

  const fireflies = new THREE.Points(
    flyGeo,
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        ...wakeUniforms,
        uHead: headUniform,
        uRoarOrigin: roarOriginUniform,
        uRoarImpulse: roarImpulseUniform,
        uPointerAttract: pointerAttractUniform,
      },
      vertexShader: FIREFLIES_VERT_GLSL,
      fragmentShader: FIREFLIES_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  fireflies.frustumCulled = false;

  const nearbyAmber: typeof fireflyStates = [];

  return {
    group: mangroveGroup,
    reeds,
    fireflies,

    update(rootZ, headPos, camera, isMobile, tigerGlints, fx) {
      headUniform.value.copy(headPos);
      if (fx?.roarOrigin) roarOriginUniform.value.copy(fx.roarOrigin);
      roarImpulseUniform.value = fx?.roarImpulse ?? 0;
      if (fx?.pointerAttract) {
        pointerAttractUniform.value.copy(fx.pointerAttract);
      } else {
        pointerAttractUniform.value.w = 0;
      }
      reedOrigin.set(0, Math.floor(rootZ / REED_CELL_SIZE));

      // Mobile (< 768px) budget: scale background reed & air-mote draw ranges cleanly by whole shuffled blades
      const mobileDensity = isMobile ? 0.45 : 1.0;
      reedGeo.setDrawRange(
        0,
        Math.floor(totalReedCells * mobileDensity) * REED_BLADE_PTS
      );
      flyGeo.setDrawRange(
        0,
        FIREFLY_COUNT + Math.floor(AIR_MOTE_COUNT * mobileDensity)
      );

      // Update 13 infinite scrolling mangrove slots
      const centerSlot = Math.floor(rootZ / SLOT_LEN_Z);
      frustum.setFromProjectionMatrix(
        projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      );

      for (let d = centerSlot - 6; d <= centerSlot + 6; d++) {
        const slot = slots[((d % NUM_SCROLL_SLOTS) + NUM_SCROLL_SLOTS) % NUM_SCROLL_SLOTS];
        if (slot.cellIdx !== d) {
          slot.cellIdx = d;
          const tmpl = templates[Math.floor(wh2(d, 0, 911) * NUM_VARIATION_TEMPLATES)];
          const flipX = wh2(d, 0, 913) < 0.5 ? -1 : 1;

          const geos = [tmpl.near, tmpl.far, tmpl.occluder];
          geos.forEach((g, idx) => {
            slot.objs[idx].geometry = g;
            slot.objs[idx].position.z = d * SLOT_LEN_Z;
            slot.objs[idx].scale.x = flipX;
          });

          slot.uBase.value.fill(0);
          tmpl.trees.forEach((tree, tIdx) => {
            let minGround = Infinity;
            for (const [ox, oz] of [
              [0, 0],
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ]) {
              minGround = Math.min(
                minGround,
                tideHeight(flipX * tree.x + ox * tree.r, d * SLOT_LEN_Z + tree.z + oz * tree.r)
              );
            }
            slot.uBase.value[tIdx] = minGround - 0.02;
          });
        }

        slotBox.min.set(-19, -1, d * SLOT_LEN_Z - 1.2);
        slotBox.max.set(19, 8, (d + 1) * SLOT_LEN_Z + 1.2);
        const dist = slotBox.distanceToPoint(camera.position);
        const visible = dist < 32 && frustum.intersectsBox(slotBox);

        const nearMeta = slot.objs[0].geometry.userData as { n: number; ng: number };
        const farMeta = slot.objs[1].geometry.userData as { n: number; ng: number };

        const keepNear = clamp(4.8 / Math.max(dist, 0.01), 0.28, 1.0) * mobileDensity;
        const keepFar = clamp(5.5 / (dist + 6.0), 0.18, 0.72) * mobileDensity;
        const keepMir = 0.35 * keepNear;

        slot.keepMain = [1 / Math.max(keepNear, 0.1), 1 / Math.max(keepFar, 0.1)];
        slot.keepMirror = [1 / Math.max(keepMir, 0.08), 1];

        slot.drawMain = visible
          ? [
              nearMeta.ng + Math.round(keepNear * (nearMeta.n - nearMeta.ng)),
              farMeta.ng + Math.round(keepFar * (farMeta.n - farMeta.ng)),
              Infinity,
            ]
          : [0, 0, 0];

        slot.drawMirror =
          visible && dist < 10
            ? [nearMeta.ng + Math.round(keepMir * (nearMeta.n - nearMeta.ng)), 0, Infinity]
            : [0, 0, 0];
      }

      // Update 300 drifting fireflies & feed 3 closest amber fireflies to tiger fur glints
      const t = shared.uTime.value;
      const tigerPos = wakeUniforms.uTiger.value;
      const zMin = tigerPos.z - FIREFLY_BOX_Z_OFFSET;
      nearbyAmber.length = 0;

      const posAttr = flyGeo.getAttribute('position') as THREE.InterleavedBufferAttribute;
      const flashAttr = flyGeo.getAttribute('aFlash') as THREE.InterleavedBufferAttribute;

      for (let i = 0; i < FIREFLY_COUNT; i++) {
        const f = fireflyStates[i];
        const dx =
          0.34 *
          (Math.sin(t * (0.21 + 0.2 * f.h1) + 6.28 * f.h2) +
            0.5 * Math.sin(t * (0.53 + 0.3 * f.h3) + 6.28 * f.s4));
        const dz =
          0.34 *
          (Math.cos(t * (0.19 + 0.2 * f.h3) + 6.28 * f.h1) +
            0.5 * Math.sin(t * (0.47 + 0.3 * f.h1) + 6.28 * f.s2));

        const x = FIREFLY_BOX_W * (fract(f.s1 + dx / FIREFLY_BOX_W + 0.5) - 0.5);
        const z = zMin + FIREFLY_BOX_L * fract(f.h2 + (dz - zMin) / FIREFLY_BOX_L);
        const y = 0.08 + 1.05 * f.s3 * f.s3 + 0.12 * Math.sin(t * (0.37 + 0.2 * f.h2) + 6.28 * f.h3);
        const flash =
          shared.uReducedMotion.value > 0.5
            ? 0.35
            : smoothstep(0.52, 1.0, Math.sin(t * (0.7 + 0.9 * f.h2) + 6.28 * f.h3));

        posAttr.setXYZ(f.idx, x, y, z);
        flashAttr.setX(f.idx, flash);

        if (f.isAmber && tigerGlints) {
          const clampedZ = clamp(z, tigerPos.z - 0.95, headPos.z + 0.2);
          const dzBody = z - clampedZ;
          const horizD2 = x * x + dzBody * dzBody;
          if (horizD2 <= 1.35 * 1.35) {
            const worldY = y + Math.max(0, tideHeight(x, z, 0));
            f.distSq = horizD2 + (worldY - 0.65) ** 2;
            f.light.set(x, worldY, z, (2.1 + 5.2 * flash) / 7.3);
            nearbyAmber.push(f);
          }
        }
      }

      if (tigerGlints) {
        nearbyAmber.sort((a, b) => a.distSq - b.distSq);
        for (let k = 0; k < tigerGlints.length; k++) {
          if (k < nearbyAmber.length) {
            tigerGlints[k].copy(nearbyAmber[k].light);
          } else {
            tigerGlints[k].w = 0;
          }
        }
      }

      flyDynBuf.clearUpdateRanges();
      flyDynBuf.addUpdateRange(0, FIREFLY_COUNT * 4);
      flyDynBuf.needsUpdate = true;
    },
  };
}
