import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createBreathMist } from './breath';
import {
  analyzeQuadrupedGait,
  TIGER_PAW_BONES,
  type PawTouchdownEvent,
  type RippleTuple,
} from './gait';
import { clamp, lerp, smoothstep, type SharedUniforms } from './math';
import {
  buildTigerFeatures,
  ensureFxAttribute,
  traceSurfaceStrands,
} from './streamlines';
import { POINT_SPRITE_FRAG_GLSL } from '../shaders/common.glsl';
import {
  BREATH_PERIOD_SEC,
  TIGER_FUR_VERT_GLSL,
  VELVET_HULL_ON_BEFORE_COMPILE,
} from '../shaders/tigerFur.glsl';

export interface TigerCapsuleDef {
  bonesA: THREE.Object3D[];
  bonesB: THREE.Object3D[] | null;
  radius: number;
  glow: number;
  dy: number;
}

export interface TigerUpdateOptions {
  speedScale?: number;
  breathIntensity?: number;
}

export interface TigerActor {
  group: THREE.Group;
  speed: number;
  duration: number;
  glints: [THREE.Vector4, THREE.Vector4, THREE.Vector4];
  capsules: TigerCapsuleDef[];
  headWorldPos: (out?: THREE.Vector3) => THREE.Vector3;
  muzzleWorldPos: (out?: THREE.Vector3) => THREE.Vector3;
  chestWorldPos: (out?: THREE.Vector3) => THREE.Vector3;
  pelvisWorldPos: (out?: THREE.Vector3) => THREE.Vector3;
  sampleDorsalSurface: (u: number, out: THREE.Vector3) => THREE.Vector3;
  rootZ: () => number;
  rootZAtAnimTime: (animTime: number) => number;
  animTime: () => number;
  update: (simTime: number, dt: number, opts?: TigerUpdateOptions) => void;
  lookAt: (target: THREE.Vector3, weight: number, simTime: number) => void;
  ripples: (simTime: number, maxAge?: number, includePrewarm?: boolean) => RippleTuple[];
  consumeRecentTouchdowns: () => PawTouchdownEvent[];
}

interface StoredTouchdown extends PawTouchdownEvent {}

/**
 * Creates a GLTFLoader that works seamlessly both in browsers (WebGL2 ImageBitmap/TextureLoader)
 * and in headless Node.js (Vitest unit tests without DOM Image elements).
 */
export function createTigerGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  if (typeof document === 'undefined' && typeof createImageBitmap === 'undefined') {
    loader.register(() => ({
      name: 'headless-node-texture-fallback',
      loadTexture() {
        // Synthesize a 4x4 saffron/stripe test DataTexture in headless Node
        const data = new Uint8Array(4 * 4 * 4);
        for (let i = 0; i < 16; i++) {
          const isStripe = i % 4 === 1;
          data[4 * i] = isStripe ? 8 : 228;
          data[4 * i + 1] = isStripe ? 8 : 106;
          data[4 * i + 2] = isStripe ? 10 : 23;
          data[4 * i + 3] = 255;
        }
        const tex = new THREE.DataTexture(data, 4, 4);
        tex.needsUpdate = true;
        return Promise.resolve(tex);
      },
    }));
  }
  return loader;
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export async function loadBengalTiger(
  glbUrlOrBuffer: string | ArrayBuffer,
  sharedUniforms: SharedUniforms
): Promise<TigerActor> {
  const loader = createTigerGltfLoader();
  const gltf: GLTF =
    typeof glbUrlOrBuffer === 'string'
      ? await loader.loadAsync(glbUrlOrBuffer)
      : await new Promise<GLTF>((res, rej) => loader.parse(glbUrlOrBuffer, '', res, rej));

  const modelRoot = gltf.scene;
  const actorGroup = new THREE.Group();
  const locomotionFrame = new THREE.Group();
  locomotionFrame.add(modelRoot);
  actorGroup.add(locomotionFrame);
  actorGroup.updateMatrixWorld(true);

  const pelvisObj = modelRoot.getObjectByName('tiger_Pelvis');
  const headObj = modelRoot.getObjectByName('tiger_Head');
  if (!pelvisObj || !headObj) {
    throw new Error('Bengal tiger GLB missing tiger_Pelvis or tiger_Head bone');
  }

  // Ensure tiger faces +Z cleanly
  const pelvisW = pelvisObj.getWorldPosition(new THREE.Vector3());
  const headDir = headObj.getWorldPosition(new THREE.Vector3()).sub(pelvisW);
  modelRoot.rotation.y = -Math.atan2(headDir.x, headDir.z);
  actorGroup.updateMatrixWorld(true);

  let skinnedMesh: THREE.SkinnedMesh | null = null;
  modelRoot.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh && !skinnedMesh) {
      skinnedMesh = obj as THREE.SkinnedMesh;
    }
  });
  if (!skinnedMesh) {
    throw new Error('Bengal tiger GLB contains no SkinnedMesh');
  }
  const mesh: THREE.SkinnedMesh = skinnedMesh;

  // Compute bind-space Up and Right vectors
  const bindToWorld = mesh.skeleton.bones[0].matrixWorld
    .clone()
    .multiply(mesh.skeleton.boneInverses[0])
    .multiply(mesh.bindMatrix);
  const worldToBind3 = new THREE.Matrix3().setFromMatrix4(bindToWorld).invert();
  const upBind = new THREE.Vector3(0, 1, 0).applyMatrix3(worldToBind3).normalize();
  const rightBind = new THREE.Vector3(1, 0, 0).applyMatrix3(worldToBind3).normalize();

  const prowlClip =
    gltf.animations.find((a) => a.name === 'ProwlWalk') ?? gltf.animations[0];
  if (!prowlClip) {
    throw new Error('Bengal tiger GLB contains no ProwlWalk animation clip');
  }

  const mixer = new THREE.AnimationMixer(modelRoot);
  const gait = analyzeQuadrupedGait(
    actorGroup,
    mesh,
    mixer,
    prowlClip,
    TIGER_PAW_BONES
  );

  // Reset to t = 0 after gait calibration
  mixer.setTime(0);
  actorGroup.updateMatrixWorld(true);
  mesh.skeleton.computeBoneTexture();

  const boneNames = mesh.skeleton.bones.map((b) => b.name);
  const findBoneIndex = (name: string): number => {
    const idx = boneNames.indexOf(name);
    if (idx < 0) throw new Error(`Missing bone ${name}`);
    return idx;
  };

  const bindPosOfBone = (name: string): THREE.Vector3 => {
    const idx = findBoneIndex(name);
    return new THREE.Vector3()
      .applyMatrix4(mesh.skeleton.boneInverses[idx].clone().invert())
      .applyMatrix4(mesh.bindMatrix.clone().invert());
  };

  const pawBindPositions = TIGER_PAW_BONES.map(bindPosOfBone);
  const chestBindPos = bindPosOfBone('tiger_L_UpperArm')
    .add(bindPosOfBone('tiger_R_UpperArm'))
    .multiplyScalar(0.5);

  const glints: [THREE.Vector4, THREE.Vector4, THREE.Vector4] = [
    new THREE.Vector4(0, 0, 0, 0),
    new THREE.Vector4(0, 0, 0, 0),
    new THREE.Vector4(0, 0, 0, 0),
  ];

  const tigerUniforms = {
    uGlint: { value: glints },
    uPulse: { value: new THREE.Vector4(9, 9, 9, 9) },
    uChest: { value: chestBindPos },
    uWaterBounce: { value: 0.25 },
  };

  // Map every bone to limb index (0: LF, 1: RF, 2: LH, 3: RH, -1: axial/tail)
  const boneLimbIndex = boneNames.map((name) => {
    const m = name.match(/^tiger_([LR])_(Scapula|UpperArm|Forearm|Hand|PawF|Thigh|Shin|Hock|PawH)$/);
    if (!m) return -1;
    const isHind = /Thigh|Shin|Hock|PawH/.test(m[2]);
    return (isHind ? 2 : 0) + (m[1] === 'R' ? 1 : 0);
  });

  const attachPhysiologyAttributes = (geo: THREE.BufferGeometry): void => {
    if (geo.hasAttribute('aLimb')) return;
    ensureFxAttribute(geo);
    const pos = geo.attributes.position;
    const sIdx = geo.attributes.skinIndex;
    const sWgt = geo.attributes.skinWeight;
    const limbArr = new Float32Array(pos.count * 4);
    const pawDistArr = new Float32Array(pos.count * 4);
    const tailArr = new Float32Array(pos.count);
    const p = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      for (let k = 0; k < 4; k++) {
        const bId = sIdx.getComponent(i, k);
        const w = sWgt.getComponent(i, k);
        const limb = boneLimbIndex[bId] ?? -1;
        if (limb >= 0) limbArr[4 * i + limb] += w;
        if (boneNames[bId]?.includes('Tail')) tailArr[i] += w;
      }
      p.fromBufferAttribute(pos, i);
      for (let pIdx = 0; pIdx < 4; pIdx++) {
        pawDistArr[4 * i + pIdx] = p.distanceTo(pawBindPositions[pIdx]);
      }
    }

    geo.setAttribute('aLimb', new THREE.Float32BufferAttribute(limbArr, 4));
    geo.setAttribute('aPaw', new THREE.Float32BufferAttribute(pawDistArr, 4));
    geo.setAttribute('aTail', new THREE.Float32BufferAttribute(tailArr, 1));
  };

  // Extract baseColorTexture from GLB material
  const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const pelageMap =
    (origMat as THREE.MeshStandardMaterial)?.map ??
    (() => {
      const fallback = new THREE.DataTexture(new Uint8Array([228, 106, 23, 255]), 1, 1);
      fallback.needsUpdate = true;
      return fallback;
    })();
  pelageMap.wrapS = pelageMap.wrapT = THREE.ClampToEdgeWrapping;
  pelageMap.needsUpdate = true;
  mesh.visible = false;

  // 1. Velvet-Void Inner Occluder Hull
  const velvetMat = new THREE.MeshBasicMaterial({
    color: 0x020305,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  velvetMat.onBeforeCompile = (shader) => {
    shader.uniforms.uPelageMap = { value: pelageMap };
    shader.uniforms.uChest = tigerUniforms.uChest;
    shader.uniforms.uWorldReveal = sharedUniforms.uWorldReveal;
    shader.uniforms.uWaterBounce = tigerUniforms.uWaterBounce;
    shader.uniforms.uFade = sharedUniforms.uFade;
    shader.vertexShader =
      VELVET_HULL_ON_BEFORE_COMPILE.vertPrefix +
      shader.vertexShader
        .replace('#include <skinning_vertex>', VELVET_HULL_ON_BEFORE_COMPILE.skinningInject)
        .replace('#include <project_vertex>', VELVET_HULL_ON_BEFORE_COMPILE.projectInject);
    shader.fragmentShader =
      VELVET_HULL_ON_BEFORE_COMPILE.fragPrefix +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        VELVET_HULL_ON_BEFORE_COMPILE.opaqueInject
      );
  };

  const velvetHull = new THREE.SkinnedMesh(mesh.geometry, velvetMat);
  velvetHull.bindMode = THREE.DetachedBindMode;
  velvetHull.bind(mesh.skeleton, mesh.bindMatrix);
  velvetHull.bindMatrixInverse.identity();
  velvetHull.frustumCulled = false;
  velvetHull.renderOrder = -1;
  actorGroup.add(velvetHull);

  // 2. GPU-Skinned Bioluminescent Fur Strands & Raycast-Aligned Facial Features
  const headBoneIdx = findBoneIndex('tiger_Head');
  const pawBoneIndices = [
    findBoneIndex('tiger_L_PawF'),
    findBoneIndex('tiger_R_PawF'),
    findBoneIndex('tiger_L_PawH'),
    findBoneIndex('tiger_R_PawH'),
  ] as const;

  const features = buildTigerFeatures(
    mesh.geometry,
    headBoneIdx,
    pawBoneIndices,
    pawBindPositions
  );

  const earMaskFn = (x: number, y: number, z: number): number =>
    smoothstep(1.03, 1.055, y) *
    smoothstep(0.065, 0.095, Math.abs(x)) *
    smoothstep(0.66, 0.72, z) *
    (1 - smoothstep(0.82, 0.86, z));

  const faceDensityScale = (_u: number, _v: number, _x: number, y: number, z: number): number => {
    const headFactor = smoothstep(0.65, 0.88, z) * smoothstep(0.68, 0.80, y);
    return 1.0 - 0.36 * headFactor;
  };

  const bodyStrands = traceSurfaceStrands(mesh.geometry, upBind, rightBind, {
    dsep: 0.0088,
    step: 0.0054,
    dense: 32000,
    tigerAnatomyFlow: true,
    scale: faceDensityScale,
    flow: {
      center: [
        features.noseTip.x,
        features.noseTip.y + 0.008,
        features.noseTip.z - 0.025,
      ], // Nose tip radial fur origin on muzzle
      r0: 0.03,
      r1: 0.24,
    },
    ear: earMaskFn,
  });

  // Tag face & ear ocelli vertices in aFx (x: face fill, y: ear back ocelli)
  {
    const pos = bodyStrands.attributes.position;
    const fx = ensureFxAttribute(bodyStrands);
    const sz = bodyStrands.attributes.aSize;
    const [eyeR, eyeL] = features.eyeCenters;
    const eyeMidX = (eyeR.x + eyeL.x) * 0.5;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const isEar = earMaskFn(px, py, pz);
      const isFace = smoothstep(0.78, 0.94, pz) * (1 - isEar);
      fx.setXY(i, isFace * 0.45, isEar);

      // Clear body fur dots directly covering the two raycast eye apertures so tapetum eyeshine stays razor-sharp
      const ec = px >= eyeMidX ? eyeL : eyeR;
      const eyeD = Math.hypot((px - ec.x) / 0.020, (py - ec.y) / 0.016, (pz - ec.z) / 0.022);
      if (eyeD < 1.0) {
        sz.setX(i, 0);
      }
    }
  }

  const addFurPointsPass = (
    geo: THREE.BufferGeometry,
    opts: {
      map?: THREE.Texture;
      tex?: number;
      dot?: number;
      gain?: number;
      tint?: number;
      rim?: number;
      org?: number;
      hidden?: boolean;
      shine?: number;
    }
  ): Record<string, THREE.IUniform> => {
    attachPhysiologyAttributes(geo);
    const uniforms: Record<string, THREE.IUniform> = {
      ...sharedUniforms,
      ...tigerUniforms,
      boneTexture: { value: mesh.skeleton.boneTexture },
      uBind: { value: mesh.bindMatrix },
      uMap: { value: opts.map ?? pelageMap },
      uTex: { value: opts.tex ?? 1 },
      uDot: { value: opts.dot ?? 0.0038 },
      uGain: { value: opts.gain ?? 1.35 },
      uTint: { value: opts.tint ?? 0 },
      uRim: { value: opts.rim ?? 1 },
      uOrg: { value: opts.org ?? 1 },
      uHidden: { value: opts.hidden ? 1 : 0 },
      uShine: { value: opts.shine ?? 0 },
    };
    const pts = new THREE.Points(
      geo,
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: TIGER_FUR_VERT_GLSL,
        fragmentShader: POINT_SPRITE_FRAG_GLSL,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        depthFunc: opts.hidden ? THREE.GreaterDepth : THREE.LessEqualDepth,
      })
    );
    pts.frustumCulled = false;
    actorGroup.add(pts);
    return uniforms;
  };

  // Visible fur strands + subtle x-ray internal energy pass
  addFurPointsPass(bodyStrands, { gain: 1.56, dot: 0.0042 });
  addFurPointsPass(bodyStrands, { gain: 0.14, dot: 0.0036, hidden: true });

  // 3. Tapetum Lucidum Eyeshine, Whiskers, and Retractile Claw Accents
  const eyeUniforms = addFurPointsPass(features.eyes, {
    tex: 0,
    gain: 1.68,
    dot: 0.0024,
    rim: 0,
    org: 0,
    shine: 1,
  });
  addFurPointsPass(features.whiskers, {
    tex: 0,
    tint: 0.78,
    gain: 1.85,
    dot: 0.0019,
    rim: 0,
    org: 0,
  });
  addFurPointsPass(features.pawAccents, {
    tex: 0,
    tint: 0.35,
    gain: 2.25,
    dot: 0.0020,
    rim: 0,
    org: 0,
  });

  // 4. Humid Muzzle Breath-Mist Emitter
  const breath = createBreathMist(sharedUniforms);
  actorGroup.add(breath.points);

  // 5. Dorsal surface sampler for swirling wake embers
  const dorsalIndices: number[] = [];
  {
    const nrm = bodyStrands.attributes.normal;
    for (let i = 0; i < nrm.count; i++) {
      const dotUp =
        nrm.getX(i) * upBind.x + nrm.getY(i) * upBind.y + nrm.getZ(i) * upBind.z;
      if (dotUp > 0.35) dorsalIndices.push(i);
    }
    if (dorsalIndices.length === 0) dorsalIndices.push(0);
  }

  const tmpBindPt = new THREE.Vector3();
  const tmpSkinnedPt = new THREE.Vector3();
  const tmpBoneMat = new THREE.Matrix4();

  const sampleDorsalSurface = (u: number, out: THREE.Vector3): THREE.Vector3 => {
    const idx =
      dorsalIndices[
        Math.min(Math.floor(clamp(u, 0, 0.999999) * dorsalIndices.length), dorsalIndices.length - 1)
      ];
    const sIdx = bodyStrands.attributes.skinIndex;
    const sWgt = bodyStrands.attributes.skinWeight;
    const { bones, boneInverses } = mesh.skeleton;

    tmpBindPt.fromBufferAttribute(bodyStrands.attributes.position, idx).applyMatrix4(mesh.bindMatrix);
    out.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = sWgt.getComponent(idx, k);
      if (w <= 0) continue;
      const b = sIdx.getComponent(idx, k);
      tmpBoneMat.multiplyMatrices(bones[b].matrixWorld, boneInverses[b]);
      out.addScaledVector(tmpSkinnedPt.copy(tmpBindPt).applyMatrix4(tmpBoneMat), w);
    }
    return out;
  };

  // 6. 9 Live Anatomical Bone Capsules for 56-Step Volumetric Mist Raymarcher
  const getBoneObj = (suffix: string): THREE.Object3D => {
    const obj = modelRoot.getObjectByName(`tiger_${suffix}`);
    if (!obj) throw new Error(`Missing capsule bone tiger_${suffix}`);
    return obj;
  };

  const capsules: TigerCapsuleDef[] = [
    { bonesA: [getBoneObj('Pelvis')], bonesB: [getBoneObj('Spine2')], radius: 0.21, glow: 1.0, dy: -0.05 },
    { bonesA: [getBoneObj('Spine2')], bonesB: [getBoneObj('Neck1')], radius: 0.22, glow: 1.05, dy: -0.06 },
    { bonesA: [getBoneObj('Neck1')], bonesB: [getBoneObj('Head')], radius: 0.15, glow: 1.15, dy: -0.02 },
    { bonesA: [getBoneObj('L_UpperArm')], bonesB: [getBoneObj('L_PawF')], radius: 0.068, glow: 0.48, dy: 0 },
    { bonesA: [getBoneObj('R_UpperArm')], bonesB: [getBoneObj('R_PawF')], radius: 0.068, glow: 0.48, dy: 0 },
    { bonesA: [getBoneObj('L_Thigh')], bonesB: [getBoneObj('L_PawH')], radius: 0.078, glow: 0.48, dy: 0 },
    { bonesA: [getBoneObj('R_Thigh')], bonesB: [getBoneObj('R_PawH')], radius: 0.078, glow: 0.48, dy: 0 },
    { bonesA: [getBoneObj('Tail1')], bonesB: [getBoneObj('Tail3')], radius: 0.05, glow: 0.35, dy: 0 },
    { bonesA: [getBoneObj('Tail3')], bonesB: [getBoneObj('Tail5')], radius: 0.042, glow: 0.3, dy: 0 },
  ];

  // Secondary procedural life references: breathing chest, ear swivels (flashing ocelli), blink, neck/head gaze
  const spine3Bone = getBoneObj('Spine3');
  const neckChain = [getBoneObj('Neck1'), getBoneObj('Neck2'), headObj];
  const earBones = [getBoneObj('Ear_L'), getBoneObj('Ear_R')];
  const scapulaBones = [getBoneObj('L_Scapula'), getBoneObj('R_Scapula')];
  const savedNeckQuats = neckChain.map((b) => b.quaternion.clone());
  const savedScapWorld = scapulaBones.map(() => new THREE.Matrix4());

  // Cumulative animation clock & live time-dilation-safe touchdown ring buffer
  let cumAnimTime = 0;
  let lastSimTime = 0;
  let currentRootZ = gait.rootZ(0);
  const touchdownHistory: StoredTouchdown[] = [];
  const pendingTouchdowns: PawTouchdownEvent[] = [];

  // Prewarm 2 past gait cycles so ripples & sunken pugmarks already trail behind the tiger at t = 0
  for (let c = -2; c < 0; c++) {
    for (const paw of gait.paws) {
      const tdAnim = c * gait.duration + paw.phase;
      touchdownHistory.push({
        pawIndex: paw.index,
        x: paw.at.x,
        z: paw.at.z + gait.rootZ(tdAnim),
        simTime: tdAnim,
        animTime: tdAnim,
        strength: paw.isForepaw ? 1.0 : 0.74,
        isForepaw: paw.isForepaw,
      });
    }
  }
  touchdownHistory.sort((a, b) => a.simTime - b.simTime);

  const tmpHead = new THREE.Vector3();
  const tmpMuzzle = new THREE.Vector3();
  const tmpChest = new THREE.Vector3();
  const tmpPelvis = new THREE.Vector3();
  const tmpFwd = new THREE.Vector3(0, 0, 1);
  const tmpLookDelta = new THREE.Vector3();
  const tmpEuler = new THREE.Euler();
  const tmpQ = new THREE.Quaternion();
  const tmpParentQ = new THREE.Quaternion();

  const evalSlowBlink = (t: number): number => {
    const bucket = Math.floor(t / 4.4);
    const local = (t - bucket * 4.4 - 2.6 * hash1(bucket + 0.43)) / 0.24;
    return local > 0 && local < 1 ? Math.sin(Math.PI * local) : 0;
  };

  const evalEarFlick = (t: number, earIdx: number): number => {
    const bucket = Math.floor(t / 3.2);
    const seed = bucket + 3.7 * earIdx;
    const local = (t - bucket * 3.2 - 1.9 * hash1(seed + 0.17)) / 0.42;
    if (hash1(seed + 0.59) < 0.42 || local < 0 || local > 1) return 0;
    return Math.sin(Math.PI * Math.sqrt(local));
  };

  const idleGazeOffset = (t: number): [number, number] => {
    const bucket = Math.floor(t / 3.1);
    const blend = smoothstep(0, 0.85, t - bucket * 3.1 - 1.1 * hash1(bucket + 0.13));
    const sample = (b: number): [number, number] =>
      hash1(b) < 0.48
        ? [0, 0]
        : [(hash1(b + 0.31) - 0.5) * 0.52, -0.05 + 0.16 * hash1(b + 0.67) ** 2];
    const a = sample(bucket - 1);
    const b = sample(bucket);
    return [
      lerp(a[0], b[0], blend) + 0.03 * Math.sin(t * 0.65),
      lerp(a[1], b[1], blend) + 0.02 * Math.sin(t * 0.95 + 1.0),
    ];
  };

  // Initialize t = 0 pose cleanly BEFORE computing bone-local facial landmarks
  locomotionFrame.position.set(0, -gait.groundY, currentRootZ);
  actorGroup.updateMatrixWorld(true);

  const [eyeRBind, eyeLBind] = features.eyeCenters;
  const headCenterBindWorld = new THREE.Vector3(
    (eyeRBind.x + eyeLBind.x) * 0.5,
    (eyeRBind.y + eyeLBind.y) * 0.5 - 0.015,
    (eyeRBind.z + eyeLBind.z) * 0.5
  ).applyMatrix4(bindToWorld);
  const muzzleCenterBindWorld = new THREE.Vector3(
    features.noseTip.x,
    features.noseTip.y - 0.02,
    features.noseTip.z + 0.018
  ).applyMatrix4(bindToWorld);

  const headCenterLocal = headObj.worldToLocal(headCenterBindWorld.clone());
  const muzzleCenterLocal = headObj.worldToLocal(muzzleCenterBindWorld.clone());
  const headOriginBind = headObj.getWorldPosition(new THREE.Vector3());
  const headForwardLocal = headObj
    .worldToLocal(headOriginBind.clone().add(new THREE.Vector3(0, 0, 1)))
    .sub(headObj.worldToLocal(headOriginBind.clone()))
    .normalize();

  let lastDz = 0;
  let lastBreathIntensity = 1.0;

  const headWorldPos = (out = tmpHead): THREE.Vector3 => {
    out.copy(headCenterLocal);
    return headObj.localToWorld(out);
  };

  const muzzleWorldPos = (out = tmpMuzzle): THREE.Vector3 => {
    out.copy(muzzleCenterLocal);
    return headObj.localToWorld(out);
  };

  const chestWorldPos = (out = tmpChest): THREE.Vector3 => {
    spine3Bone.getWorldPosition(out);
    out.y -= 0.08;
    out.z += 0.05;
    return out;
  };

  const pelvisWorldPos = (out = tmpPelvis): THREE.Vector3 =>
    pelvisObj.getWorldPosition(out);

  const stepBreathAtCurrentPose = (simTime: number): void => {
    const muz = muzzleWorldPos();
    tmpFwd.copy(headForwardLocal).transformDirection(headObj.matrixWorld);
    if (tmpFwd.z < 0.2) tmpFwd.set(0, -0.1, 1).normalize();
    breath.update(simTime, muz, tmpFwd, lastDz, lastBreathIntensity);
  };

  return {
    group: actorGroup,
    speed: gait.speed,
    duration: gait.duration,
    glints,
    capsules,
    headWorldPos,
    muzzleWorldPos,
    chestWorldPos,
    pelvisWorldPos,
    sampleDorsalSurface,
    rootZ: () => currentRootZ,
    rootZAtAnimTime: (t: number) => gait.rootZ(t),
    animTime: () => cumAnimTime,

    update(simTime: number, dt: number, opts: TigerUpdateOptions = {}) {
      const speedScale = clamp(opts.speedScale ?? 1.0, 0.05, 2.5);
      const breathIntensity = opts.breathIntensity ?? 1.0;
      const stepDt = dt > 0 ? dt : Math.max(0, simTime - lastSimTime);
      lastSimTime = simTime;

      const prevAnim = cumAnimTime;
      cumAnimTime += stepDt * speedScale;
      const prevZ = currentRootZ;
      currentRootZ = gait.rootZ(cumAnimTime);
      const dz = currentRootZ - prevZ;

      // Detect exact paw touchdowns crossed during [prevAnim, cumAnimTime]
      if (cumAnimTime > prevAnim) {
        const cStart = Math.floor(prevAnim / gait.duration);
        const cEnd = Math.floor(cumAnimTime / gait.duration) + 1;
        for (const paw of gait.paws) {
          for (let c = cStart; c <= cEnd; c++) {
            const tdAnim = c * gait.duration + paw.phase;
            if (tdAnim > prevAnim && tdAnim <= cumAnimTime) {
              const frac = (tdAnim - prevAnim) / Math.max(cumAnimTime - prevAnim, 1e-6);
              const eventSimTime = simTime - (1 - frac) * stepDt;
              const evt: PawTouchdownEvent = {
                pawIndex: paw.index,
                x: paw.at.x,
                z: paw.at.z + gait.rootZ(tdAnim),
                simTime: eventSimTime,
                animTime: tdAnim,
                strength: paw.isForepaw ? 1.0 : 0.74,
                isForepaw: paw.isForepaw,
              };
              touchdownHistory.push(evt);
              pendingTouchdowns.push(evt);
            }
          }
        }
        while (touchdownHistory.length > 64) {
          touchdownHistory.shift();
        }
      }

      // Advance skeletal animation & ground placement
      locomotionFrame.position.set(0, -gait.groundY, currentRootZ);
      mixer.setTime(cumAnimTime % gait.duration);

      // Secondary life: ribcage breathing expansion, independent ear flicks (flashing white ocelli), slow blink
      const breathScale = 1 + 0.022 * Math.sin((simTime * Math.PI * 2) / BREATH_PERIOD_SEC);
      spine3Bone.scale.setScalar(breathScale);
      neckChain[0].scale.setScalar(1 / breathScale);

      earBones.forEach((eb, idx) => {
        const flick = (idx === 0 ? 1 : -1) * 0.34 * evalEarFlick(simTime, idx);
        if (Math.abs(flick) > 1e-4) {
          eb.rotateY(flick);
        }
      });

      eyeUniforms.uGain.value = 1.75 * (1 - 0.92 * evalSlowBlink(simTime));
      actorGroup.updateMatrixWorld(true);

      // Save base animation neck quaternions prior to lookAt override
      neckChain.forEach((b, i) => savedNeckQuats[i].copy(b.quaternion));

      // Update per-paw shockwave age uPulse & Noctiluca water underbelly bounce glow
      let bounceGlow = 0.16;
      for (let pIdx = 0; pIdx < 4; pIdx++) {
        let latestAge = 9.0;
        for (let i = touchdownHistory.length - 1; i >= 0; i--) {
          const td = touchdownHistory[i];
          if (td.pawIndex === pIdx && td.simTime <= simTime) {
            latestAge = Math.max(0, simTime - td.simTime);
            break;
          }
        }
        tigerUniforms.uPulse.value.setComponent(pIdx, latestAge);
        bounceGlow += 0.42 * Math.exp(-latestAge * 1.65) * (pIdx < 2 ? 1.0 : 0.74);
      }
      tigerUniforms.uWaterBounce.value = Math.min(bounceGlow, 1.35);

      // Update muzzle breath-mist
      lastDz = dz;
      lastBreathIntensity = breathIntensity;
      stepBreathAtCurrentPose(simTime);
    },

    lookAt(target: THREE.Vector3, weight: number, simTime: number) {
      // Restore base walk neck quaternions before applying gaze rotation
      neckChain.forEach((b, i) => b.quaternion.copy(savedNeckQuats[i]));
      actorGroup.updateMatrixWorld(true);
      scapulaBones.forEach((sb, i) => savedScapWorld[i].copy(sb.matrixWorld));

      const hw = headWorldPos();
      tmpLookDelta.subVectors(target, hw);
      const [idleYaw, idlePitch] = idleGazeOffset(simTime);

      const targetYaw = clamp(Math.atan2(tmpLookDelta.x, Math.max(tmpLookDelta.z, 0.12)), -0.68, 0.68);
      const targetPitch = clamp(
        -0.58 * Math.atan2(tmpLookDelta.y, Math.max(Math.hypot(tmpLookDelta.x, tmpLookDelta.z), 0.15)),
        -0.26,
        0.26
      );

      const w = clamp(weight, 0, 1);
      const yaw = lerp(idleYaw, targetYaw, w);
      const pitch = lerp(idlePitch, targetPitch, w);
      const weights = [0.28, 0.32, 0.40];

      neckChain.forEach((bone, idx) => {
        const share = weights[idx];
        tmpQ.setFromEuler(tmpEuler.set(pitch * share, yaw * share, 0, 'YXZ'));
        if (bone.parent) {
          bone.parent.updateWorldMatrix(true, false);
          bone.parent.getWorldQuaternion(tmpParentQ);
          bone.quaternion.premultiply(
            tmpQ.premultiply(tmpParentQ.clone().invert()).multiply(tmpParentQ)
          );
        }
      });

      // Keep scapulae pinned cleanly to thorax world transform
      scapulaBones.forEach((sb, idx) => {
        if (sb.parent) {
          sb.parent.updateWorldMatrix(true, false);
          sb.matrix
            .copy(sb.parent.matrixWorld)
            .invert()
            .multiply(savedScapWorld[idx])
            .decompose(sb.position, sb.quaternion, sb.scale);
        }
      });

      actorGroup.updateMatrixWorld(true);
      stepBreathAtCurrentPose(simTime);
    },

    ripples(simTime: number, maxAge = 2.4, includePrewarm = false): RippleTuple[] {
      const out: RippleTuple[] = [];
      for (let i = touchdownHistory.length - 1; i >= 0; i--) {
        const td = touchdownHistory[i];
        if (td.animTime < 0 && !includePrewarm) continue;
        const age = simTime - td.simTime;
        if (age < 0 || age > maxAge) continue;
        out.push([td.x, td.z, age, td.strength]);
      }
      out.sort((a, b) => a[2] - b[2]);
      return out;
    },

    consumeRecentTouchdowns(): PawTouchdownEvent[] {
      if (pendingTouchdowns.length === 0) return [];
      return pendingTouchdowns.splice(0, pendingTouchdowns.length);
    },
  };
}
