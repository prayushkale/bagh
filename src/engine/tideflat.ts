import * as THREE from 'three';
import type { RippleTuple } from './gait';
import {
  createWakeUniforms,
  type SharedUniforms,
  type WakeUniformRecord,
} from './math';
import { POINT_SPRITE_FRAG_GLSL } from '../shaders/common.glsl';
import {
  MAX_PUGMARKS,
  MAX_REAL_TOUCHDOWNS,
  MAX_SPLASH_SLOTS,
  MAX_WATER_RIPPLES,
  MUDBANK_GROUND_FRAG_GLSL,
  MUDBANK_GROUND_VERT_GLSL,
  RIVER_GLINTS_VERT_GLSL,
  RIVER_GLINT_CELL,
  RIVER_GLINT_LANES,
  RIVER_GLINT_ROWS,
  SPLASH_SPARKS_PER_SLOT,
  SPLASH_SPARKS_VERT_GLSL,
  TIDEFLAT_WATER_FRAG_GLSL,
  TIDEFLAT_WATER_VERT_GLSL,
} from '../shaders/tideflat.glsl';

export { MAX_WATER_RIPPLES };

const GRID_FINE_STEP = 0.018;
const MAX_CURSOR_RIPPLES = 12;

interface CursorRippleEntry {
  x: number;
  z: number;
  bornSimTime: number;
  strength: number;
}

export interface TideflatSystem {
  mesh: THREE.Mesh;
  ground: THREE.Mesh;
  splashPoints: THREE.Points;
  surfaceGlints: THREE.Points;
  addCursorRipple: (x: number, z: number, strength?: number, simTime?: number) => void;
  getCursorRipples: (simTime: number, maxAge?: number) => RippleTuple[];
  update: (
    simTime: number,
    tigerPos: THREE.Vector3,
    pawRipples: ReadonlyArray<RippleTuple>,
    realWake: ReadonlyArray<RippleTuple>,
    pugmarks: ReadonlyArray<RippleTuple>
  ) => void;
  setSize: (pixelW: number, pixelH: number) => void;
  reflect: (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ) => void;
}

function buildGeometricAxis(fineExtent: number, farExtent: number, extraSteps: number): number[] {
  const sign = Math.sign(farExtent);
  const fineCount = Math.round(Math.abs(fineExtent) / GRID_FINE_STEP);
  const rem = Math.abs(farExtent) - fineCount * GRID_FINE_STEP;

  let lo = 1.0001;
  let hi = 2.0;
  for (let it = 0; it < 60; it++) {
    const mid = (lo + hi) * 0.5;
    const sum = (GRID_FINE_STEP * mid * (Math.pow(mid, extraSteps) - 1)) / (mid - 1);
    if (sum > rem) hi = mid;
    else lo = mid;
  }

  const out: number[] = [];
  let cur = 0;
  let step = GRID_FINE_STEP;
  for (let i = 1; i <= fineCount; i++) {
    cur = i * GRID_FINE_STEP;
    out.push(sign * cur);
  }
  for (let i = 0; i < extraSteps; i++) {
    step *= lo;
    cur += step;
    out.push(sign * cur);
  }
  return out;
}

function createMudbankGridGeometry(): THREE.BufferGeometry {
  const xs = [...buildGeometricAxis(-1.6, -28, 72).reverse(), 0, ...buildGeometricAxis(1.6, 28, 72)];
  const zs = [...buildGeometricAxis(-3.2, -45, 160).reverse(), 0, ...buildGeometricAxis(2.0, 18, 65)];
  const nx = xs.length;
  const nz = zs.length;

  const pos = new Float32Array(nx * nz * 3);
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const idx = 3 * (iz * nx + ix);
      const cellSpan =
        Math.max(
          xs[Math.min(ix + 1, nx - 1)] - xs[Math.max(ix - 1, 0)],
          zs[Math.min(iz + 1, nz - 1)] - zs[Math.max(iz - 1, 0)]
        ) * 0.5;
      pos[idx] = xs[ix];
      pos[idx + 1] = cellSpan;
      pos[idx + 2] = zs[iz];
    }
  }

  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let ptr = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

export function createTideflatSystem(
  shared: SharedUniforms,
  wakeUniforms?: WakeUniformRecord
): TideflatSystem {
  const wake = wakeUniforms ?? createWakeUniforms().uniforms;

  // 1. Flooded Water Plane + Half-Res Planar Reflection Target
  const reflScale = 0.5;
  const reflTarget = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
  });
  const mirrorCam = new THREE.PerspectiveCamera();
  const tmpCamDir = new THREE.Vector3();

  const ripUniforms = Array.from({ length: MAX_WATER_RIPPLES }, () => new THREE.Vector4());
  const printUniforms = Array.from({ length: MAX_PUGMARKS }, () => new THREE.Vector4());
  const realUniforms = Array.from({ length: MAX_REAL_TOUCHDOWNS }, () => new THREE.Vector4());

  const waterUniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uTiger: { value: new THREE.Vector3() },
    uRip: { value: ripUniforms },
    uRipN: { value: 0 },
    uPrint: { value: printUniforms },
    uPrintN: { value: 0 },
    uReal: { value: realUniforms },
    uRealN: { value: 0 },
    uRefl: { value: reflTarget.texture },
    uReflVP: { value: new THREE.Matrix4() },
    uReflPx: { value: new THREE.Vector2(0.5, 0.5) },
  };

  const waterGeo = new THREE.PlaneGeometry(220, 220);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMesh = new THREE.Mesh(
    waterGeo,
    new THREE.ShaderMaterial({
      uniforms: waterUniforms,
      vertexShader: TIDEFLAT_WATER_VERT_GLSL,
      fragmentShader: TIDEFLAT_WATER_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  waterMesh.renderOrder = 1;
  waterMesh.frustumCulled = false;

  // 2. Analytical Scrolling Sundarbans Silt & Mudbank Mesh
  const groundOrigin = new THREE.Vector2();
  const groundMesh = new THREE.Mesh(
    createMudbankGridGeometry(),
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        ...wake,
        uOrigin: { value: groundOrigin },
      },
      vertexShader: MUDBANK_GROUND_VERT_GLSL,
      fragmentShader: MUDBANK_GROUND_FRAG_GLSL,
    })
  );
  groundMesh.frustumCulled = false;

  // 3. Bioluminescent Footstep Crown Splash Droplets
  const splashVecs = Array.from({ length: MAX_SPLASH_SLOTS }, () => new THREE.Vector4());
  const totalSparks = MAX_SPLASH_SLOTS * SPLASH_SPARKS_PER_SLOT;
  const sparkKeys = new Float32Array(totalSparks * 2);
  for (let i = 0; i < totalSparks; i++) {
    sparkKeys[2 * i] = Math.floor(i / SPLASH_SPARKS_PER_SLOT);
    sparkKeys[2 * i + 1] = i % SPLASH_SPARKS_PER_SLOT;
  }
  const splashGeo = new THREE.BufferGeometry();
  splashGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalSparks * 3), 3));
  splashGeo.setAttribute('aK', new THREE.BufferAttribute(sparkKeys, 2));

  const splashUniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uTd: { value: splashVecs },
    uTdN: { value: 0 },
  };
  const splashPoints = new THREE.Points(
    splashGeo,
    new THREE.ShaderMaterial({
      uniforms: splashUniforms,
      vertexShader: SPLASH_SPARKS_VERT_GLSL,
      fragmentShader: POINT_SPRITE_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  splashPoints.frustumCulled = false;

  // 4. Drifting Tidal Channel Surface Glints
  const glintCount = RIVER_GLINT_ROWS * RIVER_GLINT_LANES;
  const glintLaneAttr = new Float32Array(glintCount * 2);
  let gp = 0;
  for (let r = 0; r < RIVER_GLINT_ROWS; r++) {
    for (let l = 0; l < RIVER_GLINT_LANES; l++) {
      glintLaneAttr[gp++] = r;
      glintLaneAttr[gp++] = l;
    }
  }
  const glintGeo = new THREE.BufferGeometry();
  glintGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(glintCount * 3), 3));
  glintGeo.setAttribute('aL', new THREE.BufferAttribute(glintLaneAttr, 2));
  const uLZ = { value: 0 };
  const surfaceGlints = new THREE.Points(
    glintGeo,
    new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        ...wake,
        uLZ,
      },
      vertexShader: RIVER_GLINTS_VERT_GLSL,
      fragmentShader: POINT_SPRITE_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  surfaceGlints.frustumCulled = false;

  // Ring buffer of interactive visitor cursor water ripples
  const cursorRipples: CursorRippleEntry[] = [];
  let latestSimTime = 0;

  const getCursorRipples = (simTime: number, maxAge = 4.2): RippleTuple[] => {
    const out: RippleTuple[] = [];
    for (let i = cursorRipples.length - 1; i >= 0; i--) {
      const cr = cursorRipples[i];
      const age = simTime - cr.bornSimTime;
      if (age >= 0 && age <= maxAge) {
        out.push([cr.x, cr.z, age, cr.strength]);
      }
    }
    return out;
  };

  return {
    mesh: waterMesh,
    ground: groundMesh,
    splashPoints,
    surfaceGlints,

    addCursorRipple(x: number, z: number, strength = 0.95, simTime?: number) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      const t = Number.isFinite(simTime) ? (simTime as number) : latestSimTime;
      const s = Number.isFinite(strength) ? Math.min(Math.max(strength, 0.1), 1.5) : 0.95;
      cursorRipples.push({ x, z, bornSimTime: t, strength: s });
      while (cursorRipples.length > MAX_CURSOR_RIPPLES) {
        cursorRipples.shift();
      }
    },

    getCursorRipples,

    update(simTime, tigerPos, pawRipples, realWake, pugmarks) {
      latestSimTime = simTime;
      (waterUniforms.uTiger.value as THREE.Vector3).copy(tigerPos);
      waterMesh.position.z = tigerPos.z;

      // Merge active visitor cursor ripples with tiger paw ripples (freshest first)
      const activeCursor = getCursorRipples(simTime, 3.6);
      const mergedRipples = [...activeCursor, ...pawRipples].sort((a, b) => a[2] - b[2]);
      const nRip = Math.min(mergedRipples.length, MAX_WATER_RIPPLES);
      for (let i = 0; i < nRip; i++) {
        const r = mergedRipples[i];
        ripUniforms[i].set(r[0], r[1], r[2], r[3]);
      }
      waterUniforms.uRipN.value = nRip;

      // Merge cursor ripples into Noctiluca plankton awakening field uReal as well!
      const mergedReal = [...getCursorRipples(simTime, 6.5), ...realWake].sort(
        (a, b) => a[2] - b[2]
      );
      const nReal = Math.min(mergedReal.length, MAX_REAL_TOUCHDOWNS);
      for (let i = 0; i < nReal; i++) {
        const r = mergedReal[i];
        realUniforms[i].set(r[0], r[1], r[2], r[3]);
      }
      waterUniforms.uRealN.value = nReal;

      const nPrints = Math.min(pugmarks.length, MAX_PUGMARKS);
      for (let i = 0; i < nPrints; i++) {
        const r = pugmarks[i];
        printUniforms[i].set(r[0], r[1], r[2], r[3]);
      }
      waterUniforms.uPrintN.value = nPrints;

      // Update splash droplets (up to 1.45s lifetime)
      const activeSplashes = pawRipples.filter((r) => r[2] <= 1.45);
      const nSplash = Math.min(activeSplashes.length, MAX_SPLASH_SLOTS);
      for (let i = 0; i < nSplash; i++) {
        const r = activeSplashes[i];
        splashVecs[i].set(r[0], r[1], r[2], r[3]);
      }
      splashUniforms.uTdN.value = nSplash;

      // Scroll mudbank grid & river glints cleanly in quantized steps to prevent dot swimming
      groundOrigin.set(0, Math.round(tigerPos.z / GRID_FINE_STEP) * GRID_FINE_STEP);
      uLZ.value = Math.floor(tigerPos.z / RIVER_GLINT_CELL) - RIVER_GLINT_ROWS + 48;
    },

    setSize(pixelW, pixelH) {
      const rw = Math.max(2, Math.ceil(pixelW * reflScale));
      const rh = Math.max(2, Math.ceil(pixelH * reflScale));
      reflTarget.setSize(rw, rh);
      (waterUniforms.uReflPx.value as THREE.Vector2).set(1 / rw, 1 / rh);
    },

    reflect(renderer, scene, camera) {
      mirrorCam.copy(camera);
      mirrorCam.position.y *= -1;
      camera.getWorldDirection(tmpCamDir);
      tmpCamDir.y *= -1;
      mirrorCam.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      mirrorCam.up.y *= -1;
      mirrorCam.lookAt(tmpCamDir.add(mirrorCam.position));
      mirrorCam.updateMatrixWorld();

      (waterUniforms.uReflVP.value as THREE.Matrix4).multiplyMatrices(
        mirrorCam.projectionMatrix,
        mirrorCam.matrixWorldInverse
      );

      const savedProj = shared.uProj.value;
      const savedAperture = shared.uAperture.value;
      shared.uProj.value = savedProj * reflScale;
      shared.uAperture.value = savedAperture * reflScale;
      shared.uMirror.value = 1;
      waterMesh.visible = false;

      renderer.setRenderTarget(reflTarget);
      renderer.clear();
      renderer.render(scene, mirrorCam);
      renderer.setRenderTarget(null);

      waterMesh.visible = true;
      shared.uProj.value = savedProj;
      shared.uAperture.value = savedAperture;
      shared.uMirror.value = 0;
    },
  };
}
