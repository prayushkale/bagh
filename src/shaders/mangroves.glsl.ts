import { COMMON_GLSL, WAKE_GLSL } from './common.glsl';

export const MAX_TREES_PER_SLOT = 14;
export const REED_CELL_SIZE = 0.048;
export const FIREFLY_COUNT = 460;
export const AIR_MOTE_COUNT = 3800;
export const FIREFLY_BOX_W = 6;
export const FIREFLY_BOX_L = 10;
export const FIREFLY_BOX_Z_OFFSET = 6;
export const MOTE_BOX_W = 8;
export const MOTE_BOX_L = 14;
export const MOTE_BOX_Z_OFFSET = -10.5;

export const MANGROVE_POINTS_VERT_GLSL = /* glsl */ `
  ${COMMON_GLSL}
  ${WAKE_GLSL}
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror, uWorldReveal;
  uniform float uBase[${MAX_TREES_PER_SLOT}];
  uniform float uKeep;
  uniform vec3 uHead;
  const float GAIN = 5.4;

  // aA: x=treeIdx, y=arcLen (or leaf clump rad), z=kind (0 bark/prop-root, 1 amber sap vein, 2 leaf; +3*sizeTier), w=seed
  attribute vec4 aA;
  attribute vec3 aN;
  varying vec3 vCol;
  varying float vBlur;

  void main() {
    vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
    p.y += uBase[int(aA.x)];
    float tier = floor(aA.z / 3.0 + 0.01);
    float kind = aA.z - 3.0 * tier;
    float s = aA.y;
    float rs = aA.w;
    float hr = float(wihash(uint(gl_VertexID) * 747796405u + 1u)) * (1.0 / 4294967296.0);
    bool isLeaf = kind > 1.5;
    bool isGold = kind > 0.5 && !isLeaf;

    if (isLeaf) {
      float ph = uTime * 0.62 + p.x * 0.45 + p.z * 0.32 + rs * 2.0;
      p += vec3(sin(ph), 0.38 * sin(ph * 1.3 + 1.0), cos(ph * 0.8)) * 0.022 * (0.3 + s / 0.16);
    }

    vec4 mv = viewMatrix * vec4(p, 1.0);
    float depth = -mv.z;
    gl_Position = projectionMatrix * mv;
    vec2 ndc = abs(gl_Position.xy) / max(gl_Position.w, 1e-4);

    if (depth < 0.25 || ndc.x > 1.04 || ndc.y > 1.04 || (uMirror > 0.5 && (p.y < 0.0 || tier > 1.5 || depth > 16.0))) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vCol = vec3(0.0);
      vBlur = 0.0;
      return;
    }

    // Screen-space head & foreground body clearance: attenuate all the way to 0.0 so HDR sap veins/bokeh never cover eyes or muzzle
    vec4 headClip = projectionMatrix * viewMatrix * vec4(uHead, 1.0);
    vec4 bodyClip = projectionMatrix * viewMatrix * vec4(uTiger, 1.0);
    float headClear = 1.0;
    if (headClip.w > 0.05 && gl_Position.w > 0.05) {
      vec2 aspectVec = vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0);
      vec2 dScreen = (gl_Position.xy / gl_Position.w - headClip.xy / headClip.w) * aspectVec;
      float radScreen = 0.24 * projectionMatrix[1][1] / max(headClip.w, 0.25);
      headClear = mix(0.0, 1.0, smoothstep(0.52 * radScreen, 1.24 * radScreen, length(dScreen)));

      // If this mangrove point sits strictly BETWEEN the camera and the tiger, clear the central sightline corridor to 0.0
      if (bodyClip.w > 0.05 && depth < bodyClip.w - 0.28) {
        vec2 dBody = (gl_Position.xy / gl_Position.w - bodyClip.xy / bodyClip.w) * aspectVec;
        float bodyRad = 0.36 * projectionMatrix[1][1] / max(bodyClip.w, 0.35);
        headClear *= mix(0.0, 1.0, smoothstep(0.45 * bodyRad, 1.18 * bodyRad, length(dBody)));
      }
    }

    vec3 n = normalize(mat3(modelMatrix) * aN);
    vec3 V = normalize(cameraPosition - p);
    vec3 toTiger = uTiger - p;
    vec3 dc = toTiger * vec3(1.0, 0.50, 1.0);
    float nearTiger = exp(-dot(dc, dc) / 3.4);
    float facingTiger = 0.38 + 0.62 * max(dot(n, normalize(toTiger + vec3(0.0, 1e-4, 0.0))), 0.0);
    float w = (dot(toTiger, toTiger) < 14.0 ? wake(p) : 0.14) * uWorldReveal;
    float saffronCast = 1.65 * nearTiger * facingTiger;

    float b;
    vec3 col;
    if (isLeaf) {
      float tw = 0.65 + 0.35 * sin(uTime * (0.55 + 1.2 * hr) + hr * 40.0);
      b = (0.34 + 0.58 * rs) * tw * (0.32 * uWorldReveal + 0.68 * w + 0.72 * saffronCast) * 1.20
        * (1.0 + 0.90 * smoothstep(2.4, 9.5, depth));
      vec3 darkMangrove = vec3(0.02, 0.17, 0.17);
      vec3 moonTeal = vec3(0.08, 0.48, 0.44);
      vec3 warmRim = vec3(0.98, 0.48, 0.12);
      col = mix(darkMangrove, moonTeal, 0.22 + hr * hr * 0.72);
      col = mix(col, warmRim, clamp(saffronCast * 0.62, 0.0, 0.80));
    } else {
      float rim1 = clamp(1.0 - abs(dot(n, V)), 0.0, 1.0);
      float rim = rim1 * rim1;
      float pulse = pow(max(0.5 + 0.5 * sin(s * 2.6 - uTime * (isGold ? 1.5 : 0.9) + rs * (isGold ? 0.0 : 1.2)), 1e-5), isGold ? 18.0 : 10.0);
      b = ((0.38 + 0.56 * rs * rs) * (0.78 + 1.65 * rim) * (0.34 * uWorldReveal + w + 1.15 * saffronCast)
        + pulse * (0.28 + 0.72 * w) * uWorldReveal) * 1.55;
      // Wet mangrove prop-root bark: rich emerald-teal near water, warm molten amber facing tiger!
      float lowWaterBounce = exp(-max(p.y, 0.0) / 0.52) * w;
      vec3 barkBase = mix(vec3(0.03, 0.18, 0.20), vec3(0.12, 0.52, 0.52), hr * rs);
      barkBase = mix(barkBase, vec3(0.18, 0.88, 0.82), clamp(lowWaterBounce * 0.68, 0.0, 0.74));
      col = mix(barkBase, vec3(0.98, 0.46, 0.11), clamp(saffronCast / max(0.35 + w + saffronCast, 1e-4), 0.0, 0.86));
      if (isGold) {
        col = vec3(1.0, 0.70, 0.24);
        b = (1.45 + 2.6 * pulse) * (0.38 * uWorldReveal + w + saffronCast) * (0.72 + 0.28 * sin(uTime * 1.9 + hr * 30.0));
      }
    }

    if (!isGold) b *= uKeep;
    b *= headClear;

    float dist = length(p - cameraPosition);
    float fg = fog(dist);
    col = mix(vec3(0.03, 0.26, 0.28), col, 0.42 + 0.58 * fg);
    b *= mix(1.0, 0.68 * exp(-max(p.y, 0.0) / 1.8), uMirror) * smoothstep(0.12, 0.36, depth);

    float px = (isLeaf ? 0.0044 : isGold ? 0.0046 : 0.0021)
             * (tier > 1.5 ? 2.3 : tier > 0.5 ? 1.4 : 1.0)
             * (0.7 + 0.6 * hr) * uProj / depth;
    float coc = uAperture * abs(1.0 - uFocus / depth);
    float sz = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(sz, 56.0);
    vBlur = clamp(coc / sz, 0.0, 1.0);
    vCol = clamp(col * b * GAIN * (px * px) / (sz * sz) * pow(max(fg, 1e-5), 0.6) * uFade, vec3(0.0), vec3(10.0));
  }
`;

export const MANGROVE_OCCLUDER_VERT_GLSL = /* glsl */ `
  uniform float uBase[${MAX_TREES_PER_SLOT}];
  uniform vec3 uTiger;
  uniform vec3 uHead;
  attribute float aTree;
  varying float vY;
  varying float vDepth;
  varying float vTigerDepth;
  varying vec2 vBodyDelta;
  varying vec2 vHeadDelta;
  void main() {
    vec4 p = modelMatrix * vec4(position, 1.0);
    p.y += uBase[int(aTree)];
    vY = p.y;
    vec4 mv = viewMatrix * p;
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;

    vec4 bodyClip = projectionMatrix * viewMatrix * vec4(uTiger, 1.0);
    vec4 headClip = projectionMatrix * viewMatrix * vec4(uHead, 1.0);
    vTigerDepth = bodyClip.w;
    vec2 aspectVec = vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0);
    vec2 ndc = gl_Position.xy / max(gl_Position.w, 1e-4);
    vBodyDelta = (ndc - bodyClip.xy / max(bodyClip.w, 1e-4)) * aspectVec;
    vHeadDelta = (ndc - headClip.xy / max(headClip.w, 1e-4)) * aspectVec;
  }
`;

export const MANGROVE_OCCLUDER_FRAG_GLSL = /* glsl */ `
  uniform float uMirror;
  varying float vY;
  varying float vDepth;
  varying float vTigerDepth;
  varying vec2 vBodyDelta;
  varying vec2 vHeadDelta;
  void main() {
    if ((uMirror > 0.5 && vY < 0.0) || vDepth < 0.92) discard;
    if (vTigerDepth > 0.2 && vDepth < vTigerDepth - 0.35) {
      if (length(vBodyDelta) < 0.34 || length(vHeadDelta) < 0.24) discard;
    }
    gl_FragColor = vec4(0.012, 0.026, 0.036, 1.0);
  }
`;

export const MARSH_REEDS_VERT_GLSL = /* glsl */ `
  ${COMMON_GLSL}
  ${WAKE_GLSL}
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror, uWorldReveal;
  uniform vec2 uGOrigin;
  uniform vec3 uHead;
  attribute vec3 aG; // cell offset (x, z), blade fraction k in [0..1]
  varying vec3 vCol;
  varying float vBlur;

  void main() {
    ivec2 cell = ivec2(uGOrigin + aG.xy);
    vec2 root = (vec2(cell) + 0.1 + 0.8 * vec2(wh2(cell, 81u), wh2(cell, 83u))) * ${REED_CELL_SIZE};
    float e = wShore(root);
    float k = aG.z;
    float pr = e < -0.02
      ? 0.0
      : mix(0.92, 0.18, smoothstep(0.05, 0.75, e))
        * smoothstep(0.30, 0.56, wnoise(root * 4.5) + 0.3 * (1.0 - smoothstep(0.0, 0.22, e)));
    float fade = smoothstep(3.8, 2.5, length(root - uTiger.xz));
    vec2 m = vec2(0.0);
    float h0 = 0.0;
    if (wh2(cell, 85u) < pr && fade > 0.0) h0 = wHeight(root, m, 1.0);
    if (wh2(cell, 85u) > pr * (1.0 - m.x) || fade <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vCol = vec3(0.0);
      vBlur = 0.0;
      return;
    }

    float hb = wh2(cell, 87u);
    float L = mix(0.08, 0.28, hb * hb) * mix(1.2, 0.55, smoothstep(0.06, 1.0, e));
    float ang = 6.2832 * wh2(cell, 89u);
    vec2 r = wRiver(root.y);
    vec2 lean = vec2(cos(ang), sin(ang)) * mix(0.10, 0.42, wh2(cell, 91u))
              + vec2(sign(r.x - root.x) * 0.36 * (1.0 - smoothstep(0.0, 0.25, e)), 0.0);
    float sway = 0.08 * sin(uTime * 1.05 + root.x * 2.4 + root.y * 1.8) + 0.03 * sin(uTime * 2.5 + hb * 20.0);
    vec2 bend = (lean + vec2(sway, 0.5 * sway)) * k * k * L;
    vec3 p = vec3(root.x + bend.x, h0 - 0.004 + L * k * (1.0 - 0.24 * k * dot(lean, lean)), root.y + bend.y);

    vec4 mv = viewMatrix * vec4(p, 1.0);
    float rawDepth = -mv.z;
    if (rawDepth < 0.25) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vCol = vec3(0.0);
      vBlur = 0.0;
      return;
    }
    gl_Position = projectionMatrix * mv;
    float depth = max(rawDepth, 0.25);

    // Keep tiger head silhouette clear
    vec4 headClip = projectionMatrix * viewMatrix * vec4(uHead, 1.0);
    float clear = 1.0;
    if (headClip.w > 0.05 && gl_Position.w > 0.05) {
      vec2 ds = (gl_Position.xy / gl_Position.w - headClip.xy / headClip.w)
              * vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0);
      float rs = 0.13 * projectionMatrix[1][1] / max(headClip.w, 0.25);
      clear = smoothstep(0.6 * rs, 1.1 * rs, length(ds));
    }

    fade *= smoothstep(0.08, 0.26, depth) * clear;
    float w = wake(p) * uWorldReveal;
    float tLit = tigerLight(p, vec3(0.0, 1.0, 0.0));
    float tip = smoothstep(0.75, 1.0, k);
    float b = (0.35 + 0.65 * k) * (1.0 + 1.45 * tip) * (0.25 * uWorldReveal + w + 2.6 * tLit) * fade
            * (0.65 + 0.35 * sin(uTime * 1.6 + hb * 40.0 + k * 3.0));
    b *= mix(1.0, exp(-max(p.y, 0.0) / 0.30), uMirror);

    float goldSeed = step(0.955, wh2(cell, 93u)) * tip;
    vec3 reedTeal = mix(vec3(0.02, 0.26, 0.24), vec3(0.18, 0.74, 0.68), k);
    vec3 col = mix(reedTeal, vec3(0.96, 0.48, 0.13), clamp(2.2 * tLit / max(0.2 + w + 2.2 * tLit, 1e-4), 0.0, 0.82));
    col = mix(col, vec3(1.0, 0.74, 0.28), goldSeed);

    float px = 0.0022 * (1.0 + 0.5 * tip + 0.5 * goldSeed) * uProj / depth;
    float coc = uAperture * abs(1.0 - uFocus / depth);
    float s = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(s, 40.0);
    vBlur = clamp(coc / s, 0.0, 1.0);
    vCol = col * b * 0.62 * (px * px) / (s * s) * fog(length(p - cameraPosition)) * uFade;
  }
`;

export const FIREFLIES_VERT_GLSL = /* glsl */ `
  ${COMMON_GLSL}
  ${WAKE_GLSL}
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror, uWorldReveal, uReducedMotion;
  uniform vec3 uHead;
  uniform vec3 uRoarOrigin;
  uniform float uRoarImpulse;
  uniform vec4 uPointerAttract; // xyz world target, w strength (0..1)
  attribute vec4 aS;
  attribute float aK;     // 0 humid air mote, 1 pale-cyan firefly, 2 warm-amber firefly
  attribute float aFlash;
  varying vec3 vCol;
  varying float vBlur;
  varying float vHalo;

  #define CULL_FLY { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vCol = vec3(0.0); vBlur = 0.0; vHalo = 0.0; return; }

  void main() {
    bool isFirefly = aK > 0.5;
    float t = uTime;
    float s1 = aS.x, s2 = aS.y, s3 = aS.z, s4 = aS.w;
    float h1 = fract(s1 * 7.31 + s4), h2 = fract(s2 * 5.17 + s3), h3 = fract(s3 * 3.73 + s1);
    vec2 sz = isFirefly ? vec2(${FIREFLY_BOX_W}.0, ${FIREFLY_BOX_L}.0) : vec2(${MOTE_BOX_W}.0, ${MOTE_BOX_L}.0);
    vec2 lo = vec2(-0.5 * sz.x, uTiger.z + (isFirefly ? -${FIREFLY_BOX_Z_OFFSET}.0 : ${MOTE_BOX_Z_OFFSET}));
    vec3 p = position;
    float edge = 1.0;

    if (!isFirefly) {
      vec2 off = 0.08 * vec2(sin(t * (0.28 + 0.38 * h1) + 6.28 * h2), cos(t * (0.24 + 0.36 * h2) + 6.28 * h3))
               + vec2(0.015, -0.010) * t;
      p.xz = lo + mod(vec2(s1, s2) * sz + off - lo, sz);
      p.y = mod(s3 * 2.2 + 0.018 * t, 2.2);
      edge = smoothstep(0.0, 0.18, p.y) * smoothstep(2.2, 1.65, p.y);
    }

    vec2 q = (p.xz - lo) / sz;
    edge *= smoothstep(0.0, 0.08, q.x) * smoothstep(1.0, 0.92, q.x)
          * smoothstep(0.0, 0.08, q.y) * smoothstep(1.0, 0.92, q.y);
    vec2 m;
    p.y += max(wHeight(p.xz, m, 0.0), 0.0);

    // Interactive magic: roar scatters fireflies & spores outward; hover cursor gently attracts nearby fireflies!
    if (uRoarImpulse > 0.001) {
      vec3 away = p - uRoarOrigin;
      float rd = length(away) + 0.08;
      p += normalize(away + vec3(0.0, 1e-5, 0.0)) * uRoarImpulse * (isFirefly ? 0.85 : 0.45) * exp(-rd / 3.4);
    }
    if (isFirefly && uPointerAttract.w > 0.01) {
      vec3 toPtr = uPointerAttract.xyz - p;
      float pd = length(toPtr) + 0.1;
      p += toPtr * (0.35 * uPointerAttract.w * exp(-pd / 2.6));
    }

    vec4 mv = viewMatrix * vec4(p, 1.0);
    float depth = -mv.z;
    if (depth < 0.25 || edge <= 0.0 || (uMirror > 0.5 && p.y < 0.0)) CULL_FLY
    gl_Position = projectionMatrix * mv;

    float w = max(wake(p) - 0.14, 0.0);
    float d = length(p - cameraPosition);
    vec3 col;
    float b;
    float size;

    // Screen-space head clearance so bright fireflies never sit right over the tiger's eyes
    vec4 headClip = projectionMatrix * viewMatrix * vec4(uHead, 1.0);
    float headClear = 1.0;
    if (headClip.w > 0.05 && gl_Position.w > 0.05) {
      vec2 ds = (gl_Position.xy / gl_Position.w - headClip.xy / headClip.w)
              * vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0);
      float rs = 0.16 * projectionMatrix[1][1] / max(headClip.w, 0.25);
      headClear = smoothstep(0.55 * rs, 1.05 * rs, length(ds));
    }

    if (isFirefly) {
      float isAmber = step(1.5, aK);
      col = mix(vec3(0.22, 0.98, 0.92), vec3(1.0, 0.76, 0.22), isAmber);
      b = (2.6 + 5.6 * aFlash) * (0.72 + 1.7 * w + 1.2 * uRoarImpulse) * (0.50 + 0.50 * uWorldReveal) * headClear;
      size = 0.0058 + 0.0055 * h2 * h2;
      b *= mix(1.0, 0.75 * exp(-p.y / 0.80), uMirror);
    } else {
      float tLit = tigerLight(p, normalize(cameraPosition - p));
      col = mix(vec3(0.20, 0.88, 0.86), vec3(1.0, 0.66, 0.20), clamp(tLit * 2.5, 0.0, 0.85));
      float glint = mix(
        pow(max(sin(t * (1.1 + 2.1 * h1) + 6.28 * h2), 1e-5), 18.0),
        0.14,
        uReducedMotion
      );
      b = (0.85 + 4.8 * glint) * (0.42 * uWorldReveal + 1.9 * w * uWorldReveal + 2.9 * tLit) * headClear;
      size = 0.0019 + 0.0018 * h1 * h1;
      b *= mix(1.0, exp(-p.y / 0.30), uMirror);
    }

    b *= edge * smoothstep(0.08, 0.32, depth);
    float px = max(size * uProj / depth, isFirefly ? 2.2 : 1.1);
    float coc = uAperture * abs(1.0 - uFocus / depth);
    float s = max(sqrt(px * px + coc * coc), 1.0);
    vBlur = clamp(coc / s, 0.0, 1.0);
    vHalo = isFirefly ? 1.0 - vBlur : 0.0;
    gl_PointSize = min(s * (1.0 + 3.8 * vHalo), 64.0);
    vCol = col * b * (px * px) / (s * s) * fog(isFirefly ? 0.45 * d : d) * uFade;
  }
`;

export const FIREFLIES_FRAG_GLSL = /* glsl */ `
  varying vec3 vCol;
  varying float vBlur;
  varying float vHalo;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    float k = 1.0 + 3.8 * vHalo;
    float q = r2 * k * k;
    float a = q > 1.0
      ? 0.0
      : mix(1.3 * (exp(-q * 7.0) + 0.7 * exp(-q * 25.0)), 1.0 - smoothstep(0.55, 1.0, sqrt(q)), vBlur);
    a += vHalo * 0.35 * exp(-r2 * 6.0) * (1.0 - r2);
    gl_FragColor = vec4(vCol * a, 1.0);
  }
`;
