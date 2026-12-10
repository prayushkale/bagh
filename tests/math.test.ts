import { describe, expect, it } from 'vitest';
import {
  MUD_CELL_SIZE,
  mulberry32,
  createSharedUniforms,
  createWakeUniforms,
  tideHeight,
  tideRiver,
  tideShore,
  wh2,
  wihash,
  wnoise,
} from '../src/engine/math';
import { COMMON_GLSL, WAKE_GLSL } from '../src/shaders/common.glsl';

describe('Sundarbans analytical tide math & GLSL parity', () => {
  it('produces deterministic 32-bit hashes in [0, 1)', () => {
    const hA = wh2(10, -4, 7);
    const hB = wh2(10, -4, 7);
    const hC = wh2(11, -4, 7);
    expect(hA).toBe(hB);
    expect(hA).toBeGreaterThanOrEqual(0);
    expect(hA).toBeLessThan(1);
    expect(hA).not.toBe(hC);
    expect(wihash(12345)).toBe(wihash(12345));

    const rng1 = mulberry32(42);
    const rng2 = mulberry32(42);
    for (let i = 0; i < 10; i++) {
      const v = rng1();
      expect(v).toBe(rng2());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('produces smooth continuous value noise in [0, 1]', () => {
    const v0 = wnoise(1.25, -3.4);
    const v1 = wnoise(1.251, -3.4);
    expect(v0).toBeGreaterThanOrEqual(0);
    expect(v0).toBeLessThanOrEqual(1);
    expect(Math.abs(v1 - v0)).toBeLessThan(0.01);
  });

  it('keeps the central tidal channel flooded across z in [0, 100]', () => {
    for (let z = 0; z <= 100; z += 0.5) {
      const [cx, halfWidth] = tideRiver(z);
      expect(halfWidth).toBeGreaterThan(0.55);
      expect(Math.abs(cx)).toBeLessThan(0.22);
      expect(tideShore(0, z)).toBeLessThan(-0.15);
      expect(tideHeight(0, z)).toBeLessThanOrEqual(0.005);
    }
  });

  it('raises silt banks outside the channel while keeping tiger lane clear of mud mounds', () => {
    for (let z = 0; z <= 40; z += 2.0) {
      expect(tideHeight(2.2, z)).toBeGreaterThan(0.05);
      expect(tideHeight(-2.2, z)).toBeGreaterThan(0.05);
      // Central wading corridor |x| < 0.28 stays submerged or flush with water
      expect(tideHeight(0.18, z)).toBeLessThan(0.02);
      expect(tideHeight(-0.18, z)).toBeLessThan(0.02);
    }
  });

  it('exports matching GLSL terrain, wake, and shared uniform definitions', () => {
    expect(COMMON_GLSL).toContain('uint wihash(uint x)');
    expect(COMMON_GLSL).toContain('float wh2(ivec2 c, uint s)');
    expect(COMMON_GLSL).toContain('float wh3(ivec3 c, uint s)');
    expect(COMMON_GLSL).toContain('float wnoise(vec2 p)');
    expect(COMMON_GLSL).toContain('vec2 wRiver(float z)');
    expect(COMMON_GLSL).toContain('float wShore(vec2 p)');
    expect(COMMON_GLSL).toContain('float wHeight(vec2 p, out vec2 m, float detail)');
    expect(COMMON_GLSL).toContain(String(MUD_CELL_SIZE));

    expect(WAKE_GLSL).toContain('float wake(vec3 p)');
    expect(WAKE_GLSL).toContain('float tigerLight(vec3 p, vec3 n)');
    expect(WAKE_GLSL).toContain('float fog(float dist)');

    const shared = createSharedUniforms();
    expect(shared.uWorldReveal.value).toBeTypeOf('number');
    expect(shared.uFocus.value).toBeGreaterThan(0);

    const wake = createWakeUniforms();
    expect(wake.uniforms.uStepN.value).toBe(0);
    wake.update({ x: 0, y: 0.2, z: 4.5 }, [[0.1, 4.4, 0.25, 1.0]]);
    expect(wake.uniforms.uStepN.value).toBe(1);
    expect(wake.uniforms.uTiger.value.z).toBeCloseTo(4.5, 5);
  });
});
