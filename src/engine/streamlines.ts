import * as THREE from 'three';
import { clamp, mulberry32, smoothstep } from './math';

export interface FlowRadialAttractor {
  center?: [number, number, number];
  centers?: Array<[number, number, number]>;
  r0: number;
  r1: number;
}

export interface TraceStrandsOptions {
  dsep?: number;
  step?: number;
  dense?: number;
  seed?: number;
  tigerAnatomyFlow?: boolean;
  scale?: (u: number, v: number, x: number, y: number, z: number) => number;
  flow?: FlowRadialAttractor | null;
  ear?: ((x: number, y: number, z: number) => number) | null;
}

interface SpatialGrid {
  cell: number;
  map: Map<number, number[]>;
}

function gridKey(ix: number, iy: number, iz: number): number {
  return ((ix + 2048) * 4096 + (iy + 2048)) * 4096 + (iz + 2048);
}

function createGrid(cell: number): SpatialGrid {
  return { cell, map: new Map() };
}

function insertGrid(grid: SpatialGrid, index: number, x: number, y: number, z: number): void {
  const k = gridKey(
    Math.floor(x / grid.cell),
    Math.floor(y / grid.cell),
    Math.floor(z / grid.cell)
  );
  let bucket = grid.map.get(k);
  if (!bucket) {
    bucket = [];
    grid.map.set(k, bucket);
  }
  bucket.push(index);
}

function queryGrid(
  grid: SpatialGrid,
  x: number,
  y: number,
  z: number,
  predicate: (idx: number) => boolean
): boolean {
  const ix = Math.floor(x / grid.cell);
  const iy = Math.floor(y / grid.cell);
  const iz = Math.floor(z / grid.cell);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = grid.map.get(gridKey(ix + dx, iy + dy, iz + dz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          if (predicate(bucket[i])) return true;
        }
      }
    }
  }
  return false;
}

export function ensureFxAttribute(geo: THREE.BufferGeometry): THREE.BufferAttribute {
  if (!geo.hasAttribute('aFx')) {
    const count = geo.attributes.position.count;
    geo.setAttribute('aFx', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  }
  return geo.getAttribute('aFx') as THREE.BufferAttribute;
}

export interface AlbedoPixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Locates the painted amber iris in the baked albedo near a nominal eye position by sampling every
 * forward-facing face triangle around it. Returns the iris centroid in bind space, or null if not found.
 * glTF textures are not flipped, so uv (0,0) is the image's top-left pixel.
 */
function locatePaintedIris(
  geo: THREE.BufferGeometry,
  albedo: AlbedoPixels,
  nominal: THREE.Vector3,
  minZ: number
): THREE.Vector3 | null {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  if (!pos || !uv) return null;
  const index = geo.index;
  const triCount = index ? index.count / 3 : pos.count / 3;
  const vi = (t: number, k: number) => (index ? index.getX(3 * t + k) : 3 * t + k);
  const { data, width, height } = albedo;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const hits: number[] = [];
  const steps = 8;

  for (let t = 0; t < triCount; t++) {
    const i0 = vi(t, 0);
    const i1 = vi(t, 1);
    const i2 = vi(t, 2);
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    const mx = (a.x + b.x + c.x) / 3;
    const my = (a.y + b.y + c.y) / 3;
    const mz = (a.z + b.z + c.z) / 3;
    if (Math.abs(mx - nominal.x) > 0.04 || Math.abs(my - nominal.y) > 0.03 || mz < minZ) continue;
    e1.subVectors(b, a);
    e2.subVectors(c, a);
    const n = e1.cross(e2);
    if (n.z <= 0.2 * n.length()) continue;

    for (let si = 0; si <= steps; si++) {
      for (let sj = 0; sj <= steps - si; sj++) {
        const w1 = si / steps;
        const w2 = sj / steps;
        const w0 = 1 - w1 - w2;
        const u = w0 * uv.getX(i0) + w1 * uv.getX(i1) + w2 * uv.getX(i2);
        const v = w0 * uv.getY(i0) + w1 * uv.getY(i1) + w2 * uv.getY(i2);
        const px = clamp(Math.floor(u * width), 0, width - 1);
        const py = clamp(Math.floor(v * height), 0, height - 1);
        const o = 4 * (py * width + px);
        const r = data[o] / 255;
        const g = data[o + 1] / 255;
        const bl = data[o + 2] / 255;
        // Painted iris amber: bright, almost no blue, yellower than the coat's saffron fur
        if (r > 0.45 && bl < 0.16 * r && g > 0.58 * r && g < 0.85 * r) {
          hits.push(
            w0 * a.x + w1 * b.x + w2 * c.x,
            w0 * a.y + w1 * b.y + w2 * c.y,
            w0 * a.z + w1 * b.z + w2 * c.z
          );
        }
      }
    }
  }
  if (hits.length < 3 * 40) return null;

  // Two-pass centroid: the second pass rejects stray amber specks away from the iris
  const centroid = (radius: number, around: THREE.Vector3 | null): THREE.Vector3 | null => {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let count = 0;
    for (let k = 0; k < hits.length; k += 3) {
      if (around && Math.hypot(hits[k] - around.x, hits[k + 1] - around.y) > radius) continue;
      sx += hits[k];
      sy += hits[k + 1];
      sz += hits[k + 2];
      count++;
    }
    return count >= 40 ? new THREE.Vector3(sx / count, sy / count, sz / count) : null;
  };
  const first = centroid(Infinity, null);
  return first ? centroid(0.024, first) ?? first : null;
}

/**
 * Traces evenly-spaced flow-line fur strands across a skinned triangle mesh,
 * interpolating 4-bone normalized skin weights, UVs, normals, and strand arc-length attributes.
 */
export function traceSurfaceStrands(
  geometry: THREE.BufferGeometry,
  upBind: THREE.Vector3,
  rightBind: THREE.Vector3,
  options: TraceStrandsOptions = {}
): THREE.BufferGeometry {
  const {
    dsep = 0.0105,
    step = 0.0062,
    dense = 24000,
    seed = 1234567,
    tigerAnatomyFlow = false,
    scale = undefined,
    flow = null,
    ear = null,
  } = options;

  const rand = mulberry32(seed);
  const forwardBind = new THREE.Vector3().crossVectors(upBind, rightBind).normalize();

  const posAttr = geometry.attributes.position;
  const nrmAttr = geometry.attributes.normal;
  const uvAttr = geometry.attributes.uv;
  const skinIdxAttr = geometry.attributes.skinIndex;
  const skinWgtAttr = geometry.attributes.skinWeight;

  const indexArray = geometry.index
    ? geometry.index.array
    : Uint32Array.from({ length: posAttr.count }, (_, i) => i);

  const candPos: number[] = [];
  const candNrm: number[] = [];
  const candUv: number[] = [];
  const candSkinIdx: number[] = [];
  const candSkinWgt: number[] = [];

  const tmpIds = new Int32Array(12);
  const tmpWgts = new Float32Array(12);

  const sampleBarycentric = (
    i0: number,
    i1: number,
    i2: number,
    b0: number,
    b1: number,
    b2: number
  ): void => {
    const px = posAttr.getX(i0) * b0 + posAttr.getX(i1) * b1 + posAttr.getX(i2) * b2;
    const py = posAttr.getY(i0) * b0 + posAttr.getY(i1) * b1 + posAttr.getY(i2) * b2;
    const pz = posAttr.getZ(i0) * b0 + posAttr.getZ(i1) * b1 + posAttr.getZ(i2) * b2;
    candPos.push(px, py, pz);

    const nx = nrmAttr.getX(i0) * b0 + nrmAttr.getX(i1) * b1 + nrmAttr.getX(i2) * b2;
    const ny = nrmAttr.getY(i0) * b0 + nrmAttr.getY(i1) * b1 + nrmAttr.getY(i2) * b2;
    const nz = nrmAttr.getZ(i0) * b0 + nrmAttr.getZ(i1) * b1 + nrmAttr.getZ(i2) * b2;
    const nl = Math.hypot(nx, ny, nz) || 1;
    candNrm.push(nx / nl, ny / nl, nz / nl);

    if (uvAttr) {
      candUv.push(
        uvAttr.getX(i0) * b0 + uvAttr.getX(i1) * b1 + uvAttr.getX(i2) * b2,
        uvAttr.getY(i0) * b0 + uvAttr.getY(i1) * b1 + uvAttr.getY(i2) * b2
      );
    } else {
      candUv.push(0.5, 0.5);
    }

    let nUnique = 0;
    const verts: Array<[number, number]> = [
      [i0, b0],
      [i1, b1],
      [i2, b2],
    ];
    for (let v = 0; v < 3; v++) {
      const [vi, bw] = verts[v];
      for (let c = 0; c < 4; c++) {
        const boneId = skinIdxAttr ? skinIdxAttr.getComponent(vi, c) : 0;
        const w = (skinWgtAttr ? skinWgtAttr.getComponent(vi, c) : c === 0 ? 1 : 0) * bw;
        if (w <= 0) continue;
        let slot = 0;
        while (slot < nUnique && tmpIds[slot] !== boneId) slot++;
        if (slot === nUnique) {
          tmpIds[nUnique] = boneId;
          tmpWgts[nUnique++] = w;
        } else {
          tmpWgts[slot] += w;
        }
      }
    }

    let wSum = 0;
    for (let k = 0; k < 4; k++) {
      let best = -1;
      for (let s = 0; s < nUnique; s++) {
        if (tmpWgts[s] > 0 && (best < 0 || tmpWgts[s] > tmpWgts[best])) {
          best = s;
        }
      }
      if (best < 0) {
        candSkinIdx.push(0);
        candSkinWgt.push(0);
        continue;
      }
      candSkinIdx.push(tmpIds[best]);
      candSkinWgt.push(tmpWgts[best]);
      wSum += tmpWgts[best];
      tmpWgts[best] = -1;
    }

    if (wSum > 0) {
      for (let k = 1; k <= 4; k++) {
        candSkinWgt[candSkinWgt.length - k] /= wSum;
      }
    } else {
      candSkinWgt[candSkinWgt.length - 4] = 1;
    }
  };

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();

  for (let i = 0; i < indexArray.length; i += 3) {
    const i0 = indexArray[i];
    const i1 = indexArray[i + 1];
    const i2 = indexArray[i + 2];
    // Skip dedicated oral-cavity, gum, tongue, and sculpted ivory teeth triangles (glTF v > 0.972)
    // so glowing fur strands never sprout on the fangs or inside the roaring mouth!
    if (uvAttr) {
      const avgV = (uvAttr.getY(i0) + uvAttr.getY(i1) + uvAttr.getY(i2)) / 3;
      if (avgV > 0.972) continue;
    }
    vA.fromBufferAttribute(posAttr, i0);
    vB.fromBufferAttribute(posAttr, i1);
    vC.fromBufferAttribute(posAttr, i2);
    const area = e1.subVectors(vB, vA).cross(e2.subVectors(vC, vA)).length() * 0.5;
    const sc = scale
      ? scale(
          uvAttr ? (uvAttr.getX(i0) + uvAttr.getX(i1) + uvAttr.getX(i2)) / 3 : 0.5,
          uvAttr ? (uvAttr.getY(i0) + uvAttr.getY(i1) + uvAttr.getY(i2)) / 3 : 0.5,
          (vA.x + vB.x + vC.x) / 3,
          (vA.y + vB.y + vC.y) / 3,
          (vA.z + vB.z + vC.z) / 3
        )
      : 1;
    const nSamples = Math.floor((area * dense) / (sc * sc) + rand());
    for (let s = 0; s < nSamples; s++) {
      const r1 = Math.sqrt(rand());
      const r2 = rand();
      sampleBarycentric(i0, i1, i2, 1 - r1, r1 * (1 - r2), r1 * r2);
    }
  }

  const numCands = candPos.length / 3;
  const candScale = new Float32Array(numCands).fill(1);
  if (scale) {
    for (let i = 0; i < numCands; i++) {
      candScale[i] = scale(
        candUv[2 * i],
        candUv[2 * i + 1],
        candPos[3 * i],
        candPos[3 * i + 1],
        candPos[3 * i + 2]
      );
    }
  }

  const earWeight = new Float32Array(numCands);
  const earTips: Array<[number, number, number] | null> = [null, null];
  if (ear) {
    for (let i = 0; i < numCands; i++) {
      const px = candPos[3 * i];
      const py = candPos[3 * i + 1];
      const pz = candPos[3 * i + 2];
      earWeight[i] = ear(px, py, pz);
      const side = px > 0 ? 1 : 0;
      if (earWeight[i] > 0.5 && (!earTips[side] || py > earTips[side]![1])) {
        earTips[side] = [px, py, pz];
      }
    }
  }

  const snapRadius = Math.max(step * 4.5, dsep * 2.4);
  const snapRadiusSq = snapRadius * snapRadius;
  const snapGrid = createGrid(snapRadius);
  for (let i = 0; i < numCands; i++) {
    insertGrid(snapGrid, i, candPos[3 * i], candPos[3 * i + 1], candPos[3 * i + 2]);
  }

  const findNearestSurface = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number
  ): number => {
    let bestIdx = -1;
    let bestD2 = snapRadiusSq;
    queryGrid(snapGrid, x, y, z, (idx) => {
      const dotN =
        candNrm[3 * idx] * nx + candNrm[3 * idx + 1] * ny + candNrm[3 * idx + 2] * nz;
      if (dotN < 0.38) return false;
      const d2 =
        (candPos[3 * idx] - x) ** 2 +
        (candPos[3 * idx + 1] - y) ** 2 +
        (candPos[3 * idx + 2] - z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = idx;
      }
      return false;
    });
    return bestIdx;
  };

  const computeTangentDir = (idx: number, out: [number, number, number]): void => {
    const px = candPos[3 * idx];
    const py = candPos[3 * idx + 1];
    const pz = candPos[3 * idx + 2];
    const nx = candNrm[3 * idx];
    const ny = candNrm[3 * idx + 1];
    const nz = candNrm[3 * idx + 2];

    // Base vector: downward along limbs/flanks (-upBind), tilted caudally (-forwardBind) on head/spine/tail
    let gx = -upBind.x;
    let gy = -upBind.y;
    let gz = -upBind.z;

    if (tigerAnatomyFlow) {
      // Flanks & ribs: hair sweeps downward & slightly backward parallel to Bengal stripes
      // Head, dorsal spine ridge, and tail: hair flows caudally toward -Z
      const flankMask =
        smoothstep(-0.72, -0.55, pz) *
        (1 - smoothstep(0.55, 0.78, pz)) *
        smoothstep(0.38, 0.50, py) *
        (1 - smoothstep(0.86, 0.96, py));
      const caudalBlend = 1 - 0.68 * flankMask;
      gx = -upBind.x * (1 - 0.55 * caudalBlend) - forwardBind.x * (0.35 + 0.65 * caudalBlend);
      gy = -upBind.y * (1 - 0.55 * caudalBlend) - forwardBind.y * (0.35 + 0.65 * caudalBlend);
      gz = -upBind.z * (1 - 0.55 * caudalBlend) - forwardBind.z * (0.35 + 0.65 * caudalBlend);

      // Cheek ruff lateral flare around enlarged male tiger ruff coordinates
      const ruffMask =
        smoothstep(0.13, 0.20, Math.abs(px)) *
        Math.exp(-(((pz - 0.94) / 0.10) ** 2)) *
        Math.exp(-(((py - 0.84) / 0.10) ** 2));
      if (ruffMask > 0.01) {
        const sgn = px >= 0 ? 1 : -1;
        gx += sgn * 0.75 * ruffMask;
        gy -= 0.35 * ruffMask;
      }
    }

    // Project preferred hair vector onto surface tangent plane
    const dotNG = nx * gx + ny * gy + nz * gz;
    let tx = gx - nx * dotNG;
    let ty = gy - ny * dotNG;
    let tz = gz - nz * dotNG;
    let tl = Math.hypot(tx, ty, tz);

    if (tl < 0.25) {
      const dotNR = nx * rightBind.x + ny * rightBind.y + nz * rightBind.z;
      tx = rightBind.x - nx * dotNR;
      ty = rightBind.y - ny * dotNR;
      tz = rightBind.z - nz * dotNR;
      tl = Math.hypot(tx, ty, tz) || 1;
    }
    tx /= tl;
    ty /= tl;
    tz /= tl;

    if (flow) {
      const centers = flow.centers ?? (flow.center ? [flow.center] : []);
      if (centers.length > 0) {
        let bestC = centers[0];
        let bestDx = (bestC[0] - px) ** 2;
        for (let c = 1; c < centers.length; c++) {
          const d = (centers[c][0] - px) ** 2;
          if (d < bestDx) {
            bestDx = d;
            bestC = centers[c];
          }
        }
        let rx = px - bestC[0];
        let ry = py - bestC[1];
        let rz = pz - bestC[2];
        const dist = Math.hypot(rx, ry, rz);
        const w = 1 - clamp((dist - flow.r0) / (flow.r1 - flow.r0), 0, 1);
        if (w > 0) {
          const dn = rx * nx + ry * ny + rz * nz;
          rx -= nx * dn;
          ry -= ny * dn;
          rz -= nz * dn;
          const rl = (Math.hypot(rx, ry, rz) || 1) * (rx * tx + ry * ty + rz * tz < 0 ? -1 : 1);
          const sw = w * w * (3 - 2 * w);
          tx += (rx / rl - tx) * sw;
          ty += (ry / rl - ty) * sw;
          tz += (rz / rl - tz) * sw;
          tl = Math.hypot(tx, ty, tz) || 1;
          tx /= tl;
          ty /= tl;
          tz /= tl;
        }
      }
    }

    if (earWeight[idx] > 0) {
      const tip = earTips[px > 0 ? 1 : 0];
      if (tip) {
        let ex = tip[0] - px;
        let ey = tip[1] - py;
        let ez = tip[2] - pz;
        const dist = Math.hypot(ex, ey, ez);
        const dn = ex * nx + ey * ny + ez * nz;
        ex -= nx * dn;
        ey -= ny * dn;
        ez -= nz * dn;
        const el = (Math.hypot(ex, ey, ez) || 1) * (ex * tx + ey * ty + ez * tz < 0 ? -1 : 1);
        const sw = smoothstep(0.1, 0.6, earWeight[idx]) * smoothstep(0.015, 0.08, dist);
        tx += (ex / el - tx) * sw;
        ty += (ey / el - ty) * sw;
        tz += (ez / el - tz) * sw;
        tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl;
        ty /= tl;
        tz /= tl;
      }
    }

    out[0] = tx;
    out[1] = ty;
    out[2] = tz;
  };

  const sepGrid = createGrid(dsep);
  const outPos: number[] = [];
  const outNrm: number[] = [];
  const outUv: number[] = [];
  const outSkinIdx: number[] = [];
  const outSkinWgt: number[] = [];
  const outSize: number[] = [];
  const outLine: number[] = [];

  const isTooClose = (x: number, y: number, z: number, minDist: number, candIdx: number): boolean =>
    queryGrid(sepGrid, x, y, z, (ptIdx) => {
      const d2 =
        (outPos[3 * ptIdx] - x) ** 2 +
        (outPos[3 * ptIdx + 1] - y) ** 2 +
        (outPos[3 * ptIdx + 2] - z) ** 2;
      if (d2 >= minDist * minDist) return false;
      const dotN =
        outNrm[3 * ptIdx] * candNrm[3 * candIdx] +
        outNrm[3 * ptIdx + 1] * candNrm[3 * candIdx + 1] +
        outNrm[3 * ptIdx + 2] * candNrm[3 * candIdx + 2];
      return dotN > 0.3;
    });

  const order = Array.from({ length: numCands }, (_, i) => i);
  for (let i = numCands - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }

  const dir: [number, number, number] = [0, 0, 0];
  const nextDir: [number, number, number] = [0, 0, 0];
  const chain: Array<[number, number, number, number]> = [];
  const maxSnapGapSq = (step * 2.8) ** 2;

  for (let oi = 0; oi < order.length; oi++) {
    const seedIdx = order[oi];
    const sx = candPos[3 * seedIdx];
    const sy = candPos[3 * seedIdx + 1];
    const sz = candPos[3 * seedIdx + 2];
    if (isTooClose(sx, sy, sz, dsep * candScale[seedIdx], seedIdx)) continue;

    chain.length = 0;
    chain.push([sx, sy, sz, seedIdx]);

    for (const sign of [1, -1] as const) {
      let cx = sx;
      let cy = sy;
      let cz = sz;
      let curIdx = seedIdx;
      computeTangentDir(curIdx, dir);
      dir[0] *= sign;
      dir[1] *= sign;
      dir[2] *= sign;

      for (let iter = 0; iter < 38; iter++) {
        const stepLen = step * candScale[curIdx];
        let nx = cx + dir[0] * stepLen;
        let ny = cy + dir[1] * stepLen;
        let nz = cz + dir[2] * stepLen;

        const near = findNearestSurface(
          nx,
          ny,
          nz,
          candNrm[3 * curIdx],
          candNrm[3 * curIdx + 1],
          candNrm[3 * curIdx + 2]
        );
        if (near < 0) break;
        const gapSq =
          (nx - candPos[3 * near]) ** 2 +
          (ny - candPos[3 * near + 1]) ** 2 +
          (nz - candPos[3 * near + 2]) ** 2;
        if (gapSq > maxSnapGapSq) break;

        const snx = candNrm[3 * near];
        const sny = candNrm[3 * near + 1];
        const snz = candNrm[3 * near + 2];
        const off =
          (nx - candPos[3 * near]) * snx +
          (ny - candPos[3 * near + 1]) * sny +
          (nz - candPos[3 * near + 2]) * snz;
        nx -= snx * off;
        ny -= sny * off;
        nz -= snz * off;

        if (isTooClose(nx, ny, nz, dsep * 0.52 * candScale[near], near)) break;

        const node: [number, number, number, number] = [nx, ny, nz, near];
        if (sign > 0) chain.push(node);
        else chain.unshift(node);

        computeTangentDir(near, nextDir);
        if (nextDir[0] * dir[0] + nextDir[1] * dir[1] + nextDir[2] * dir[2] < 0) {
          nextDir[0] = -nextDir[0];
          nextDir[1] = -nextDir[1];
          nextDir[2] = -nextDir[2];
        }
        dir[0] = nextDir[0];
        dir[1] = nextDir[1];
        dir[2] = nextDir[2];
        cx = nx;
        cy = ny;
        cz = nz;
        curIdx = near;
      }
    }

    if (chain.length < 3) continue;

    const arc: number[] = [0];
    for (let k = 1; k < chain.length; k++) {
      arc.push(
        arc[k - 1] +
          Math.hypot(
            chain[k][0] - chain[k - 1][0],
            chain[k][1] - chain[k - 1][1],
            chain[k][2] - chain[k - 1][2]
          )
      );
    }
    const totalLen = arc[arc.length - 1];
    const strandRnd = rand();

    for (let k = 0; k < chain.length; k++) {
      const [px, py, pz, ci] = chain[k];
      insertGrid(sepGrid, outPos.length / 3, px, py, pz);
      outPos.push(px, py, pz);
      outNrm.push(candNrm[3 * ci], candNrm[3 * ci + 1], candNrm[3 * ci + 2]);
      outUv.push(candUv[2 * ci], candUv[2 * ci + 1]);
      outSize.push(Math.pow(candScale[ci], 0.85));
      for (let s = 0; s < 4; s++) {
        outSkinIdx.push(candSkinIdx[4 * ci + s]);
        outSkinWgt.push(candSkinWgt[4 * ci + s]);
      }
      outLine.push(arc[k], totalLen, strandRnd);
    }
  }

  const dotCount = outPos.length / 3;
  const rndArray = new Float32Array(dotCount * 4);
  for (let i = 0; i < rndArray.length; i++) rndArray[i] = rand();

  const outGeo = new THREE.BufferGeometry();
  outGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  outGeo.setAttribute('normal', new THREE.Float32BufferAttribute(outNrm, 3));
  outGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  outGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(outSkinIdx, 4));
  outGeo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(outSkinWgt, 4));
  outGeo.setAttribute('aRnd', new THREE.Float32BufferAttribute(rndArray, 4));
  outGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(outSize, 1));
  outGeo.setAttribute('aGlow', new THREE.Float32BufferAttribute(new Float32Array(dotCount).fill(1), 1));
  outGeo.setAttribute('aLine', new THREE.Float32BufferAttribute(outLine, 3));
  ensureFxAttribute(outGeo);
  return outGeo;
}

function buildFeaturePointsGeometry(
  pos: number[],
  nrm: number[],
  glow: number[],
  skinIdx: number[],
  skinWgt: number[],
  line: number[],
  seed = 98765
): THREE.BufferGeometry {
  const count = pos.length / 3;
  const rand = mulberry32(seed);
  const rnd = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    rnd[4 * i] = rand();
    rnd[4 * i + 1] = 1.0;
    rnd[4 * i + 2] = rand();
    rnd[4 * i + 3] = rand();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2).fill(0.5), 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWgt, 4));
  geo.setAttribute('aRnd', new THREE.Float32BufferAttribute(rnd, 4));
  geo.setAttribute('aSize', new THREE.Float32BufferAttribute(new Float32Array(count).fill(1), 1));
  geo.setAttribute('aGlow', new THREE.Float32BufferAttribute(glow, 1));
  geo.setAttribute('aLine', new THREE.Float32BufferAttribute(line, 3));
  ensureFxAttribute(geo);
  return geo;
}

/**
 * Locates the painted eye sockets and generates
 * downward-curving mystacial & brow whiskers, and retractile claw-sheath paw accents raycast directly onto mesh.geometry.
 */
export function buildTigerFeatures(
  meshGeometry: THREE.BufferGeometry,
  headBoneIdx: number,
  pawBoneIndices: readonly [number, number, number, number],
  pawBindPositions: readonly THREE.Vector3[],
  albedo?: AlbedoPixels
): {
  whiskers: THREE.BufferGeometry;
  pawAccents: THREE.BufferGeometry;
  eyeCenters: [THREE.Vector3, THREE.Vector3];
  noseTip: THREE.Vector3;
} {
  const rayMesh = new THREE.Mesh(meshGeometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const raycaster = new THREE.Raycaster();
  const castDir = new THREE.Vector3(0, 0, -1);

  const surfaceZAt = (x: number, y: number, fallbackZ: number): number => {
    raycaster.set(new THREE.Vector3(x, y, 2.5), castDir);
    const hit = raycaster.intersectObject(rayMesh)[0];
    return hit ? hit.point.z : fallbackZ;
  };

  // Measure actual anterior snout tip & nasal-bridge midline directly from meshGeometry
  const posAttr = meshGeometry.attributes.position;
  const noseTip = new THREE.Vector3(0, 0.876, 0.994);
  if (posAttr && posAttr.count > 0) {
    let maxZ = -Infinity;
    for (let i = 0; i < posAttr.count; i++) {
      const z = posAttr.getZ(i);
      if (z > maxZ) {
        maxZ = z;
        noseTip.set(posAttr.getX(i), posAttr.getY(i), z);
      }
    }
  }

  let ridgeXSum = 0;
  let ridgeCount = 0;
  if (posAttr && posAttr.count > 0 && noseTip.z > 0.5) {
    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      if (z > noseTip.z - 0.068 && y > noseTip.y + 0.055 && y < noseTip.y + 0.11) {
        ridgeXSum += posAttr.getX(i);
        ridgeCount++;
      }
    }
  }
  const facialMidX = ridgeCount >= 3 ? ridgeXSum / ridgeCount : noseTip.x;
  // Dynamically anchor eye height & inter-pupillary spacing to measured skull landmarks
  const eyeCenterY = clamp(noseTip.y + 0.102, noseTip.y + 0.090, noseTip.y + 0.114);
  const headScale = clamp((noseTip.z - 0.65) / 0.34, 1.0, 1.24);

  const eyeCenters: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];

  ([-1, 1] as const).forEach((side, sIdx) => {
    // True adult Bengal half-IPD (~7.9-8.3 cm) matching measured mesh eyeballs symmetrically
    let cx = facialMidX + side * (0.074 * headScale);
    let cy = eyeCenterY;
    // Snap onto the iris actually painted in the baked texture so overlay and painted eye never double up
    const painted = albedo
      ? locatePaintedIris(meshGeometry, albedo, new THREE.Vector3(cx, cy, 0), noseTip.z - 0.25)
      : null;
    if (painted) {
      cx = painted.x;
      cy = painted.y;
    }
    const cz = surfaceZAt(cx, cy, noseTip.z - 0.102) + 0.0020;
    eyeCenters[sIdx].set(cx, cy, cz);
  });

  // 2. Mystacial & Superciliary Whiskers raycast-rooted directly onto the enlarged whisker pads & brow
  const wPos: number[] = [];
  const wNrm: number[] = [];
  const wGlow: number[] = [];
  const wSkinI: number[] = [];
  const wSkinW: number[] = [];
  const wLine: number[] = [];
  const rand = mulberry32(271828);

  for (const side of [-1, 1] as const) {
    for (let wi = 0; wi < 6; wi++) {
      const row = Math.floor(wi / 2);
      const col = wi % 2;
      const ox = noseTip.x + side * (0.046 + 0.010 * col) * headScale;
      const oy = noseTip.y - (0.012 + 0.014 * row) * headScale;
      const oz = surfaceZAt(ox, oy, noseTip.z - 0.035) + 0.0025;
      const len = (0.145 + 0.050 * rand()) * headScale;
      const seed = rand();

      const dir = new THREE.Vector3(
        side * (0.88 + 0.15 * rand()),
        0.04 - 0.11 * row,
        0.22 - 0.10 * col
      ).normalize();

      const steps = 24;
      for (let s = 0; s <= steps; s++) {
        const t = (s / steps) * len;
        const droop = 1.05 * t * t;
        const sweepBack = 0.42 * t * t;
        wPos.push(ox + dir.x * t, oy + dir.y * t - droop, oz + dir.z * t - sweepBack);
        wNrm.push(side * 0.6, 0.5, 0.6);
        wGlow.push(4.6 * (1 - 0.66 * (t / len)));
        wSkinI.push(headBoneIdx, 0, 0, 0);
        wSkinW.push(1, 0, 0, 0);
        wLine.push(t, len, seed);
      }
    }

    for (let bi = 0; bi < 2; bi++) {
      const ox = facialMidX + side * (0.058 + 0.009 * bi) * headScale;
      const oy = eyeCenterY + 0.030 * headScale;
      const oz = surfaceZAt(ox, oy, noseTip.z - 0.085) + 0.0025;
      const len = (0.095 + 0.026 * rand()) * headScale;
      const seed = rand();
      const dir = new THREE.Vector3(side * 0.65, 0.65 - 0.12 * bi, 0.24).normalize();
      const steps = 16;
      for (let s = 0; s <= steps; s++) {
        const t = (s / steps) * len;
        wPos.push(ox + dir.x * t, oy + dir.y * t - 0.85 * t * t, oz + dir.z * t - 0.4 * t * t);
        wNrm.push(side * 0.5, 0.8, 0.3);
        wGlow.push(3.6 * (1 - 0.70 * (t / len)));
        wSkinI.push(headBoneIdx, 0, 0, 0);
        wSkinW.push(1, 0, 0, 0);
        wLine.push(t, len, seed);
      }
    }
  }
  const whiskers = buildFeaturePointsGeometry(wPos, wNrm, wGlow, wSkinI, wSkinW, wLine, 7711);

  // 3. Retractile Claw-Sheath Contour Accents anchored to measured paw bind positions
  const pPos: number[] = [];
  const pNrm: number[] = [];
  const pGlow: number[] = [];
  const pSkinI: number[] = [];
  const pSkinW: number[] = [];
  const pLine: number[] = [];

  for (let pi = 0; pi < 4; pi++) {
    const bIdx = pawBoneIndices[pi];
    const pBind = pawBindPositions[pi];
    const isFore = pi < 2;
    const sw = isFore ? 1.05 : 0.92;
    const sl = isFore ? 1.02 : 0.94;
    const toeOffsets = [-0.042 * sw, -0.015 * sw, 0.015 * sw, 0.042 * sw];
    const toeFwd = [0.052 * sl, 0.068 * sl, 0.068 * sl, 0.050 * sl];
    for (let ti = 0; ti < 4; ti++) {
      const tx = pBind.x + toeOffsets[ti];
      const tz = pBind.z + toeFwd[ti];
      for (let s = 0; s <= 7; s++) {
        const u = s / 7;
        const py = 0.038 * (1 - u * 0.75);
        const pz = tz + 0.020 * Math.sin(u * Math.PI * 0.65);
        pPos.push(tx, py, pz);
        pNrm.push(0, 0.6, 0.8);
        pGlow.push(3.2 * (0.5 + 0.5 * u));
        pSkinI.push(bIdx, 0, 0, 0);
        pSkinW.push(1, 0, 0, 0);
        pLine.push(u * 0.03, 0.03, 0.4);
      }
    }
  }
  const pawAccents = buildFeaturePointsGeometry(pPos, pNrm, pGlow, pSkinI, pSkinW, pLine, 4409);

  return { whiskers, pawAccents, eyeCenters, noseTip };
}
