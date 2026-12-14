import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { analyzeQuadrupedGait, TIGER_PAW_BONES } from '../src/engine/gait';
import { createSharedUniforms } from '../src/engine/math';
import { buildTigerFeatures, traceSurfaceStrands } from '../src/engine/streamlines';
import { createTigerGltfLoader, loadBengalTiger } from '../src/engine/tiger';

function createSyntheticSkinnedCylinder(): THREE.SkinnedMesh {
  const geo = new THREE.CylinderGeometry(0.22, 0.22, 1.2, 18, 12);
  const count = geo.attributes.position.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const y = geo.attributes.position.getY(i);
    const t = THREE.MathUtils.clamp((y + 0.6) / 1.2, 0, 1);
    skinIndices[4 * i] = 0;
    skinIndices[4 * i + 1] = 1;
    skinWeights[4 * i] = 1 - t;
    skinWeights[4 * i + 1] = t;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  const b0 = new THREE.Bone();
  b0.name = 'tiger_Pelvis';
  const b1 = new THREE.Bone();
  b1.name = 'tiger_Spine1';
  b1.position.set(0, 0.6, 0);
  b0.add(b1);

  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  mesh.add(b0);
  mesh.bind(new THREE.Skeleton([b0, b1]));
  return mesh;
}

describe('Streamline fur strand generator & zero-slip quadruped gait solver', () => {
  it('traces flow-line dot strands with normalized 4-bone skin weights and strand arc attributes', () => {
    const mesh = createSyntheticSkinnedCylinder();
    const strands = traceSurfaceStrands(
      mesh.geometry,
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(1, 0, 0),
      { dsep: 0.04, step: 0.018, dense: 2400 }
    );

    const pos = strands.getAttribute('position');
    const skinIdx = strands.getAttribute('skinIndex');
    const skinW = strands.getAttribute('skinWeight');
    const aLine = strands.getAttribute('aLine');
    const aGlow = strands.getAttribute('aGlow');
    const aSize = strands.getAttribute('aSize');

    expect(pos).toBeDefined();
    expect(pos.count).toBeGreaterThan(250);
    expect(skinIdx.itemSize).toBe(4);
    expect(skinW.itemSize).toBe(4);
    expect(aLine.itemSize).toBe(3);
    expect(aGlow.count).toBe(pos.count);
    expect(aSize.count).toBe(pos.count);

    for (let i = 0; i < pos.count; i++) {
      const sum =
        skinW.getX(i) + skinW.getY(i) + skinW.getZ(i) + skinW.getW(i);
      expect(Math.abs(sum - 1.0)).toBeLessThan(1e-4);
      expect(aLine.getY(i)).toBeGreaterThan(0); // total strand length > 0
    }
  });

  it('solves zero-slip gait on public/bengal_tiger.glb with monotonic rootZ and 4 distinct paw phases', async () => {
    const buf = readFileSync(resolve(process.cwd(), 'public/bengal_tiger.glb'));
    const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

    const loader = createTigerGltfLoader();
    const gltf = await new Promise<any>((res, rej) => loader.parse(arrayBuffer, '', res, rej));

    const root = new THREE.Group();
    root.add(gltf.scene);
    root.updateMatrixWorld(true);

    let skinned: THREE.SkinnedMesh | null = null;
    gltf.scene.traverse((obj: THREE.Object3D) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh && !skinned) {
        skinned = obj as THREE.SkinnedMesh;
      }
    });
    expect(skinned).not.toBeNull();

    const mixer = new THREE.AnimationMixer(gltf.scene);
    const clip = gltf.animations[0];
    const profile = analyzeQuadrupedGait(root, skinned!, mixer, clip, TIGER_PAW_BONES);

    expect(profile.duration).toBeCloseTo(1.6, 2);
    expect(profile.speed).toBeGreaterThan(0.45);
    expect(profile.speed).toBeLessThan(1.4);
    expect(profile.paws).toHaveLength(4);

    // Strictly monotonic rootZ(t) across multiple gait cycles
    let prevZ = profile.rootZ(0);
    for (let t = 0.05; t <= 4.8; t += 0.05) {
      const z = profile.rootZ(t);
      expect(z).toBeGreaterThan(prevZ);
      prevZ = z;
    }

    // 4 distinct lateral-sequence touchdown phases across [0, duration)
    const sortedPhases = profile.paws.map((p) => p.phase).sort((a, b) => a - b);
    for (let i = 1; i < sortedPhases.length; i++) {
      expect(sortedPhases[i] - sortedPhases[i - 1]).toBeGreaterThan(0.12);
    }

    // Time-dilation 0.28x scales touchdown intervals accurately in wall-clock ripples
    const normalRipples = profile.ripples(3.2, 2.0, 1.0, true);
    const slowMoRipples = profile.ripples(10.0, 7.0, 0.28, true);
    expect(normalRipples.length).toBeGreaterThanOrEqual(4);
    expect(slowMoRipples.length).toBeGreaterThanOrEqual(4);
  });

  it('assembles full TigerActor with capsules, breath mist, gaze tracking, and slow-mo touchdown emission', async () => {
    const buf = readFileSync(resolve(process.cwd(), 'public/bengal_tiger.glb'));
    const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const shared = createSharedUniforms();

    const tiger = await loadBengalTiger(arrayBuffer, shared);
    expect(tiger.capsules).toHaveLength(9);
    expect(tiger.glints).toHaveLength(3);

    // Advance 3.5 seconds at 0.28x slow-motion (~0.98s animTime -> at least 2 paw touchdowns!)
    let touchdowns = 0;
    let simTime = 0;
    const dt = 0.05;
    for (let step = 0; step < 70; step++) {
      simTime += dt;
      tiger.update(simTime, dt, { speedScale: 0.28 });
      touchdowns += tiger.consumeRecentTouchdowns().length;
    }
    expect(touchdowns).toBeGreaterThanOrEqual(2);
    expect(tiger.rootZ()).toBeGreaterThan(0.4);

    const headBefore = tiger.headWorldPos().clone();
    const muzzleBefore = tiger.muzzleWorldPos().clone();
    tiger.lookAt(new THREE.Vector3(3.0, 0.4, headBefore.z + 1.0), 1.0, simTime);
    const headAfter = tiger.headWorldPos().clone();
    const muzzleAfter = tiger.muzzleWorldPos().clone();
    expect(headAfter.distanceTo(headBefore)).toBeGreaterThan(0.01);
    // Snout tip must swing laterally in bone-local space further than head center when turning toward +X
    expect(muzzleAfter.x - muzzleBefore.x).toBeGreaterThan(
      headAfter.x - headBefore.x + 0.025
    );
    expect(tiger.triggerRoar(simTime)).toBe(true);
    tiger.update(simTime + 0.5, dt);
    expect(tiger.roarState().active).toBe(true);
    expect(tiger.triggerRoar(simTime + 1.5)).toBe(false);
    tiger.update(simTime + 3, dt);
    expect(tiger.roarState().active).toBe(false);
    expect(tiger.triggerRoar(simTime + 3, 1)).toBe(true);

    const hull = tiger.group.children.find(child => child instanceof THREE.SkinnedMesh);
    expect(hull).toBeDefined();
    const { position, skinIndex, skinWeight } = hull!.geometry.attributes;
    const head = hull!.skeleton.bones.findIndex(bone => bone.name === 'tiger_Head');
    // Both orbital regions on the bundled GLB must stay rigid when the ears pin.
    for (const x of [-0.077, 0.085]) {
      const center = new THREE.Vector3(x, 0.95, 0.94);
      const point = new THREE.Vector3();
      let count = 0;
      for (let i = 0; i < position.count; i++) {
        if (point.fromBufferAttribute(position, i).distanceTo(center) > 0.016) continue;
        count++;
        expect(skinIndex.getX(i)).toBe(head);
        expect(skinWeight.getX(i)).toBeCloseTo(1);
      }
      expect(count).toBeGreaterThan(2);
    }
  });

  it('centers tapetum lucidum eye sockets and whiskers on the mesh actual anterior facial midline rather than nasal bridge', async () => {
    const buf = readFileSync(resolve(process.cwd(), 'public/bengal_tiger.glb'));
    const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const loader = createTigerGltfLoader();
    const gltf = await new Promise<any>((res, rej) => loader.parse(arrayBuffer, '', res, rej));

    let skinned: THREE.SkinnedMesh | null = null;
    gltf.scene.traverse((obj: THREE.Object3D) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh && !skinned) {
        skinned = obj as THREE.SkinnedMesh;
      }
    });
    expect(skinned).not.toBeNull();

    const pos = skinned!.geometry.attributes.position;
    let maxZ = -Infinity;
    let noseX = 0;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      if (z > maxZ) {
        maxZ = z;
        noseX = pos.getX(i);
      }
    }

    const features = buildTigerFeatures(
      skinned!.geometry,
      0,
      [0, 1, 2, 3],
      [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
    );
    const [eyeR, eyeL] = features.eyeCenters;
    const eyeMidX = (eyeR.x + eyeL.x) * 0.5;

    // Both orbital caps must straddle the true anterior snout/nasal-bridge midline symmetrically
    expect(Math.abs(eyeMidX - noseX)).toBeLessThan(0.012);
    expect(eyeR.x).toBeLessThan(noseX - 0.04);
    expect(eyeL.x).toBeGreaterThan(noseX + 0.04);
  });
});
