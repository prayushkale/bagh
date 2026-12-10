export const MIST_STEPS = 56;
export const MIST_CAPSULE_COUNT = 9;
export const MIST_MAX_FOOTSTEPS = 12;
export const MIST_SPHERE_RADIUS = 2.65;
export const WAKE_EMBER_COUNT = 140;

export const FULLSCREEN_QUAD_VERT_GLSL = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const MIST_RAYMARCH_FRAG_GLSL = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 uProjInv, uCamWorld;
  uniform vec3 uCamPos, uCenter;
  uniform float uTime, uTigerZ, uFrame, uWorldReveal;
  uniform vec4 uCapA[${MIST_CAPSULE_COUNT}], uCapB[${MIST_CAPSULE_COUNT}]; // ends, radius (A.w), glow (B.w)
  uniform vec4 uTd[${MIST_MAX_FOOTSTEPS}];                                 // footsteps: x, z, age, strength
  uniform int uTdN;
  varying vec2 vUv;

  float hash3(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z
    );
  }

  float segDist(vec3 p, vec3 a, vec3 b, out vec3 n) {
    vec3 pa = p - a, ba = b - a;
    vec3 d = pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    float l = length(d) + 1e-5;
    n = d / l;
    return l;
  }

  mat2 rot2(float a) {
    float c = cos(a), s = sin(a);
    return mat2(c, s, -s, c);
  }

  vec3 sampleMist(vec3 p) {
    // 1. 9 live Bengal tiger bone capsules: distance, outward normal, and warm saffron pelt light
    float dmin = 1e3;
    float peltLit = 0.0;
    vec3 nmin = vec3(0.0, 1.0, 0.0);
    vec3 n;
    for (int i = 0; i < ${MIST_CAPSULE_COUNT}; i++) {
      float d = max(segDist(p, uCapA[i].xyz, uCapB[i].xyz, n) - uCapA[i].w, 0.0);
      peltLit += uCapB[i].w * exp(-d / 0.28) / (1.0 + d * d / 0.022);
      if (d < dmin) {
        dmin = d;
        nmin = n;
      }
    }
    peltLit *= (0.25 + 0.75 * uWorldReveal);

    // 2. Expanding Noctiluca cyan footstep light-shells pushing humid tidal mist outward
    vec3 q = p;
    float stepWave = 0.0;
    for (int i = 0; i < ${MIST_MAX_FOOTSTEPS}; i++) {
      if (i >= uTdN) break;
      vec4 e = uTd[i];
      vec3 d = p - vec3(e.x, 0.0, e.y);
      float l = length(d) + 1e-5;
      float age = e.z;
      float R = 0.65 * age - 0.045 * age * age;
      float w = 0.025 + 0.045 * age;
      float f = exp(-pow((l - R) / w, 2.0)) * e.w * exp(-age * 1.25) * smoothstep(0.0, 0.08, age);
      stepWave += f;
      q -= (d / l) * 0.055 * f;
    }

    if (peltLit + stepWave * 2.2 < 0.004) return vec3(0.0);

    // 250 kg torso shoulders low fog aside
    q -= nmin * 0.11 * exp(-dmin / 0.12);

    // Counter-rotating Karman wake vortices rolling behind the tiger's hips (uTigerZ)
    float wa = (uTigerZ - p.z) / 0.55;
    float turb = 0.0;
    if (wa > 0.0) {
      turb = (1.0 - exp(-wa / 0.75)) * exp(-wa / 5.2);
      for (int s = -1; s <= 1; s += 2) {
        vec2 vortexCenter = vec2(float(s) * (0.13 + 0.038 * wa), 0.36 - 0.022 * wa);
        vec2 r = q.xy - vortexCenter;
        float sg = 0.11 + 0.045 * wa;
        q.xy = vortexCenter + rot2(float(s) * 3.8 * turb * exp(-dot(r, r) / (sg * sg))) * r;
      }
    }

    // Layered Sundarbans tidal mist veils pooled low over black water
    vec3 r = q * 4.2 + vec3(uTime * 0.05, 0.0, -uTime * 0.035);
    r.xz += (vec2(
      noise3(q * 1.1 + vec3(0.0, uTime * 0.04, 0.0)),
      noise3(q * 1.1 + vec3(5.2, 1.3, uTime * 0.035))
    ) - 0.5) * 3.6;

    float f = 0.55 * noise3(r) + 0.30 * noise3(r * 2.03 + 7.1) + 0.15 * noise3(r * 4.1 + 3.3);
    f += turb * 0.35 * (noise3(r * 3.7 + 1.9) - 0.5);
    float veil = smoothstep(0.76, 0.97, 1.0 - abs(f - 0.5) * 3.0);
    float gaps = smoothstep(0.34, 0.70, noise3(q * 1.4 + vec3(11.0, 0.0, uTime * 0.02)));
    float dens = veil * gaps * exp(-max(p.y, 0.0) / 0.44) * (0.76 + 0.24 * sin(p.y * 24.0 + f * 8.0));
    dens *= smoothstep(0.012, 0.085, dmin);

    // Dual-polarity mist scattering: warm saffron pelt glow above + cold cyan Noctiluca shell below!
    vec3 saffronScatter = vec3(0.95, 0.42, 0.09) * peltLit * 0.85;
    vec3 cyanScatter = vec3(0.26, 0.92, 0.86) * stepWave * 1.35;
    return dens * (saffronScatter + cyanScatter);
  }

  void main() {
    float z = texture2D(tDepth, vUv).x;
    vec4 v = uProjInv * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
    v /= v.w;
    vec3 hit = (uCamWorld * vec4(v.xyz, 1.0)).xyz;
    vec3 rd = normalize(hit - uCamPos);

    vec3 oc = uCamPos - uCenter;
    float b = dot(oc, rd);
    float h = b * b - dot(oc, oc) + ${(MIST_SPHERE_RADIUS * MIST_SPHERE_RADIUS).toFixed(3)};
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    if (h <= 0.0) return;
    h = sqrt(h);

    float t0 = max(-b - h, 0.0);
    float t1 = min(-b + h, z < 0.9999 ? length(hit - uCamPos) : 1e4);
    if (rd.y < -1e-5 && uCamPos.y > 0.0) {
      t1 = min(t1, -uCamPos.y / rd.y);
    }
    if (t1 <= t0) return;

    float dt = (t1 - t0) / ${MIST_STEPS}.0;
    // Interleaved gradient noise temporal jitter
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uFrame * 0.618034);
    vec3 accum = vec3(0.0);
    for (int i = 0; i < ${MIST_STEPS}; i++) {
      accum += sampleMist(uCamPos + rd * (t0 + (float(i) + jitter) * dt));
    }
    gl_FragColor.rgb = accum * dt;
  }
`;

export const MIST_COMPOSITE_FRAG_GLSL = /* glsl */ `
  uniform sampler2D tDiffuse, tMist, tDepth;
  uniform vec2 uTexel;
  uniform mat4 uProjInv, uCamWorld;
  uniform vec3 uCamPos;
  uniform float uTime, uWorldReveal;
  varying vec2 vUv;

  void main() {
    vec2 a = uTexel * vec2(0.75, 0.25);
    vec2 b = uTexel * vec2(-0.25, 0.75);
    vec3 mistRgb = (
      texture2D(tMist, vUv + a).rgb +
      texture2D(tMist, vUv - a).rgb +
      texture2D(tMist, vUv + b).rgb +
      texture2D(tMist, vUv - b).rgb
    ) * 0.25;

    vec3 col = texture2D(tDiffuse, vUv).rgb + mistRgb;

    float z = texture2D(tDepth, vUv).x;
    vec4 v = uProjInv * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
    v /= v.w;
    vec3 hit = (uCamWorld * vec4(v.xyz, 1.0)).xyz;
    vec3 rd = normalize(hit - uCamPos);
    float dist = z < 0.9999 ? length(hit - uCamPos) : 1e3;
    float haze = 1.0 - exp(-dist / 14.0);
    float lowHorizon = exp(-max(rd.y, 0.0) * 5.2);
    float drift = 0.75 + 0.25 * sin(rd.x * 6.5 + uTime * 0.05) * sin(rd.y * 10.0 - uTime * 0.03 + rd.x * 3.0);
    col += vec3(0.004, 0.015, 0.020) * haze * (0.22 + lowHorizon) * drift * uWorldReveal;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export const WAKE_EMBERS_VERT_GLSL = /* glsl */ `
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror, uOn, uReducedMotion;
  attribute vec4 aEmb; // age [0..1], seed, size (m), heat
  varying vec3 vCol;
  varying float vBlur;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = max(-mv.z, 0.02);
    float a = aEmb.x;
    float life = smoothstep(0.0, 0.07, a) * pow(max(1.0 - a, 0.0), 1.6);
    float flicker = mix(0.65 + 0.35 * sin(uTime * (6.5 + 8.5 * aEmb.y) + aEmb.y * 40.0), 0.85, uReducedMotion);
    // Born white-amber off the saffron pelt, cooling into deep burnt ember
    vec3 col = mix(vec3(0.92, 0.36, 0.06), vec3(1.0, 0.92, 0.74), exp(-a * 6.0));
    float b = life * flicker * aEmb.w * uOn;
    b *= mix(1.0, exp(-max(position.y, 0.0) / 0.45), uMirror);
    float px = aEmb.z * (1.0 - 0.48 * a) * uProj / depth;
    float coc = uAperture * abs(1.0 - uFocus / depth);
    float s = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(s, 48.0);
    vBlur = clamp(coc / s, 0.0, 1.0);
    vCol = col * b * (px * px) / (s * s) * uFade;
  }
`;

export const FINAL_GRADE_FRAG_GLSL = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uTime, uFade, uReducedMotion;
  uniform vec2 uRes;
  varying vec2 vUv;

  float hash2(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec2 dc = vUv - 0.5;
    vec2 fringe = dc * 0.0016;
    vec3 col = vec3(
      texture2D(tDiffuse, vUv - fringe).r,
      texture2D(tDiffuse, vUv).g,
      texture2D(tDiffuse, vUv + fringe).b
    );
    float vig = smoothstep(0.88, 0.22, length(dc * vec2(1.0, 0.82)));
    // Crisp obsidian black-point clamp keeps background water/sky velvety ink-dark
    col = max(col - 0.035, 0.0) / 0.965;
    col *= mix(0.48, 1.0, vig) * uFade;
    float grainTime = fract(uTime * 7.13) * (1.0 - uReducedMotion);
    col += (hash2(vUv * uRes + grainTime * 500.0) - 0.5) * 0.018;
    gl_FragColor = vec4(col, 1.0);
  }
`;
