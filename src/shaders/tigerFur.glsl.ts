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

// Deform the same bind-space points in the skin and strand passes. Curl the
// whisker pads above the split seam, leaving the teeth and lower jaw rigid.
const SNARL = /* glsl */ `
  uniform vec3 uNose;
  uniform float uSnarl;

  vec3 curlLip(vec3 p, float oralU) {
    vec3 d = p - uNose;
    if (uSnarl <= 0.0 || d.z < -0.13 || d.y > 0.04 || d.y < -0.085) return p;
    float x = abs(d.x);
    float cleft = -0.059 + 0.10 * d.z + 0.004 * exp(-2500.0 * d.x * d.x);
    float pad = smoothstep(cleft - 0.009, cleft + 0.006, d.y)
              * (1.0 - smoothstep(-0.04, 0.03, d.y))
              * (1.0 - smoothstep(0.05, 0.105, x))
              * smoothstep(-0.125, -0.062, d.z);
    if (oralU < 0.1) {
      p.y += uSnarl * pad * (0.011 + 0.012 * smoothstep(0.0, 0.038, x));
      p.x += uSnarl * pad * d.x * 0.12;
    }
    return p;
  }
`;

export const VELVET_HULL_ON_BEFORE_COMPILE = {
  vertPrefix: /* glsl */ `
    ${SNARL}
    varying vec3 vBindPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;
    varying vec2 vPelageUv;
    varying float vFresnel;
  `,
  skinningInject: /* glsl */ `
    transformed = curlLip(transformed, uv.y > 0.974 ? uv.x : 0.0);
    #include <skinning_vertex>
    vec3 safeObjN = normalize(objectNormal + vec3(0.0, 0.0, 1e-5));
    // Keep both sides of the split lip at identical depth along the seam.
    float inset = smoothstep(0.065, 0.10, abs(position.x - uNose.x))
                + 1.0 - smoothstep(uNose.z - 0.17, uNose.z - 0.13, position.z);
    transformed -= safeObjN * (uv.y > 0.974 ? 0.0 : 0.0018 * min(1.0, inset));
    vBindPos = position;
    vPelageUv = uv;
  `,
  projectInject: /* glsl */ `
    #include <project_vertex>
    vec3 viewN = normalize(transformedNormal + vec3(0.0, 0.0, 1e-5));
    vec3 viewDir = normalize(-mvPosition.xyz + vec3(0.0, 0.0, 1e-5));
    vFresnel = clamp(1.0 - abs(dot(viewN, viewDir)), 0.0, 1.0);
    vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * safeObjN + vec3(0.0, 1e-5, 0.0));
  `,
  fragPrefix: /* glsl */ `
    uniform sampler2D uPelageMap;
    uniform vec3 uNose;
    uniform vec3 uEyes[2];
    uniform float uBlink, uSnarl;

    // Signed distances measured in the original socket, in units of 2 cm.
    // Positive x points toward the temple. The upper lid closes over the
    // pupil so it remains circular throughout a blink.
    vec3 shadeEye(vec3 coat, vec3 d, float side) {
      vec2 p = d.xy * 50.0;
      float x = p.x * side;
      float y = p.y - 0.31 * x;
      float socket = length(vec3(x * 0.68, y, d.z * 17.0));
      float lid = max(0.0, 1.0 - x*x * 0.81);
      float top = (0.38 - 0.15 * uSnarl) * lid;
      float bottom = -0.52 * lid;
      float gap = (top - bottom) * (1.0 - uBlink);
      bottom += 0.20 * uBlink * lid;
      top = bottom + gap;
      float edge = min(top - y, y - bottom);
      float aa = clamp(fwidth(y) * 0.58, 0.025, 0.22);
      float aperture = smoothstep(-aa, aa, edge) * smoothstep(0.0, aa, gap);

      vec3 kohl = vec3(0.0018, 0.0012, 0.001);
      vec2 irisPos = p + vec2(0.048 * side, 0.094 + 0.055 * uSnarl);
      float r = length(irisPos);
      float angle = atan(irisPos.y, irisPos.x + 0.00001);
      float fibers = sin(angle*39.0 + 1.6*sin(angle*13.0) + r*3.0);
      float pupil = smoothstep(0.326 - aa, 0.326 + aa, r);
      float rim = 1.0 - smoothstep(0.62, 0.91, r);
      vec3 iris = mix(vec3(0.87, 0.36, 0.044), vec3(0.34, 0.098, 0.009),
                      smoothstep(0.39, 0.82, r));
      iris *= (1.0 + 0.14 * fibers) * (0.15 + 0.95 * smoothstep(0.0, 0.6, top-y));
      vec3 eye = kohl + iris * pupil * rim;
      // Paired reflections of the same light source, independent of lid slope.
      float glint = length(p - vec2(-0.145, 0.077));
      eye += vec3(2.8, 2.6, 2.1) * (1.0 - smoothstep(0.045, 0.108 + aa, glint));
      eye += vec3(0.09, 0.12, 0.14) * exp(-60.0 * pow(abs(y + 0.48), 2.0)) * rim;
      vec3 lidColor = mix(kohl, vec3(0.056, 0.022, 0.008), uBlink * smoothstep(0.04, 0.5, abs(y)));
      return mix(coat, mix(lidColor, eye, aperture), 1.0 - smoothstep(0.76, 1.19, socket));
    }
    uniform vec3 uChest;
    uniform float uWorldReveal;
    uniform float uWaterBounce;
    uniform float uFade;
    uniform float uRoarFlare;
    varying vec3 vBindPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;
    varying vec2 vPelageUv;
    varying float vFresnel;
  `,
  opaqueInject: /* glsl */ `
    #include <opaque_fragment>
    vec3 pelageRgb = texture2D(uPelageMap, vPelageUv).rgb;
    float pelageLum = dot(pelageRgb, vec3(0.30, 0.59, 0.11));
    // True negative-space Bengal stripes (< 0.24 luma) collapse to deep light-absorbing velvet black
    // while bright Bengal saffron & ivory undercoat glow richly even at moderate screen brightness!
    float stripeVoid = smoothstep(0.09, 0.26, pelageLum);
    vec3 snout = vBindPos - uNose;
    float lip = (1.0 - smoothstep(0.006, 0.026, abs(snout.y + 0.059 - 0.10 * snout.z)))
              * (1.0 - smoothstep(0.06, 0.091, abs(snout.x))) * smoothstep(-0.14, -0.08, snout.z);
    stripeVoid *= 1.0 - 0.96 * lip;
    float ivoryUnder = smoothstep(0.62, 0.84, pelageLum) * smoothstep(0.42, 0.74, pelageRgb.b);

    float chestDist = distance(vBindPos, uChest);
    float emberCore = exp(-chestDist * chestDist / 0.22);
    float bodySculpt = 0.42 + 0.58 * clamp(vWorldNormal.y * 0.55 + 0.55, 0.0, 1.0);
    float safeFres = clamp(vFresnel, 0.0, 1.0);
    float fresPow = pow(max(safeFres, 1e-5), 2.5);

    // Dedicated oral-cavity, gums/tongue & sculpted ivory fangs UV strip (vPelageUv.y > 0.974 in glTF)
    if (vPelageUv.y > 0.974) {
      float toothMask = step(0.68, vPelageUv.x);
      float gumMask = step(0.34, vPelageUv.x) * (1.0 - toothMask);
      vec3 throatCol = pelageRgb * 0.35;
      float tongue = 1.0 - smoothstep(0.008, 0.030, abs(snout.x));
      float groove = smoothstep(0.0, 0.005, abs(snout.x));
      float depthLight = smoothstep(-0.175, -0.092, snout.z);
      vec3 gumCol = pelageRgb * (0.32 + 0.56 * bodySculpt + 0.28 * tongue * groove);
      gumCol += vec3(0.052, 0.025, 0.020) * (fresPow + tongue * groove * 0.35);
      gumCol *= (0.18 + 0.82 * depthLight) * (0.55 + 0.45 * tongue);
      vec3 ivoryCol = pelageRgb * (0.56 + 0.46 * bodySculpt + 0.24 * fresPow);
      vec3 oralRgb = mix(throatCol, gumCol, gumMask);
      oralRgb = mix(oralRgb, ivoryCol, toothMask);
      gl_FragColor.rgb = clamp(oralRgb * (0.72 + 0.28 * uWorldReveal) * uFade, vec3(0.0), vec3(4.0));
    } else {
      vec3 obsidian = vec3(0.003, 0.005, 0.009) * (1.0 - 0.82 * (1.0 - stripeVoid));
      vec3 warmUndercoat = mix(vec3(0.76, 0.21, 0.020), vec3(0.88, 0.70, 0.48), ivoryUnder)
                         * stripeVoid * (0.28 * bodySculpt + 0.08 * emberCore + 0.09 * uRoarFlare)
                         * (0.58 + 0.42 * uWorldReveal);
      vec3 moltenRim = vec3(1.0, 0.38, 0.05)
                     * ((0.12 * fresPow + 0.045 * emberCore + 0.06 * uRoarFlare) * (0.14 + 0.86 * stripeVoid))
                     * (0.55 + 0.45 * uWorldReveal);
      float bellyFacing = smoothstep(0.26, -0.55, vWorldNormal.y) * exp(-max(vWorldPos.y, 0.0) / 0.62);
      vec3 cyanBounce = vec3(0.10, 0.86, 0.82) * (0.15 * bellyFacing * uWaterBounce * (0.25 + 0.75 * stripeVoid)) * (0.55 + 0.45 * uWorldReveal);
      vec3 coat = obsidian + warmUndercoat + moltenRim + cyanBounce;
      // Retain the original stripe detail on the brow and whisker pads.
      float face = smoothstep(-0.23, -0.08, snout.z);
      coat *= mix(vec3(1.0), vec3(0.55 + 0.58 * pelageLum) + pelageRgb * 0.27, face);
      float side = vBindPos.x > 0.0 ? 1.0 : -1.0;
      vec3 d = vBindPos - (side > 0.0 ? uEyes[1] : uEyes[0]);
      if (dot(d, d) < 0.0049) coat = shadeEye(coat, d, side);
      gl_FragColor.rgb = clamp(coat * uFade, vec3(0.0), vec3(6.0));
    }
  `,
};

export const TIGER_FUR_VERT_GLSL = /* glsl */ `
  ${SNARL}
  uniform highp sampler2D boneTexture;
  uniform sampler2D uMap;
  uniform float uTex;
  uniform mat4 uBind;
  uniform float uTime, uFocus, uProj, uAperture, uDot, uFade, uGain, uTint, uRim, uOrg, uHidden, uMirror;
  uniform float uWorldReveal, uWaterBounce, uReducedMotion, uRoarFlare;
  uniform vec4 uTouchRipple; // bind-space xyz impact point, w age in seconds (< 0 inactive)
  uniform vec4 uPulse;     // seconds since each paw's last touchdown (LF, RF, LH, RH)
  uniform vec3 uChest;     // heart center in bind space (meters)
  uniform vec4 uGlint[3];  // 3 closest amber fireflies: xyz world pos, w glow

  attribute vec4 skinIndex, skinWeight, aRnd, aLimb, aPaw;
  attribute float aSize, aGlow, aTail;
  attribute vec3 aLine;    // arcPos (m), totalLen (m), strandSeed
  attribute vec3 aFx;      // x: face/ruff fill, y: ear ocelli/cartilage, z: reserved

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

    vec4 wp = skinMat * (uBind * vec4(curlLip(position, 0.0), 1.0));
    vec3 wn = normalize(mat3(skinMat) * (mat3(uBind) * normal) + vec3(0.0, 1e-5, 0.0));
    vec4 mv = viewMatrix * wp;
    float rawDepth = -mv.z;
    if (rawDepth < 0.18 || aSize <= 0.001) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vCol = vec3(0.0);
      vBlur = 0.0;
      return;
    }
    gl_Position = projectionMatrix * mv;

    float depth = max(rawDepth, 0.18);
    float facing = dot(wn, normalize(cameraPosition - wp.xyz + vec3(0.0, 1e-5, 0.0)));
    float rim = clamp(1.0 - abs(facing), 0.0, 1.0);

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

    // Negative-space Bengal stripe suppression: sharper contrast on the face so ferocious brow & cheek stripes never wash out!
    float faceMask = smoothstep(0.05, 0.40, aFx.x);
    float stripeVoid = mix(1.0, smoothstep(mix(0.085, 0.135, faceMask), mix(0.245, 0.285, faceMask), lum), uTex);
    float ivoryMask = uTex * smoothstep(0.62, 0.85, lum) * smoothstep(0.42, 0.76, texRgb.b);

    // Meter-scale organic fur tuft texture & slow subcutaneous ember drift (without punching dark holes in orange coat)
    float org = mix(
      0.55,
      smoothstep(0.28, 0.72, 0.65 * noise3(position * 10.5) + 0.35 * noise3(position * 26.0)),
      uOrg
    );
    float drift = mix(
      0.55,
      noise3(position * 7.5 - vec3(0.0, uTime * 0.65, uTime * 0.42)),
      uOrg
    );

    // Strand circulation comet (meter-scale arc length aLine.x; suppressed under prefers-reduced-motion)
    float comet = aLine.y > 0.0
      ? pow(max(fract((aLine.x - uTime * 0.075) / 0.16 + aLine.z), 1e-5), 11.0) * (1.0 - uReducedMotion)
      : 0.0;
    float tip = aLine.y > 0.0
      ? smoothstep(0.0, 0.010, aLine.x) * smoothstep(0.0, 0.010, aLine.y - aLine.x)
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

    // Combine pelage fill (bright, vibrant coat sculpting) + molten Sobel stripe-border contour + silhouette rim
    float bodyForm = 0.78 + 0.36 * clamp(wn.y * 0.6 + 0.4, 0.0, 1.0) + 0.32 * max(facing, 0.0);
    float fill = (0.34 + uTex * 1.48 * lum) * bodyForm * mix(0.70, 1.45, org) * stripeVoid;
    float contour = (1.15 * uRim * pow(max(rim, 1e-5), 2.1) * (0.22 + 0.78 * stripeVoid) + 2.85 * stripeEdge * stripeVoid) * mix(0.75, 1.25, org);
    fill = max(fill, 0.44 * aFx.x * stripeVoid + 1.38 * aFx.y * ivoryMask);

    // Interactive pelt touch bioluminescent wave (racing across body from click point!)
    float touchWave = 0.0;
    if (uTouchRipple.w >= 0.0 && uTouchRipple.w < 1.85) {
      float td = distance(position, uTouchRipple.xyz);
      float tr = uTouchRipple.w * 1.45;
      float tdr = (td - tr) / 0.14;
      touchWave = exp(-(tdr * tdr)) * exp(-uTouchRipple.w * 1.45) * stripeVoid;
    }

    float b = mix(0.56, 1.0, aRnd.y) * (0.76 + 0.46 * aLine.z) * min(fill + contour, 2.05);
    // Keep bright facial ivory cheek ruffs razor-sharp so black facial stripes & furrowed brow scowl stay ultra-crisp!
    b *= mix(1.0, 0.46, ivoryMask * faceMask);
    b *= mix(1.0, 0.68, faceMask * (1.0 - ivoryMask));
    b *= aGlow * (0.76 + 0.65 * drift) * (0.66 + 0.34 * tip);
    b *= 1.0 + 1.55 * pulse * stripeVoid + comet * (1.8 + 4.0 * pulse) * stripeVoid + 0.40 * heart + 0.85 * spark * stripeVoid
       + 0.29 * uRoarFlare * stripeVoid + 2.6 * touchWave;
    b *= 1.0 + 0.40 * aTail * stripeVoid;

    // Subtle respiratory shimmer synced to 1.8s breath cycle
    float fur = uOrg * (1.0 - uHidden);
    b *= 1.0 + 0.14 * uOrg * sin(uTime * 6.283185 / ${BREATH_PERIOD_SEC.toFixed(1)} - dc * 3.5);
    float twinkle = (step(0.935, aRnd.w) - spark)
                  * pow(max(sin(uTime * (1.7 + aRnd.x) + 6.283185 * aRnd.z), 1e-5), 14.0)
                  * (1.0 - uReducedMotion);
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

    // White back-of-ear ocelli
    b = mix(b, max(b, 1.85 * ivoryMask), aFx.y);

    // Far-side internal energy ghost pass (uHidden = 1)
    b *= mix(1.0, (0.22 + 1.8 * pulse + 1.3 * comet + 0.9 * heart + 1.8 * aTail) * stripeVoid, uHidden);
    b *= mix(1.0, smoothstep(-0.22, 0.12, facing), uRim * (1.0 - uHidden));
    b *= mix(1.0, clamp(1.12 - 0.85 * (depth / max(uFocus, 0.1) - 1.0), 0.45, 1.22), uOrg);

    // Chapter I Tapetum Lucidum emergence: eyeshine, catchlights & faint chest heartbeat burn in darkness before coat ignites
    float coatReveal = uWorldReveal;
    coatReveal = max(coatReveal, 0.26 * heart * (1.0 - uHidden) + 0.35 * uTint);
    b *= coatReveal;

    // Planar water reflection falloff (glossy dark water, softer higher above surface)
    float hgt = max(wp.y, 0.0);
    b *= mix(1.0, exp(-hgt / 0.62), uMirror);

    // Dual-Polarity Chromatic Mapping:
    // Burnt Raw-Sienna (#5A1703) -> Molten Bengal Saffron (#E86A17) -> Bright Amber (#FFB84D) -> Ivory/Ocelli (#FFF2D8)
    float energy = min(b, 1.55) * (1.0 - 0.55 * uHidden);
    float hot = spark * (0.25 + comet + pulse) + 0.45 * max(aGlow - 7.5, 0.0) + 0.45 * stripeEdge;

    vec3 deepSienna = vec3(0.46, 0.10, 0.012);
    vec3 moltenSaffron = vec3(0.98, 0.36, 0.048);
    vec3 brightAmber = vec3(1.0, 0.60, 0.15);
    vec3 ivoryChampagne = vec3(1.0, 0.92, 0.78);
    vec3 noctilucaCyan = vec3(0.28, 0.94, 0.88);

    vec3 col = mix(deepSienna, moltenSaffron, smoothstep(0.03, 0.52, energy));
    col = mix(col, brightAmber, smoothstep(0.65, 1.45, energy));
    col = mix(col, ivoryChampagne, clamp(0.84 * ivoryMask + 0.68 * uTint, 0.0, 0.94));
    col = mix(col, vec3(1.0, 0.94, 0.82), smoothstep(0.35, 1.05, hot));
    // Firefly golden glint, Noctiluca cold cyan underbelly reflection, & interactive touch bioluminescence!
    col = mix(col, vec3(1.0, 0.76, 0.24), smoothstep(0.03, 0.58, glint));
    col = mix(col, noctilucaCyan, clamp(cyanBounce * 0.82 + touchWave * 0.68, 0.0, 0.86));
    col = mix(col, vec3(1.0, 0.82, 0.34), clamp(uRoarFlare * 0.15, 0.0, 0.45));

    float dotScale = (0.68 + 0.94 * aRnd.x * aRnd.x) * mix(0.68, 1.32, org);
    dotScale = max(dotScale, (0.66 + 0.18 * aRnd.x) * aFx.x + 1.0 * aFx.y);
    // Tighten facial dots slightly so brow scowl & whisker stripes stay razor-crisp!
    dotScale *= mix(1.0, 0.72, faceMask);
    dotScale *= mix(0.14, 1.0, max(stripeVoid, uTint));

    float px = uDot * aSize * dotScale * (1.0 + 0.48 * stripeEdge + 0.38 * spark + 0.28 * pulse) * uProj / depth;
    float coc = max(
      max(uAperture * abs(1.0 - uFocus / depth), uHidden * 1.25 * px),
      uMirror * 0.045 * hgt * uProj / depth
    );
    float s = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(s, 64.0);
    vBlur = clamp(coc / s, 0.0, 1.0);
    vCol = clamp(col * b * (px * px) / (s * s) * uGain * uFade, vec3(0.0), vec3(12.0));
  }
`;
