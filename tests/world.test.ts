import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createMangroveEcosystem, generateMangroveCluster } from '../src/engine/mangroves';
import { createSharedUniforms, createWakeUniforms } from '../src/engine/math';
import { createTideflatSystem, MAX_WATER_RIPPLES } from '../src/engine/tideflat';
import { loadBengalTiger } from '../src/engine/tiger';
import { createVolumetricMistPass } from '../src/engine/volumetricMist';
import {
  FIREFLIES_VERT_GLSL,
  MANGROVE_POINTS_VERT_GLSL,
} from '../src/shaders/mangroves.glsl';
import {
  FINAL_GRADE_FRAG_GLSL,
  MIST_RAYMARCH_FRAG_GLSL,
} from '../src/shaders/mist.glsl';
import { TIDEFLAT_WATER_FRAG_GLSL } from '../src/shaders/tideflat.glsl';
import { TIGER_FUR_VERT_GLSL } from '../src/shaders/tigerFur.glsl';

describe('Sundarbans bioluminescent tideflat, Rhizophora mangroves, and volumetric mist', () => {
  it('generates Rhizophora mangrove prop-roots, pneumatophores, leaves, and inner occluders with sorted gold veins', () => {
    const cluster = generateMangroveCluster(0);
    expect(cluster.trees.length).toBeGreaterThanOrEqual(6);

    const nearData = cluster.near.userData as { n: number; ng: number };
    const farData = cluster.far.userData as { n: number; ng: number };
    expect(nearData.n).toBeGreaterThan(2000);
    expect(nearData.ng).toBeGreaterThan(0);
    expect(nearData.ng).toBeLessThanOrEqual(nearData.n);
    expect(farData.ng).toBeLessThanOrEqual(farData.n);

    // Verify gold veins are sorted into the leading [0..ng) vertices for uKeep distance thinning
    const aA = cluster.near.getAttribute('aA');
    for (let i = 0; i < nearData.ng; i++) {
      expect(Math.round(aA.getZ(i)) % 3).toBe(1);
    }

    // Verify dark inner tube occluder geometry has valid triangle indices
    expect(cluster.occluder.index).not.toBeNull();
    expect(cluster.occluder.index!.count).toBeGreaterThan(300);
    expect(cluster.pneumatophoreCount).toBeGreaterThan(20);
  });

  it('caps cursor ripple ring buffer cleanly without NaN and merges with paw ripples', () => {
    const shared = createSharedUniforms();
    const wake = createWakeUniforms();
    const tideflat = createTideflatSystem(shared, wake.uniforms);

    for (let i = 0; i < MAX_WATER_RIPPLES + 18; i++) {
      tideflat.addCursorRipple(Math.sin(i) * 0.8, i * 0.25, 0.9, i * 0.05);
    }

    const simTime = (MAX_WATER_RIPPLES + 18) * 0.05;
    tideflat.update(
      simTime,
      new THREE.Vector3(0, 0, 5.0),
      [[0.12, 5.1, 0.2, 1.0]],
      [[0.12, 5.1, 0.2, 1.0]],
      [[0.12, 5.1, 0.2, 1.0]]
    );

    const mat = tideflat.mesh.material as THREE.ShaderMaterial;
    const ripN = mat.uniforms.uRipN.value as number;
    expect(ripN).toBeGreaterThan(0);
    expect(ripN).toBeLessThanOrEqual(MAX_WATER_RIPPLES);

    const ripArr = mat.uniforms.uRip.value as THREE.Vector4[];
    for (let i = 0; i < ripN; i++) {
      expect(Number.isFinite(ripArr[i].x)).toBe(true);
      expect(Number.isFinite(ripArr[i].y)).toBe(true);
      expect(Number.isFinite(ripArr[i].z)).toBe(true);
      expect(Number.isFinite(ripArr[i].w)).toBe(true);
      expect(ripArr[i].z).toBeGreaterThanOrEqual(0);
    }
  });

  it('updates mangrove slots, mobile draw ranges, firefly fur glints, and 9-capsule volumetric mist uniforms', async () => {
    const shared = createSharedUniforms();
    const wake = createWakeUniforms();
    const mangroves = createMangroveEcosystem(shared, wake.uniforms);

    const cam = new THREE.PerspectiveCamera(38, 16 / 9, 0.01, 80);
    cam.position.set(0.5, 0.4, 2.2);
    cam.lookAt(0, 0.3, 0.5);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    const glints = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
    mangroves.update(0.8, new THREE.Vector3(0, 0.85, 1.4), cam, false, glints);
    const desktopReedRange = mangroves.reeds.geometry.drawRange.count;

    mangroves.update(0.8, new THREE.Vector3(0, 0.85, 1.4), cam, true, glints);
    const mobileReedRange = mangroves.reeds.geometry.drawRange.count;
    expect(mobileReedRange).toBeLessThan(desktopReedRange);
    // Mobile reed thinning must preserve whole 18-vertex blades uniformly across both front (+z) and back (-z) cells
    expect(mobileReedRange % 18).toBe(0);
    const reedA = mangroves.reeds.geometry.getAttribute('aG');
    let frontReedVerts = 0;
    let backReedVerts = 0;
    for (let i = 0; i < mobileReedRange; i += 18) {
      if (reedA.getY(i) > 0) frontReedVerts++;
      if (reedA.getY(i) < 0) backReedVerts++;
    }
    expect(frontReedVerts).toBeGreaterThan(500);
    expect(backReedVerts).toBeGreaterThan(500);

    const buf = readFileSync(resolve(process.cwd(), 'public/bengal_tiger.glb'));
    const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const tiger = await loadBengalTiger(arrayBuffer, shared);
    tiger.update(1.2, 0.05, { speedScale: 1.0 });

    const mist = createVolumetricMistPass(tiger, cam, shared);
    mist.pass.setSize(1440, 900);
    mist.update(1.2, tiger.ripples(1.2, 2.6, true), 1.0);

    expect(shared.uReducedMotion).toBeDefined();
    expect(TIGER_FUR_VERT_GLSL).toContain('uReducedMotion');
    expect(TIDEFLAT_WATER_FRAG_GLSL).toContain('uReducedMotion');
    expect(FIREFLIES_VERT_GLSL).toContain('uReducedMotion');
    expect(FINAL_GRADE_FRAG_GLSL).toContain('uReducedMotion');
    expect(TIDEFLAT_WATER_FRAG_GLSL).toContain('tigerPugmarkShape');
    expect(MANGROVE_POINTS_VERT_GLSL).toContain('uHead');
    // Screen-space head clearance must attenuate all the way to 0.0 so HDR gold sap veins never bloom across the tiger's eyes
    expect(MANGROVE_POINTS_VERT_GLSL).toContain('mix(0.0, 1.0,');
    expect(MIST_RAYMARCH_FRAG_GLSL).toContain('uCapA[9]');
  });
});
