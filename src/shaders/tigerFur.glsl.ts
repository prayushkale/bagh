/**
 * Dual-Polarity Bengal Tiger Shaders ("Tide of Velvet & Fire"):
 *  1. Velvet-Void Inner Occluder Hull: pitch-obsidian (#020305) SkinnedMesh turning dark Bengal
 *     stripes into light-absorbing negative-space velvet voids with subtle molten-sienna Fresnel
 *     silhouette and cold cyan Noctiluca underbelly bounce-light.
 *  2. GPU-Skinned Fur Strands (boneTexture texelFetch): saffron/raw-sienna/amber bioluminescent
 *     pelage, Sobel stripe-border fire, ivory-gold countershading & white back-ear ocelli,
 *     4-limb paw-strike shockwaves, 1.8s chest heartbeat, and optical coc bokeh.
 */

export const BREATH_PERIOD_SEC = 1.8;

export const VELVET_HULL_ON_BEFORE_COMPILE = {
  vertPrefix: /* glsl */ `
    varying vec3 vBindPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;
    varying float vFresnel;
  `,
  skinningInject: /* glsl */ `
    #include <skinning_vertex>
    transformed -= normalize(objectNormal) * 0.0018;
    vBindPos = position;
  `,
  projectInject: /* glsl */ `
    #include <project_vertex>
    vec3 viewN = normalize(transformedNormal);
    vFresnel = 1.0 - abs(dot(viewN, normalize(-mvPosition.xyz)));
    vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
  `,
  fragPrefix: /* glsl */ `
    uniform vec3 uChest;
    uniform float uWorldReveal;
    uniform float uWaterBounce;
    uniform float uFade;
    varying vec3 vBindPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;
    varying float vFresnel;
  `,
  opaqueInject: /* glsl */ `
    #include <opaque_fragment>
    float chestDist = distance(vBindPos, uChest);
    float emberCore = exp(-chestDist * chestDist / 0.16);
    vec3 obsidian = vec3(0.006, 0.009, 0.015);
    vec3 moltenRim = vec3(0.72, 0.22, 0.03) * (0.045 * pow(vFresnel, 3.4) + 0.022 * emberCore) * uWorldReveal;
    float bellyFacing = smoothstep(0.18, -0.55, vWorldNormal.y) * exp(-max(vWorldPos.y, 0.0) / 0.52);
    vec3 cyanBounce = vec3(0.08, 0.58, 0.56) * (0.055 * bellyFacing * uWaterBounce) * uWorldReveal;
    gl_FragColor.rgb = (obsidian + moltenRim + cyanBounce) * uFade;
  `,
};

export const TIGER_FUR_VERT_GLSL = /* glsl */ `
  uniform highp sampler2D boneTexture;
  uniform sampler2D uMap;
  uniform float uTex;
  uniform mat4 uBind;
  uniform float uTime, uFocus, uProj, uAperture, uDot, uFade, uGain, uTint, uRim, uOrg, uHidden, uMirror, uShine;
  uniform float uWorldReveal, uWaterBounce;
  uniform vec4 uPulse;     // seconds since each paw's last touchdown (LF, RF, LH, RH)
  uniform vec3 uChest;     // heart center in bind space (meters)
  uniform vec4 uGlint[3];  // 3 closest amber fireflies: xyz world pos, w glow

  attribute vec4 skinIndex, skinWeight, aRnd, aLimb, aPaw;
  attribute float aSize, aGlow, aTail;
  attribute vec3 aLine;    // arcPos (m), totalLen (m), strandSeed
  attribute vec3 aFx;      // x: face/ruff fill, y: ear ocelli/cartilage, z: eye catchlight

  varying vec3 vCol;
  varying float vBlur;

  float hash3(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f *= f * (3.0 - 2.0 * f);
    const vec2 o = vec2(0.0, 1.0);
    return mix(
      mix(mix(hash3(i), hash3(i + o.yxx), f.x), mix(hash3(i + o.xyx), hash3(i + o.yyx), f.x), f.y),
      mix(mix(hash3(i + o.xxy), hash3(i + o.yxy), f.x), mix(hash3(i + o.xyy), hash3(i + o.yyy), f.x), f.y),
      f.z
    );
  }

  mat4 fetchBone(float i) {
    int size = textureSize(boneTexture, 0).x;
    int j = int(i) * 4;
    int x = j % size;
    int y = j / size;
    return mat4(
      texelFetch(boneTexture, ivec2(x, y), 0),
      texelFetch(boneTexture, ivec2(x + 1, y), 0),
      texelFetch(boneTexture, ivec2(x + 2, y), 0),
      texelFetch(boneTexture, ivec2(x + 3, y), 0)
    );
  }

  void main() {
    mat4 skinMat =
      fetchBone(skinIndex.x) * skinWeight.x +
      fetchBone(skinIndex.y) * skinWeight.y +
      fetchBone(skinIndex.z) * skinWeight.z +
      fetchBone(skinIndex.w) * skinWeight.w;

    vec4 wp = skinMat * (uBind * vec4(position, 1.0));
    vec3 wn = normalize(mat3(skinMat) * (mat3(uBind) * normal));
    vec4 mv = viewMatrix * wp;
    gl_Position = projectionMatrix * mv;

    float depth = max(-mv.z, 0.02);
    float facing = dot(wn, normalize(cameraPosition - wp.xyz));
    float rim = 1.0 - abs(facing);

    // Sample 2K Cycles-baked Bengal pelage map + 4-tap Sobel stripe contour edge
    const vec3 LUMA = vec3(0.30, 0.59, 0.11);
    vec2 texStep = 2.4 / vec2(max(textureSize(uMap, 0), ivec2(1)));
    vec3 texRgb = textureLod(uMap, uv, 0.5).rgb;
    float lum = dot(texRgb, LUMA);
    float gx = dot(
      textureLod(uMap, uv + vec2(texStep.x, 0.0), 0.5).rgb -
      textureLod(uMap, uv - vec2(texStep.x, 0.0), 0.5).rgb,
      LUMA
    );
    float gy = dot(
      textureLod(uMap, uv + vec2(0.0, texStep.y), 0.5).rgb -
      textureLod(uMap, uv - vec2(0.0, texStep.y), 0.5).rgb,
      LUMA
    );
    float stripeEdge = uTex * smoothstep(0.05, 0.28, length(vec2(gx, gy)));

    // Negative-space Bengal stripe suppression: dark stripes (< 0.15 luma) extinguish fur emission
    // so the Velvet-Void inner hull reads as light-absorbing black velvet!
    float stripeVoid = mix(1.0, smoothstep(0.055, 0.21, lum), uTex);
    float ivoryMask = uTex * smoothstep(0.64, 0.86, lum) * smoothstep(0.45, 0.78, texRgb.b);

    // Meter-scale organic fur clumping & slow subcutaneous ember drift
    float org = mix(
      0.5,
      smoothstep(0.34, 0.66, 0.65 * noise3(position * 9.5) + 0.35 * noise3(position * 24.0)),
      uOrg
    );
    float drift = mix(
      0.5,
      noise3(position * 7.5 - vec3(0.0, uTime * 0.65, uTime * 0.42)),
      uOrg
    );

    // Strand circulation comet (meter-scale arc length aLine.x)
    float comet = aLine.y > 0.0 ? pow(fract((aLine.x - uTime * 0.075) / 0.16 + aLine.z), 11.0) : 0.0;
    float tip = aLine.y > 0.0
      ? smoothstep(0.0, 0.012, aLine.x) * smoothstep(0.0, 0.012, aLine.y - aLine.x)
      : 1.0;

    // 4-Limb hydraulic paw-strike shockwaves (meter scale: 1.65 m/s up the striking leg)
    vec4 dw = (aPaw - uPulse * 1.65) / 0.14;
    float pulse = dot(
      exp(-dw * dw) * exp(-aPaw / 0.92),
      aLimb + 0.45 * (1.0 - min(dot(aLimb, vec4(1.0)), 1.0))
    );

    // 1.8s Chest Heartbeat Wave (meter scale)
    float dc = distance(position, uChest);
    float hb = fract(uTime / ${BREATH_PERIOD_SEC.toFixed(1)});
    float hr = (dc - hb * 1.45) / 0.13;
    float heart = 0.55 * exp(-dc * dc / 0.14) + 0.72 * exp(-hr * hr) * (1.0 - hb);
    float spark = step(0.988, aRnd.w);

    // Combine pelage fill + molten Sobel stripe-border contour + silhouette rim
    float fill = (0.14 + uTex * 1.25 * lum) * mix(0.08, 1.85, org) * stripeVoid;
    float contour = (1.15 * uRim * pow(rim, 2.8) * (0.35 + 0.65 * stripeVoid) + 3.2 * stripeEdge) * mix(0.65, 1.3, org);
    fill = max(fill, 0.75 * aFx.x * stripeVoid + 1.15 * aFx.y * ivoryMask);

    float b = mix(0.32, 1.0, aRnd.y * aRnd.y) * (0.72 + 0.56 * aLine.z) * min(fill + contour, 2.3);
    b *= aGlow * (0.58 + 0.88 * drift) * (0.52 + 0.48 * tip);
    b *= 1.0 + 1.55 * pulse + comet * (2.0 + 4.5 * pulse) + 0.40 * heart + 0.85 * spark;
    b *= 1.0 + 0.38 * aTail * stripeVoid;

    // Subtle respiratory shimmer synced to 1.8s breath cycle
    float fur = uOrg * (1.0 - uHidden);
    b *= 1.0 + 0.14 * uOrg * sin(uTime * 6.283185 / ${BREATH_PERIOD_SEC.toFixed(1)} - dc * 3.5);
    float twinkle = (step(0.935, aRnd.w) - spark) * pow(max(sin(uTime * (1.7 + aRnd.x) + 6.283185 * aRnd.z), 0.0), 14.0);
    b *= 1.0 + 0.90 * fur * twinkle;

    // Dynamic lighting from the 3 closest warm-amber mangrove fireflies
    float glint = 0.0;
    for (int i = 0; i < 3; i++) {
      vec3 toFly = uGlint[i].xyz - wp.xyz;
      float d2 = dot(toFly, toFly);
      float lit = max(dot(wn, toFly) * inversesqrt(max(d2, 1e-6)), 0.0);
      glint += uGlint[i].w * exp(-d2 / 0.20) * (0.20 + 0.80 * lit);
    }
    glint = min(glint * fur, 1.0);
    b += 0.85 * glint * aGlow * (0.3 + 0.7 * stripeVoid);

    // Cold cyan Noctiluca water bounce-light on downward-facing belly, chest, chin, and lower legs!
    float cyanBounce = smoothstep(0.22, -0.55, wn.y) * exp(-max(wp.y, 0.0) / 0.58) * uWaterBounce * fur;
    b += 0.55 * cyanBounce * (0.35 + 0.65 * stripeVoid);

    // White back-of-ear ocelli & corneal catchlight overrides
    b = mix(b, max(b, 1.85 * ivoryMask), aFx.y);
    b = mix(b, 3.2, aFx.z);

    // Far-side internal energy ghost pass (uHidden = 1)
    b *= mix(1.0, (0.22 + 1.8 * pulse + 1.3 * comet + 0.9 * heart + 1.8 * aTail) * stripeVoid, uHidden);
    b *= mix(1.0, smoothstep(-0.22, 0.12, facing), uRim * (1.0 - uHidden));
    b *= mix(1.0, 0.65 + 1.45 * smoothstep(0.20, 0.88, facing), uShine);
    b *= mix(1.0, clamp(1.12 - 0.85 * (depth / max(uFocus, 0.1) - 1.0), 0.45, 1.22), uOrg);

    // Chapter I Tapetum Lucidum emergence: eyeshine, catchlights & faint chest heartbeat burn in darkness before coat ignites
    float coatReveal = mix(uWorldReveal, 1.0, max(uShine, aFx.z));
    coatReveal = max(coatReveal, 0.26 * heart * (1.0 - uHidden) + 0.35 * uTint);
    b *= coatReveal;

    // Planar water reflection falloff (glossy dark water, softer higher above surface)
    float hgt = max(wp.y, 0.0);
    b *= mix(1.0, exp(-hgt / 0.62), uMirror);

    // Dual-Polarity Chromatic Mapping:
    // Burnt Raw-Sienna (#5A1703) -> Molten Bengal Saffron (#E86A17) -> Bright Amber (#FFB84D) -> Ivory/Ocelli (#FFF2D8)
    float energy = min(b, 1.55) * (1.0 - 0.55 * uHidden);
    float hot = spark * (0.25 + comet + pulse) + 0.45 * max(aGlow - 7.5, 0.0) + 0.45 * stripeEdge;

    vec3 deepSienna = vec3(0.36, 0.08, 0.012);
    vec3 moltenSaffron = vec3(0.93, 0.41, 0.085);
    vec3 brightAmber = vec3(1.0, 0.72, 0.27);
    vec3 ivoryChampagne = vec3(1.0, 0.93, 0.80);
    vec3 noctilucaCyan = vec3(0.32, 0.92, 0.86);

    vec3 col = mix(deepSienna, moltenSaffron, smoothstep(0.04, 0.58, energy));
    col = mix(col, brightAmber, smoothstep(0.55, 1.25, energy));
    col = mix(col, ivoryChampagne, clamp(0.78 * ivoryMask + 0.65 * uTint, 0.0, 0.92));
    col = mix(col, vec3(1.0, 0.96, 0.86), smoothstep(0.28, 0.95, hot));
    // Tapetum lucidum pale golden-amber eyeshine
    col = mix(col, vec3(1.0, 0.78, 0.28), uShine * 0.75);
    col = mix(col, vec3(1.0, 0.96, 0.88), aFx.z);
    // Firefly golden glint & Noctiluca cold cyan underbelly reflection!
    col = mix(col, vec3(1.0, 0.74, 0.25), smoothstep(0.03, 0.58, glint));
    col = mix(col, noctilucaCyan, clamp(cyanBounce * 0.72, 0.0, 0.78));

    float dotScale = (0.58 + 1.15 * aRnd.x * aRnd.x * aRnd.x) * mix(0.48, 1.45, org);
    dotScale = max(dotScale, (0.72 + 0.22 * aRnd.x) * aFx.x + 0.95 * aFx.y);
    dotScale *= mix(0.25, 1.0, max(stripeVoid, max(uShine, uTint)));

    float px = uDot * aSize * dotScale * (1.0 + 0.48 * stripeEdge + 0.38 * spark + 0.28 * pulse) * uProj / depth;
    float coc = max(
      max(uAperture * abs(1.0 - uFocus / depth), uHidden * 1.25 * px),
      uMirror * 0.045 * hgt * uProj / depth
    );
    float s = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(s, 64.0);
    vBlur = clamp(coc / s, 0.0, 1.0);
    vCol = col * b * (px * px) / (s * s) * uGain * uFade;
  }
`;
