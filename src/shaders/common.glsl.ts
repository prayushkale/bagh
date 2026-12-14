import { HASH_OFFSET, MAX_WAKE_STEPS, MUD_CELL_SIZE } from '../engine/math';

/**
 * Shared Sundarbans tidal river, mudbank heightfield, and integer hash GLSL library.
 * Mirrors src/engine/math.ts arithmetic exactly so CPU and GPU heights match to < 1e-4 m.
 */
export const COMMON_GLSL = /* glsl */ `
  uint wihash(uint x) {
    x ^= x >> 16u;
    x *= 0x7feb352du;
    x ^= x >> 15u;
    x *= 0x846ca68bu;
    x ^= x >> 16u;
    return x;
  }

  float wh2(ivec2 c, uint s) {
    return float(
      wihash(uint(c.x + ${HASH_OFFSET}) * 0x8da6b343u ^ wihash(uint(c.y + ${HASH_OFFSET}) ^ s))
    ) * (1.0 / 4294967296.0);
  }

  float wh3(ivec3 c, uint s) {
    return float(
      wihash(
        uint(c.x + ${HASH_OFFSET}) * 0x8da6b343u ^
        wihash(uint(c.y + ${HASH_OFFSET}) * 0xd8163841u ^ wihash(uint(c.z + ${HASH_OFFSET}) ^ s))
      )
    ) * (1.0 / 4294967296.0);
  }

  float wnoise(vec2 p) {
    ivec2 i = ivec2(floor(p));
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(wh2(i, 7u), wh2(i + ivec2(1, 0), 7u), f.x),
      mix(wh2(i + ivec2(0, 1), 7u), wh2(i + ivec2(1, 1), 7u), f.x),
      f.y
    );
  }

  vec2 wRiver(float z) {
    return vec2(
      0.11 * sin(0.24 * z + 0.7) + 0.04 * sin(0.67 * z + 2.0),
      0.76 + 0.09 * sin(0.55 * z) + 0.05 * sin(1.45 * z + 1.3)
    );
  }

  float wShore(vec2 p) {
    vec2 r = wRiver(p.y);
    return abs(p.x - r.x) - r.y + 0.08 * (wnoise(p * vec2(1.9, 1.1)) - 0.5);
  }

  float wHeight(vec2 p, out vec2 m, float detail) {
    float e = wShore(p);
    float h = 0.048 * smoothstep(-0.04, 0.28, e)
            + 0.14 * smoothstep(0.32, 1.85, e)
            + 0.13 * smoothstep(1.6, 5.2, e)
            - 0.045 * smoothstep(0.0, -0.16, e)
            + (wnoise(p * 2.1) - 0.5) * 0.075 * smoothstep(0.03, 0.65, e);
    m = vec2(0.0);
    ivec2 c0 = ivec2(floor(p / ${MUD_CELL_SIZE}));
    float best = 0.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        ivec2 c = c0 + ivec2(i, j);
        vec2 ctr = (vec2(c) + 0.15 + 0.7 * vec2(wh2(c, 11u), wh2(c, 23u))) * ${MUD_CELL_SIZE};
        float ec = wShore(ctr);
        if (ec < -0.08 || wh2(c, 37u) > (ec < 0.7 ? 0.8 : 0.45)) continue;
        float asp = 1.0 + 0.7 * wh2(c, 59u);
        float baseRad = (0.08 + 0.15 * wh2(c, 41u)) * (1.0 + 1.2 * smoothstep(0.5, 3.0, ec));
        float rad = min(min(baseRad, 0.5), (abs(ctr.x) - 0.32) / asp);
        if (rad < 0.04) continue;
        float ang = 6.2832 * wh2(c, 53u), ca = cos(ang), sa = sin(ang);
        vec2 q = p - ctr;
        q = vec2(ca * q.x + sa * q.y, -sa * q.x + ca * q.y);
        q.x /= asp;
        float t = 1.0 - dot(q, q) / (rad * rad);
        if (t <= 0.0) continue;
        float hardClay = wh2(c, 67u) < 0.28 ? 1.0 : 0.0;
        float top = rad * (0.4 + 0.28 * wh2(c, 71u));
        float hm = top * (hardClay > 0.5
          ? pow(max(t, 1e-5), 0.55) * (1.0 + detail * 0.24 * (wnoise(p * 45.0) - 0.5))
          : t * sqrt(max(t, 0.0)));
        h += hm;
        if (hm > best) {
          best = hm;
          m = vec2(hardClay, hm / top);
        }
      }
    }
    return h;
  }
`;

export const WAKE_GLSL = /* glsl */ `
  uniform vec3 uTiger;
  uniform vec4 uStep[${MAX_WAKE_STEPS}]; // x, z, age, strength
  uniform int uStepN;

  float wake(vec3 p) {
    vec3 d = p - uTiger;
    float w = 0.14 + exp(-dot(d, d) / 0.85);
    for (int i = 0; i < ${MAX_WAKE_STEPS}; i++) {
      if (i >= uStepN) break;
      vec4 s = uStep[i];
      float l = length(p.xz - s.xy), age = s.z, R = 0.65 * age;
      float dr = (l - R) / (0.03 + 0.06 * age);
      w += 1.15 * s.w * exp(-(dr * dr)) * exp(-age * 0.95) * smoothstep(0.0, 0.05, age);
    }
    return w;
  }

  float tigerLight(vec3 p, vec3 n) {
    vec3 l = uTiger - p;
    float d2 = max(dot(l, l), 1e-5);
    return exp(-d2 / 0.85) * (0.32 + 0.68 * max(dot(n, l * inversesqrt(d2)), 0.0));
  }

  float fog(float dist) {
    return exp(-dist / 10.5);
  }
`;

export const POINT_SPRITE_FRAG_GLSL = /* glsl */ `
  varying vec3 vCol;
  varying float vBlur;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    float a = mix(
      1.3 * (exp(-r2 * 7.0) + 0.7 * exp(-r2 * 25.0)),
      1.0 - smoothstep(0.55, 1.0, sqrt(r2)),
      vBlur
    );
    gl_FragColor = vec4(vCol * a, 1.0);
  }
`;
