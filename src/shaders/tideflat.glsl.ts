import { COMMON_GLSL, WAKE_GLSL } from './common.glsl';

export const MAX_WATER_RIPPLES = 28;
export const MAX_PUGMARKS = 20;
export const MAX_REAL_TOUCHDOWNS = 24;
export const PUGMARK_DECAY_SEC = 7.5;
export const REAL_WAKE_DECAY_SEC = 7.5;
export const MAX_SPLASH_SLOTS = 12;
export const SPLASH_SPARKS_PER_SLOT = 16;
export const RIVER_GLINT_CELL = 0.08;
export const RIVER_GLINT_ROWS = 280;
export const RIVER_GLINT_LANES = 12;

export const TIDEFLAT_WATER_VERT_GLSL = /* glsl */ `
  varying vec3 vW;
  varying float vDepth;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vec4 mv = viewMatrix * w;
    vDepth = max(-mv.z, 0.02);
    gl_Position = projectionMatrix * mv;
  }
`;

export const TIDEFLAT_WATER_FRAG_GLSL = /* glsl */ `
  ${COMMON_GLSL}
  uniform float uTime, uFocus, uAperture, uFade, uWorldReveal, uReducedMotion;
  uniform vec3 uTiger;
  uniform sampler2D uRefl;
  uniform mat4 uReflVP;
  uniform vec2 uReflPx;
  uniform vec4 uRip[${MAX_WATER_RIPPLES}];      // x, z, age, strength (paw + cursor ripples)
  uniform int uRipN;
  uniform vec4 uPrint[${MAX_PUGMARKS}];         // x, z, age, strength
  uniform int uPrintN;
  uniform vec4 uReal[${MAX_REAL_TOUCHDOWNS}];   // x, z, age, strength
  uniform int uRealN;
  varying vec3 vW;
  varying float vDepth;

  float hash2(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  /**
   * Procedural Bengal tiger pugmark (Panthera tigris, ~13 cm scale, +y = forward):
   * Broad trapezoidal plantar pad with bilobed leading edge, trilobed heel,
   * and 4 asymmetrical teardrop toe pads (< 1 inside pad).
   */
  float tigerPugmarkShape(vec2 l) {
    vec2 h = l - vec2(0.0, -0.20);
    float taper = 0.44 - 0.07 * smoothstep(-0.15, 0.30, h.y);
    float d = length(h / vec2(taper, 0.33));
    // Bilobed leading indent & trilobed posterior plantar margin
    float hx1 = h.x / 0.11;
    float hx2 = (abs(h.x) - 0.15) / 0.055;
    d += 0.24 * exp(-(hx1 * hx1)) * smoothstep(0.08, 0.28, h.y);
    d += 0.30 * exp(-(hx2 * hx2)) * smoothstep(-0.12, -0.32, h.y);
    // 4 asymmetrical feline toe pads (inner-to-outer)
    d = min(d, length((l - vec2(-0.44, 0.25)) / vec2(0.135, 0.175)));
    d = min(d, length((l - vec2(-0.16, 0.48)) / vec2(0.145, 0.185)));
    d = min(d, length((l - vec2(0.16, 0.49)) / vec2(0.145, 0.188)));
    d = min(d, length((l - vec2(0.45, 0.24)) / vec2(0.135, 0.172)));
    return d;
  }

  void main() {
    vec2 p = vW.xz;
    float cocPx = uAperture * abs(1.0 - uFocus / vDepth);

    // 1. Dual-ring tidal ripples & submerged paw-contact Noctiluca froth corona
    float ring = 0.0;
    float pawCorona = 0.0;
    vec2 disp = vec2(0.0);
    for (int i = 0; i < ${MAX_WATER_RIPPLES}; i++) {
      if (i >= uRipN) break;
      vec4 r = uRip[i];
      vec2 d = p - r.xy;
      float dist = length(d) + 1e-5;
      float age = r.z;
      float R = 0.055 + 0.34 * age - 0.028 * age * age;
      float life = exp(-age * 1.35) * smoothstep(0.0, 0.05, age) * r.w;
      for (int k = 0; k < 2; k++) {
        float rk = R - float(k) * 0.052;
        if (rk <= 0.0) continue;
        float wdt = 0.0048 + 0.0042 * age;
        float drk = (dist - rk) / max(wdt, 1e-4);
        ring += exp(-(drk * drk)) * life * (1.0 - 0.30 * float(k));
      }
      // Turbulent electric Noctiluca splash froth ring hugging each submerged paw strike
      float frothNoise = wnoise(p * 34.0 + vec2(age * 2.2, -age * 1.8));
      float frothBand = smoothstep(0.24, 0.045, dist) * smoothstep(0.02, 0.075, dist + 0.03 * frothNoise);
      pawCorona += frothBand * (0.45 + 0.95 * smoothstep(0.32, 0.78, frothNoise)) * exp(-age * 1.65) * r.w;
      float drr = (dist - R) / 0.13;
      disp += (d / dist) * sin((dist - R) * 48.0) * exp(-(drr * drr)) * 0.008 * life;
    }

    // 2. Noctiluca marine plankton field awakened by paw mass & wake
    float real = 0.0;
    float front = 0.0;
    float wob = 0.07 * sin(p.x * 5.2 + 1.8 * sin(p.y * 4.4)) * sin(p.y * 6.5 + 1.4 * sin(p.x * 3.8) + uTime * 0.22)
              + 0.025 * (hash2(floor(p * 18.0)) - 0.5);
    for (int i = 0; i < ${MAX_REAL_TOUCHDOWNS}; i++) {
      if (i >= uRealN) break;
      vec4 r = uReal[i];
      vec2 d = p - r.xy;
      float dist = length(d) + 1e-5;
      float age = r.z;
      float R = 0.04 + (0.38 + 0.42 * r.w) * (1.0 - exp(-age * 1.35));
      float fade = 1.0 - smoothstep(0.35, 1.0, age / ${REAL_WAKE_DECAY_SEC.toFixed(1)});
      real = max(real, smoothstep(R, R * 0.38, dist + wob) * fade);
      float drw = (dist + wob - R) / (0.04 + 0.12 * R);
      float f = exp(-(drw * drw)) * exp(-age * 0.85);
      front += f;
      disp += (d / dist) * f * 0.015;
    }
    real = min(real, 1.0);
    front = min(front, 1.0);
    vec2 q = p + disp;

    // Fine Noctiluca plankton specks scattered across the dark tidal sheet
    vec2 cell = vec2(0.018);
    vec2 g = q / cell;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = hash2(id);
    float h2 = hash2(id + 17.3);
    f -= (vec2(h2, hash2(id + 5.9)) - 0.5) * 0.80;
    vec2 fw = fwidth(g);
    float blur = 0.25 * cocPx * max(fw.x, fw.y);
    float rad = 0.075 + 0.045 * h;
    float soft = max(max(fw.x, fw.y) * 0.75, blur);
    float dl = length(f);
    float dots = smoothstep(rad + soft, rad - soft * 0.3, dl) * (rad * rad) / max(rad * rad, soft * soft * 0.6);
    float mean = 3.14159 * rad * rad;
    float far = smoothstep(0.25, 0.90, max(fw.x, fw.y));
    dots = mix(dots, mean, far);
    float twinkle = mix(0.55 + 0.45 * sin(uTime * (0.9 + 2.1 * h2) + h * 30.0), 0.78, uReducedMotion);
    dots *= (0.35 + 0.95 * h * h) * twinkle * mix(step(0.52, h2), 0.45, far);
    dots *= mix(0.08 * uWorldReveal, 1.0 + 0.95 * front, smoothstep(h * 0.82, h * 0.82 + 0.16, real));

    float dc = length(p - uTiger.xz);
    float pool = (0.18 + 0.82 * uWorldReveal) + 1.25 * exp(-dc * dc / 0.85);
    float camDist = length(p - cameraPosition.xz);
    float speckBri = dots * mix(0.95, 0.52, real) * pool * smoothstep(14.0, 1.8, camDist);

    // Rare surface bioluminescent micro-glints
    vec2 gg = p / 0.032;
    vec2 gid = floor(gg);
    float gh = hash2(gid + 3.7);
    float gpw = max(fwidth(gg).x, fwidth(gg).y);
    vec2 gfp = fract(gg) - 0.5 - (vec2(gh, hash2(gid + 9.1)) - 0.5) * 0.6;
    float glint = step(0.945, gh)
      * exp(-dot(gfp, gfp) / max(0.006, gpw * gpw * 0.25))
      * mix(pow(max(sin(uTime * (0.6 + 1.5 * gh) + gh * 90.0), 1e-5), 8.0), 0.15, uReducedMotion)
      * smoothstep(1.4, 0.25, gpw);

    float shoreE = wShore(p);
    float bankSeam = exp(-max(-shoreE, 0.0) / 0.055) * (0.5 + 0.5 * wnoise(p * 9.0 + uTime * 0.18)) * uWorldReveal;

    vec3 noctilucaCyan = vec3(0.18, 0.98, 0.94);
    vec3 electricIce = vec3(0.76, 1.0, 0.99);
    vec3 warmEmber = vec3(1.0, 0.68, 0.22);

    // Swirling bioluminescent turbulent wake filaments (inspired by glsl-studies/26-bioluminescent-wake)
    float wakeSwirl = real * smoothstep(0.32, 0.82, wnoise(q * 7.5 + vec2(uTime * 0.42, -uTime * 0.58)));
    // Subsurface darting silver-cyan bioluminescent creek fish / plankton shoal streaks
    float shoalD = abs(p.x) - (0.36 + 0.14 * sin(p.y * 1.4 + uTime * 0.5));
    float shoalWave = sin(p.y * 2.8 - uTime * 2.1 + sin(p.x * 4.5) * 1.4)
                    * exp(-(shoalD * shoalD) / 0.018);
    float shoalGlow = smoothstep(0.76, 0.99, shoalWave) * smoothstep(0.02, -0.18, shoreE) * smoothstep(10.0, 1.6, camDist) * uWorldReveal;

    vec3 col = noctilucaCyan * (speckBri * 0.68 + wakeSwirl * 0.44)
             + electricIce * ring * 0.68
             + mix(noctilucaCyan, electricIce, 0.52) * min(pawCorona, 2.1) * 0.95
             + mix(electricIce, warmEmber, step(0.975, gh)) * glint * (0.35 + pool) * 0.56
             + noctilucaCyan * bankSeam * 0.085 * pool
             + mix(noctilucaCyan, electricIce, 0.6) * shoalGlow * 0.34;
    col *= exp(-length(vW - cameraPosition) / 14.5);

    // 3. Stippled 13 cm Bengal Tiger Pugmarks flashing cold cyan & dissolving speck-by-speck over 7.5s
    float prints = 0.0;
    float qw = max(fwidth(q).x, fwidth(q).y);
    for (int i = 0; i < ${MAX_PUGMARKS}; i++) {
      if (i >= uPrintN) break;
      vec4 r = uPrint[i];
      float sz = 0.072 * (0.88 + 0.14 * r.w);
      vec2 l = (q - r.xy) / sz;
      if (dot(l, l) > 1.15) continue;
      float normAge = r.z / ${PUGMARK_DECAY_SEC.toFixed(1)};
      float mask = smoothstep(1.0, 0.84, tigerPugmarkShape(l));
      if (mask <= 0.001) continue;
      vec2 pg = l / 0.062;
      vec2 pf = fract(pg) - 0.5;
      vec2 pid = floor(pg);
      float ph = hash2(pid + r.xy * 997.0);
      pf += (vec2(ph, hash2(pid + 7.1)) - 0.5) * 0.36;
      float pw = qw / (sz * 0.062);
      float ps = max(pw * 0.75, 0.25 * cocPx * pw);
      float pr = 0.21;
      float dotp = smoothstep(pr + ps, pr - ps * 0.3, length(pf)) * (pr * pr) / max(pr * pr, ps * ps * 0.6);
      dotp = mix(dotp, 0.14, smoothstep(0.25, 0.90, pw));
      float keep = smoothstep(0.0, 0.12, ph - normAge * 1.08);
      float flash = 1.0 + 3.8 * exp(-r.z * 2.6);
      prints += mask * (dotp * keep * flash + 0.09 * max(1.0 - normAge, 0.0)) * smoothstep(0.0, 0.03, r.z) * (0.75 + 0.25 * r.w);
    }
    col += mix(noctilucaCyan, electricIce, 0.48) * prints * 1.32;

    // 4. Anisotropic Planar Water Reflection distorted by tidal swell & paw ripples
    vec2 swell = vec2(
      wnoise(p * vec2(3.6, 1.6) + vec2(0.0, uTime * 0.26)),
      wnoise(p * vec2(3.0, 1.4) - vec2(uTime * 0.15, uTime * 0.21) + 17.0)
    ) - 0.5;
    vec2 rp = p + disp * 3.4 + swell * 0.018;
    vec4 rc = uReflVP * vec4(rp.x, 0.0, rp.y, 1.0);
    vec3 V = normalize(cameraPosition - vW + vec3(0.0, 1e-5, 0.0));
    float fres1 = clamp(1.0 - abs(V.y), 0.0, 1.0);
    float fres2 = fres1 * fres1;
    float fres = 0.28 + 0.72 * fres2 * fres2;

    // Rich glossy estuarine horizon sheen (deep emerald-teal so glowing cyan ripples & tiger reflection pop!)
    col += vec3(0.008, 0.036, 0.048) * (0.28 + exp(-max(V.y, 0.0) * 4.5)) * fres
         * (0.72 + 0.56 * wnoise(p * vec2(1.2, 6.0) + vec2(0.0, uTime * 0.14))) * (0.55 + 0.45 * uWorldReveal);

    if (rc.w > 0.0) {
      vec2 ruv = rc.xy / rc.w * 0.5 + 0.5;
      vec2 o = uReflPx;
      if (ruv.x > 0.001 && ruv.x < 0.999 && ruv.y > 0.001 && ruv.y < 0.999) {
        vec3 refl = 0.24 * texture2D(uRefl, ruv).rgb;
        refl += 0.14 * (texture2D(uRefl, ruv + vec2(o.x, 2.0 * o.y)).rgb + texture2D(uRefl, ruv - vec2(o.x, 2.0 * o.y)).rgb);
        refl += 0.10 * (texture2D(uRefl, ruv + vec2(-o.x, 4.5 * o.y)).rgb + texture2D(uRefl, ruv - vec2(-o.x, 4.5 * o.y)).rgb);
        refl += 0.07 * (texture2D(uRefl, ruv + vec2(0.0, 8.0 * o.y)).rgb + texture2D(uRefl, ruv - vec2(0.0, 8.0 * o.y)).rgb);
        refl += 0.07 * (texture2D(uRefl, ruv + vec2(2.0 * o.x, 0.0)).rgb + texture2D(uRefl, ruv - vec2(2.0 * o.x, 0.0)).rgb);
        // Clamp sky glare in reflection so the glowing orange tiger & turquoise wake stay razor-vivid on glossy dark water!
        refl = min(refl, vec3(1.10));
        col += refl * fres * 1.12;
      }
    }

    col *= smoothstep(85.0, 48.0, camDist) * uFade;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export const MUDBANK_GROUND_VERT_GLSL = /* glsl */ `
  ${COMMON_GLSL}
  uniform vec2 uOrigin;
  varying vec3 vW;
  varying vec3 vN;
  varying vec2 vM;
  varying float vDepth;

  void main() {
    vec2 p = position.xz + uOrigin;
    vec2 m, m2;
    float cell = position.y;
    float detail = smoothstep(0.04, 0.014, cell);
    float e = max(0.6 * cell, 0.005);
    float h = wHeight(p, m, detail);
    vN = normalize(vec3(
      h - wHeight(p + vec2(e, 0.0), m2, detail),
      e,
      h - wHeight(p + vec2(0.0, e), m2, detail)
    ));
    vM = m;
    vW = vec3(p.x, h, p.y);
    vec4 mv = viewMatrix * vec4(vW, 1.0);
    vDepth = max(-mv.z, 0.02);
    gl_Position = projectionMatrix * mv;
  }
`;

export const MUDBANK_GROUND_FRAG_GLSL = /* glsl */ `
  ${COMMON_GLSL}
  ${WAKE_GLSL}
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror, uWorldReveal;
  varying vec3 vW;
  varying vec3 vN;
  varying vec2 vM;
  varying float vDepth;

  float mudDots(vec3 p, vec3 n, float cs, float rmin, float rmax, float pw, float coc, uint seed, out float hr) {
    vec2 g = p.xz / cs;
    ivec2 id = ivec2(floor(g));
    vec2 d2 = (fract(g) - 0.2 - 0.6 * vec2(wh2(id, seed), wh2(id, seed + 1u))) * cs;
    vec3 d = vec3(d2.x, -(n.x * d2.x + n.z * d2.y) / max(n.y, 0.35), d2.y);
    hr = wh2(id, seed + 3u);
    float r = cs * mix(rmin, rmax, hr * hr);
    float rpx = r / pw;
    float s = max(sqrt(rpx * rpx + coc * coc), 0.7);
    float dpx = length(d) / pw;
    float v = exp(-2.0 * dpx * dpx / (s * s)) * (rpx * rpx) / (s * s) * step(wh2(id, seed + 5u), 0.6);
    float mean = 0.6 * 1.57 * (rmin * rmin + rmax * rmax) * 0.5;
    vec2 fv = fwidth(g);
    float fw = max(fv.x, fv.y);
    return mix(v, mean, smoothstep(0.25, 0.70, max(fw, 0.5 * s * pw / cs)));
  }

  void main() {
    if (uMirror > 0.5 && vW.y < 0.0) discard;
    vec3 n = normalize(vN);
    vec3 V = normalize(cameraPosition - vW);
    float pw = vDepth / uProj;
    float coc = uAperture * abs(1.0 - uFocus / vDepth);
    float hardClay = vM.x;
    float nv = max(dot(n, V), 0.0);

    float hr, hr2, hk;
    float silt = mudDots(vW, n, 0.011, 0.14, 0.30, pw, coc, 1u, hr);
    float fine = mudDots(vW + 0.37, n, 0.006, 0.12, 0.22, pw, coc, 9u, hr2);
    float org = smoothstep(0.30, 0.75, 0.65 * wnoise(vW.xz * 6.5 + vW.y * 4.0) + 0.35 * wnoise(vW.xz * 24.0));
    float tw = 0.65 + 0.35 * sin(uTime * (0.6 + 1.4 * hr) + hr * 50.0);
    float b = (silt * (0.25 + 1.35 * org) * tw + fine * 0.35) * (1.0 - hardClay);

    float rk = mudDots(vW, n, 0.016, 0.10, 0.22, pw, coc, 17u, hk);
    float nv1 = clamp(1.0 - nv, 0.0, 1.0);
    float wetRim = (nv1 * nv1 * nv1) * (0.3 + 0.7 * smoothstep(0.35, 0.75, wnoise(vW.xz * 32.0 + vW.y * 20.0)));
    b += hardClay * (rk * 0.55 + 0.28 * smoothstep(0.2, 1.0, vM.y) * wetRim);
    b *= (1.0 + 2.3 * wetRim) * (1.0 + 1.5 * vM.y * (1.0 - hardClay));

    float w = wake(vW);
    float tLit = tigerLight(vW, n);
    b *= (0.42 * uWorldReveal + 1.15 * w * uWorldReveal + 3.4 * tLit);

    // Dual-polarity mudflat lighting: vivid warm saffron glow near tiger flanks, luminous estuarine teal-emerald in wake/moonlight
    vec3 coolMud = mix(vec3(0.03, 0.19, 0.22), vec3(0.14, 0.68, 0.68), smoothstep(0.02, 0.60, min(b, 1.3)));
    vec3 warmSaffronCast = vec3(1.0, 0.52, 0.14);
    float warmShare = clamp(2.4 * tLit / max(0.15 + w + 2.4 * tLit, 1e-4), 0.0, 0.88);
    vec3 col = mix(coolMud, warmSaffronCast, warmShare);

    float emberFleck = step(0.990, hr) * (1.0 - hardClay) * silt;
    vec3 c = col * b + vec3(1.0, 0.76, 0.28) * emberFleck * 0.78 * (w + 2.4 * tLit) * uWorldReveal;

    // Bioluminescent Noctiluca shoreline meniscus where wet mud meets water (y = 0)
    float y = vW.y;
    float fy = max(fwidth(y), 1e-5);
    float ym = y / max(0.0025, 1.5 * fy);
    c += vec3(0.24, 0.98, 0.92)
       * exp(-(ym * ym))
       * 0.30 * (0.55 + w)
       * smoothstep(0.32, 0.75, wnoise(vW.xz * 16.0 + vec2(0.0, uTime * 0.18)))
       * uWorldReveal;

    if (y < 0.0) {
      c *= vec3(0.28, 0.82, 0.94) * 0.56 * exp(y / 0.018);
    }

    c *= 2.35 * fog(length(vW - cameraPosition)) * uFade;
    gl_FragColor = vec4(c, 1.0);
  }
`;

export const SPLASH_SPARKS_VERT_GLSL = /* glsl */ `
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror;
  uniform vec4 uTd[${MAX_SPLASH_SLOTS}]; // x, z, age, strength
  uniform int uTdN;
  attribute vec2 aK; // slot index, droplet index
  varying vec3 vCol;
  varying float vBlur;

  float hash3(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vCol = vec3(0.0);
    vBlur = 0.0;

    int j = int(aK.x);
    if (j >= uTdN) return;
    vec4 e = uTd[j];
    vec3 sd = vec3(e.xy * 500.0, aK.y * 7.13);
    float h1 = hash3(sd), h2 = hash3(sd + 1.7), h3 = hash3(sd + 3.1);
    float h4 = hash3(sd + 5.3), h5 = hash3(sd + 7.9), h6 = hash3(sd + 9.4);
    float age = e.z;
    float life = 0.75 + 0.65 * h4;
    float a = age / life;
    if (a >= 1.0 || h5 > 0.72 * e.w) return;

    // Meter-scale crown splash droplets kicked outward from 14 cm Bengal tiger paw
    float ang = 6.2832 * h1;
    float vh = 0.18 + 0.24 * h2;
    float vy = 0.28 + 0.34 * h3;
    float G = 1.95;
    float drag = 2.1;
    vec2 xz = e.xy + vec2(cos(ang), sin(ang)) * (0.065 + vh * (1.0 - exp(-drag * age)) / drag);
    float t1 = 2.0 * vy / G;
    float b2 = age - t1;
    float y = age < t1
      ? vy * age - 0.5 * G * age * age
      : max(0.24 * vy * b2 - 0.5 * G * b2 * b2, 0.0);

    vec4 wp = vec4(xz.x, 0.004 + y, xz.y, 1.0);
    vec4 mv = viewMatrix * wp;
    float rawDepth = -mv.z;
    if (rawDepth < 0.25) return;
    gl_Position = projectionMatrix * mv;
    float depth = max(rawDepth, 0.25);

    float flicker = 0.86 + 0.14 * sin(uTime * (5.0 + 4.0 * h6) + h6 * 40.0);
    float bri = e.w * (1.85 + 2.1 * h6 * h6 * h6) * smoothstep(0.0, 0.03, age) * pow(max(1.0 - a, 1e-5), 1.35) * flicker;
    bri *= mix(1.0, exp(-y / 0.35), uMirror);

    // Cold electric silver-cyan Noctiluca bioluminescence
    vec3 col = mix(vec3(0.24, 0.92, 0.86), vec3(0.84, 1.0, 0.98), exp(-age * 2.4));
    float px = (0.0045 + 0.0045 * h2) * (1.0 - 0.4 * a) * uProj / depth;
    float coc = uAperture * abs(1.0 - uFocus / depth);
    float s = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(s, 48.0);
    vBlur = clamp(coc / s, 0.0, 1.0);
    vCol = col * bri * (px * px) / (s * s) * uFade;
  }
`;

export const RIVER_GLINTS_VERT_GLSL = /* glsl */ `
  ${COMMON_GLSL}
  ${WAKE_GLSL}
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror, uLZ, uWorldReveal, uReducedMotion;
  attribute vec2 aL;
  varying vec3 vCol;
  varying float vBlur;

  void main() {
    ivec2 cell = ivec2(int(uLZ + aL.x), int(aL.y));
    float hg = wh2(cell, 105u);
    float z = (float(cell.x) + wh2(cell, 101u)) * ${RIVER_GLINT_CELL};
    vec2 r = wRiver(z);
    vec3 p = vec3(
      r.x + ((aL.y + wh2(cell, 103u)) / ${RIVER_GLINT_LANES}.0 * 2.0 - 1.0) * r.y,
      0.001,
      z
    );
    float flash = mix(
      pow(max(sin(uTime * (0.4 + 1.1 * hg) + hg * 80.0), 1e-5), 10.0),
      0.22 * step(0.88, hg),
      uReducedMotion
    );
    if (uMirror > 0.5 || flash < 0.01 || wShore(p.xz) > -0.03) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vCol = vec3(0.0);
      vBlur = 0.0;
      return;
    }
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
    vec3 V = normalize(cameraPosition - p + vec3(0.0, 1e-5, 0.0));
    float vf1 = clamp(1.0 - max(V.y, 0.0), 0.0, 1.0);
    float vf2 = vf1 * vf1;
    float b = flash * (0.3 + 0.7 * vf2 * vf2) * (0.35 * uWorldReveal + wake(p)) * smoothstep(0.25, 0.45, depth);
    vec3 col = mix(vec3(0.28, 0.94, 0.88), vec3(1.0, 0.68, 0.24), step(0.91, wh2(cell, 107u)));
    float px = 0.0042 * uProj / depth;
    float coc = uAperture * abs(1.0 - uFocus / depth);
    float s = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(s, 40.0);
    vBlur = clamp(coc / s, 0.0, 1.0);
    vCol = col * b * 1.9 * (px * px) / (s * s) * fog(length(p - cameraPosition)) * uFade;
  }
`;
