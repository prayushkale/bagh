import * as THREE from 'three';
import { SharedUniforms, mulberry32 } from './math';
import { POINT_SPRITE_FRAG_GLSL } from '../shaders/common.glsl';

const BREATH_PARTICLE_COUNT = 96;

const BREATH_VERT_GLSL = /* glsl */ `
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror, uBreathGain;
  attribute vec4 aVapor; // x: normalized age [0..1], y: seed, z: base radius (m), w: density
  varying vec3 vCol;
  varying float vBlur;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float rawDepth = -mv.z;
    float age = aVapor.x;
    if (rawDepth < 0.25 || age >= 0.999) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vCol = vec3(0.0);
      vBlur = 0.0;
      return;
    }
    gl_Position = projectionMatrix * mv;
    float depth = max(rawDepth, 0.25);

    float life = smoothstep(0.0, 0.12, age) * pow(max(1.0 - age, 1e-5), 1.75);
    float billow = 0.72 + 0.28 * sin(uTime * (2.5 + 3.0 * aVapor.y) + aVapor.y * 25.0);
    float bri = life * billow * aVapor.w * uBreathGain;
    bri *= mix(1.0, exp(-max(position.y, 0.0) / 0.35), uMirror);

    // Warm nasal amber glow cooling into pale misty silver-teal over black water
    vec3 warmBreath = vec3(1.0, 0.68, 0.32);
    vec3 coolMist = vec3(0.42, 0.68, 0.72);
    vec3 col = mix(warmBreath, coolMist, smoothstep(0.08, 0.68, age));

    float px = aVapor.z * (0.65 + 1.85 * age) * uProj / depth;
    float coc = max(uAperture * abs(1.0 - uFocus / depth), px * 0.85);
    float s = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(s, 64.0);
    vBlur = clamp(coc / s, 0.35, 1.0);
    // Cap per-sprite energy so stacked additive puffs never saturate into a white glare blob under bloom
    // Large on-screen puffs (close-up camera) are optically thin mist, not dense glow: fade energy with sprite size
    float thin = 14.0 / max(s, 14.0);
    vCol = min(col * bri * thin * (px * px) / (s * s), vec3(0.3)) * uFade;
  }
`;

export interface BreathMistController {
  points: THREE.Points;
  update: (
    simTime: number,
    muzzleWorldPos: THREE.Vector3,
    headForward: THREE.Vector3,
    tigerRootZDelta: number,
    intensity: number
  ) => void;
}

export function createBreathMist(shared: SharedUniforms): BreathMistController {
  const positions = new Float32Array(BREATH_PARTICLE_COUNT * 3);
  const vaporAttr = new Float32Array(BREATH_PARTICLE_COUNT * 4);

  const geo = new THREE.BufferGeometry();
  const posBuf = new THREE.BufferAttribute(positions, 3);
  posBuf.setUsage(THREE.DynamicDrawUsage);
  const vapBuf = new THREE.BufferAttribute(vaporAttr, 4);
  vapBuf.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posBuf);
  geo.setAttribute('aVapor', vapBuf);

  const uniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uBreathGain: { value: 1.0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: BREATH_VERT_GLSL,
    fragmentShader: POINT_SPRITE_FRAG_GLSL,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  const rand = mulberry32(80801);
  const particles = Array.from({ length: BREATH_PARTICLE_COUNT }, (_, idx) => ({
    nostril: idx % 2 === 0 ? 1 : -1,
    life: 1.25 + 0.95 * rand(),
    phaseOffset: (idx / BREATH_PARTICLE_COUNT) * 0.42 + 0.08 * rand(),
    cycle: -1,
    origin: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    seed: rand(),
    radius: 0.008 + 0.012 * rand(),
    density: 0.14 + 0.18 * rand(),
  }));

  return {
    points,
    update(simTime, muzzleWorldPos, headForward, tigerRootZDelta, intensity) {
      uniforms.uBreathGain.value = intensity;
      // 1.8s respiratory cycle matching chest heartbeat/breath wave
      const breathPeriod = 1.8;

      for (let i = 0; i < BREATH_PARTICLE_COUNT; i++) {
        const p = particles[i];
        // ShiftExisting particle origins forward only by world drift? No: emitted breath lingers in world air!
        void tigerRootZDelta;

        const cycFloat = simTime / breathPeriod - p.phaseOffset;
        const cycIdx = Math.floor(cycFloat);
        const ageSec = (cycFloat - cycIdx) * breathPeriod;
        const normAge = Math.min(Math.max(ageSec / p.life, 0), 1);

        if (cycIdx !== p.cycle && cycFloat >= 0) {
          p.cycle = cycIdx;
          // Spawn from left/right nostril, angled forward-outward and downward
          p.origin.set(
            muzzleWorldPos.x + p.nostril * 0.022,
            muzzleWorldPos.y - 0.015,
            muzzleWorldPos.z + 0.025
          );
          const spread = 0.08 + 0.09 * ((p.seed * 17.3 + cycIdx * 0.37) % 1);
          p.vel.set(
            headForward.x * 0.24 + p.nostril * spread,
            -0.14 - 0.06 * p.seed,
            headForward.z * 0.28 + 0.08
          );
        }

        const drag = (1 - Math.exp(-2.2 * ageSec)) / 2.2;
        const curlX = 0.022 * ageSec * Math.sin(ageSec * 3.4 + p.seed * 12.0);
        const riseY = 0.045 * ageSec * ageSec; // warm breath slowly buoys upward as it cools
        const curlZ = 0.018 * ageSec * Math.cos(ageSec * 2.9 + p.seed * 9.0);

        positions[3 * i] = p.origin.x + p.vel.x * drag + curlX;
        positions[3 * i + 1] = Math.max(0.02, p.origin.y + p.vel.y * drag + riseY);
        positions[3 * i + 2] = p.origin.z + p.vel.z * drag + curlZ;

        vaporAttr[4 * i] = ageSec > p.life || cycFloat < 0 ? 1.0 : normAge;
        vaporAttr[4 * i + 1] = p.seed;
        vaporAttr[4 * i + 2] = p.radius;
        vaporAttr[4 * i + 3] = p.density;
      }

      posBuf.needsUpdate = true;
      vapBuf.needsUpdate = true;
    },
  };
}
