import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import type { RippleTuple } from './gait';
import { createSharedUniforms, type SharedUniforms } from './math';
import type { TigerActor } from './tiger';
import { POINT_SPRITE_FRAG_GLSL } from '../shaders/common.glsl';
import {
  FULLSCREEN_QUAD_VERT_GLSL,
  MIST_CAPSULE_COUNT,
  MIST_COMPOSITE_FRAG_GLSL,
  MIST_MAX_FOOTSTEPS,
  MIST_RAYMARCH_FRAG_GLSL,
  WAKE_EMBERS_VERT_GLSL,
  WAKE_EMBER_COUNT,
} from '../shaders/mist.glsl';

export interface MistController {
  pass: Pass;
  wakeEmbers: THREE.Points;
  update: (simTime: number, ripples: ReadonlyArray<RippleTuple>, wakeOn?: number, roarFlare?: number) => void;
  dispose: () => void;
}

function hash2(a: number, b: number): number {
  const f = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return f - Math.floor(f);
}

class VolumetricMistPass extends Pass {
  private readonly mistTarget: THREE.WebGLRenderTarget;
  private readonly marchQuad: FullScreenQuad;
  private readonly compositeQuad: FullScreenQuad;
  private readonly marchUniforms: Record<string, THREE.IUniform>;
  private readonly compositeUniforms: Record<string, THREE.IUniform>;

  constructor(
    marchUniforms: Record<string, THREE.IUniform>,
    compositeUniforms: Record<string, THREE.IUniform>,
    mistTarget: THREE.WebGLRenderTarget
  ) {
    super();
    this.mistTarget = mistTarget;
    this.marchUniforms = marchUniforms;
    this.compositeUniforms = compositeUniforms;

    this.marchQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: this.marchUniforms,
        vertexShader: FULLSCREEN_QUAD_VERT_GLSL,
        fragmentShader: MIST_RAYMARCH_FRAG_GLSL,
        depthTest: false,
        depthWrite: false,
      })
    );

    this.compositeQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: this.compositeUniforms,
        vertexShader: FULLSCREEN_QUAD_VERT_GLSL,
        fragmentShader: MIST_COMPOSITE_FRAG_GLSL,
        depthTest: false,
        depthWrite: false,
      })
    );
  }

  override setSize(width: number, height: number): void {
    const scale = Math.min(0.5, 420 / Math.max(height, 1));
    const mw = Math.max(2, Math.ceil(width * scale));
    const mh = Math.max(2, Math.ceil(height * scale));
    this.mistTarget.setSize(mw, mh);
    (this.compositeUniforms.uTexel.value as THREE.Vector2).set(1 / mw, 1 / mh);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    this.marchUniforms.tDepth.value = readBuffer.depthTexture;
    this.compositeUniforms.tDiffuse.value = readBuffer.texture;

    renderer.setRenderTarget(this.mistTarget);
    this.marchQuad.render(renderer);

    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.compositeQuad.render(renderer);
  }

  override dispose(): void {
    this.mistTarget.dispose();
    this.marchQuad.dispose();
    this.compositeQuad.dispose();
  }
}

export function createVolumetricMistPass(
  tiger: TigerActor,
  camera: THREE.PerspectiveCamera,
  sharedUniforms?: SharedUniforms
): MistController {
  const shared = sharedUniforms ?? createSharedUniforms();

  const capA = Array.from({ length: MIST_CAPSULE_COUNT }, () => new THREE.Vector4());
  const capB = Array.from({ length: MIST_CAPSULE_COUNT }, () => new THREE.Vector4());
  const tdVecs = Array.from({ length: MIST_MAX_FOOTSTEPS }, () => new THREE.Vector4());

  const mistTarget = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });

  const marchUniforms: Record<string, THREE.IUniform> = {
    tDepth: { value: null },
    uProjInv: { value: camera.projectionMatrixInverse },
    uCamWorld: { value: camera.matrixWorld },
    uCamPos: { value: new THREE.Vector3() },
    uCenter: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uTigerZ: { value: 0 },
    uFrame: { value: 0 },
    uWorldReveal: shared.uWorldReveal,
    uRoarFlare: { value: 0 },
    uCapA: { value: capA },
    uCapB: { value: capB },
    uTd: { value: tdVecs },
    uTdN: { value: 0 },
  };

  const compositeUniforms: Record<string, THREE.IUniform> = {
    tDiffuse: { value: null },
    tMist: { value: mistTarget.texture },
    uTexel: { value: new THREE.Vector2(0.5, 0.5) },
    tDepth: marchUniforms.tDepth,
    uProjInv: marchUniforms.uProjInv,
    uCamWorld: marchUniforms.uCamWorld,
    uCamPos: marchUniforms.uCamPos,
    uTime: marchUniforms.uTime,
    uWorldReveal: shared.uWorldReveal,
  };

  const pass = new VolumetricMistPass(marchUniforms, compositeUniforms, mistTarget);

  // Build 140 Karman-wake swirled dorsal ember motes
  const embPos = new Float32Array(WAKE_EMBER_COUNT * 3);
  const embAtt = new Float32Array(WAKE_EMBER_COUNT * 4);
  const embGeo = new THREE.BufferGeometry();
  const embPosBuf = new THREE.BufferAttribute(embPos, 3);
  embPosBuf.setUsage(THREE.DynamicDrawUsage);
  const embAttBuf = new THREE.BufferAttribute(embAtt, 4);
  embAttBuf.setUsage(THREE.DynamicDrawUsage);
  embGeo.setAttribute('position', embPosBuf);
  embGeo.setAttribute('aEmb', embAttBuf);

  const emberUniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uOn: { value: 1.0 },
  };
  const wakeEmbers = new THREE.Points(
    embGeo,
    new THREE.ShaderMaterial({
      uniforms: emberUniforms,
      vertexShader: WAKE_EMBERS_VERT_GLSL,
      fragmentShader: POINT_SPRITE_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  wakeEmbers.frustumCulled = false;

  const emberStates = Array.from({ length: WAKE_EMBER_COUNT }, (_, idx) => ({
    life: 1.8 + 1.7 * hash2(idx, 1),
    off: hash2(idx, 2),
    cyc: NaN,
    spawnAnimTime: 0,
    origin: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    wave: [0, 0, 0, 0] as [number, number, number, number],
  }));

  const tmpVec = new THREE.Vector3();
  const meanBonePos = (bones: THREE.Object3D[], out: THREE.Vector4): void => {
    out.set(0, 0, 0, 0);
    for (let i = 0; i < bones.length; i++) {
      bones[i].getWorldPosition(tmpVec);
      out.x += tmpVec.x;
      out.y += tmpVec.y;
      out.z += tmpVec.z;
    }
    const inv = 1 / Math.max(bones.length, 1);
    out.x *= inv;
    out.y *= inv;
    out.z *= inv;
  };

  return {
    pass,
    wakeEmbers,

    update(simTime, ripples, wakeOn = 1.0, roarFlare = 0.0) {
      marchUniforms.uRoarFlare.value = roarFlare;
      // 1. Sync 9 live anatomical bone capsules
      for (let i = 0; i < MIST_CAPSULE_COUNT; i++) {
        const cap = tiger.capsules[i];
        meanBonePos(cap.bonesA, capA[i]);
        capA[i].y += cap.dy;
        capA[i].w = cap.radius;

        if (cap.bonesB) {
          meanBonePos(cap.bonesB, capB[i]);
          capB[i].y += cap.dy;
        } else {
          capB[i].copy(capA[i]);
        }
        capB[i].w = cap.glow;
      }

      // Center bounding sphere around mid-torso (between Spine2 and Neck1)
      (marchUniforms.uCenter.value as THREE.Vector3)
        .set(
          capA[1].x + capB[1].x,
          capA[1].y + capB[1].y,
          capA[1].z + capB[1].z
        )
        .multiplyScalar(0.5);

      const pelvisPos = tiger.pelvisWorldPos();
      marchUniforms.uTigerZ.value = pelvisPos.z;
      (marchUniforms.uCamPos.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
      marchUniforms.uTime.value = simTime;
      marchUniforms.uFrame.value = ((marchUniforms.uFrame.value as number) + 1) % 64;

      const nTd = Math.min(ripples.length, MIST_MAX_FOOTSTEPS);
      for (let i = 0; i < nTd; i++) {
        const r = ripples[i];
        tdVecs[i].set(r[0], r[1], r[2], r[3]);
      }
      marchUniforms.uTdN.value = nTd;

      // 2. Advect 140 wake embers through the exact counter-rotating Karman hip vortices
      emberUniforms.uOn.value = wakeOn * shared.uWorldReveal.value;
      const hipZ = pelvisPos.z;
      const curAnim = tiger.animTime();

      for (let i = 0; i < WAKE_EMBER_COUNT; i++) {
        const st = emberStates[i];
        const ph = simTime / st.life + st.off;
        const cyc = Math.floor(ph);
        const normAge = ph - cyc;
        const ageSec = normAge * st.life;

        if (cyc !== st.cyc) {
          st.cyc = cyc;
          st.spawnAnimTime = curAnim;
          tiger.sampleDorsalSurface(hash2(i, cyc + 3), st.origin);
          // Backdate Z slightly for mid-cycle spawns at startup
          st.origin.z -= ageSec * tiger.speed * 0.4;
          st.vel.set(
            (hash2(i, cyc + 5) - 0.5) * 0.06,
            0.05 + 0.07 * hash2(i, cyc + 6),
            (hash2(i, cyc + 7) - 0.5) * 0.06
          );
          st.wave = [
            2 + 3 * hash2(i, cyc + 8),
            6.28 * hash2(i, cyc + 9),
            2 + 3 * hash2(i, cyc + 10),
            6.28 * hash2(i, cyc + 11),
          ];
          embAtt[4 * i + 1] = hash2(i, cyc + 12);
          embAtt[4 * i + 2] = 0.0055 + 0.0065 * hash2(i, cyc + 13);
          embAtt[4 * i + 3] = 1.0 + 2.8 * Math.pow(hash2(i, cyc + 14), 3);
        }

        const driftAmp = 0.022 * ageSec;
        let x = st.origin.x + st.vel.x * ageSec + driftAmp * Math.sin(ageSec * st.wave[0] + st.wave[1]);
        let y = st.origin.y + st.vel.y * ageSec + 0.012 * ageSec * ageSec;
        const z = st.origin.z + st.vel.z * ageSec + driftAmp * Math.sin(ageSec * st.wave[2] + st.wave[3]);

        const wa = (hipZ - z) / 0.55;
        if (wa > 0) {
          const turb = (1 - Math.exp(-wa / 0.75)) * Math.exp(-wa / 5.2);
          const sg = 0.11 + 0.045 * wa;
          const cy = 0.36 - 0.022 * wa;
          for (const sgn of [-1, 1] as const) {
            const cx = sgn * (0.13 + 0.038 * wa);
            const rx = x - cx;
            const ry = y - cy;
            const ang = -sgn * 3.8 * turb * Math.exp(-(rx * rx + ry * ry) / (sg * sg));
            const ca = Math.cos(ang);
            const sa = Math.sin(ang);
            x = cx + rx * ca - ry * sa;
            y = cy + rx * sa + ry * ca;
          }
        }

        embPos[3 * i] = x;
        embPos[3 * i + 1] = y;
        embPos[3 * i + 2] = z;
        embAtt[4 * i] = normAge;
      }

      embPosBuf.needsUpdate = true;
      embAttBuf.needsUpdate = true;
    },

    dispose() {
      pass.dispose();
      embGeo.dispose();
      (wakeEmbers.material as THREE.Material).dispose();
    },
  };
}
