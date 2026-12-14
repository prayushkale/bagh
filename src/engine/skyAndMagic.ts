import * as THREE from 'three';
import { mulberry32, type SharedUniforms } from './math';

const LEAF_PARTICLE_COUNT = 240;
const GOD_RAY_COUNT = 8;

const SKY_DOME_VERT_GLSL = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const SKY_DOME_FRAG_GLSL = /* glsl */ `
  uniform float uTime, uWorldReveal, uFade, uReducedMotion, uRoarFlash;
  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = p * 2.03 + vec2(7.3, 13.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    float y = clamp(d.y, -0.15, 1.0);
    float horizon = exp(-max(y, 0.0) * 3.8);
    float mb = (y - 0.14) / 0.24;
    float midBand = exp(-(mb * mb));

    // Rich, jewel-bright Sundarbans moonlit twilight gradient (linear HDR calibrated so ACESFilmic reads vivid emerald-teal without whiteout!)
    vec3 zenithCol = vec3(0.009, 0.028, 0.062);
    vec3 midCol = vec3(0.016, 0.066, 0.104);
    vec3 horizonCol = vec3(0.030, 0.122, 0.156);
    vec3 col = mix(zenithCol, midCol, smoothstep(0.56, 0.08, y));
    col = mix(col, horizonCol, horizon * 0.82);

    // Subtle warm golden-saffron distant twilight sheen along the lower creek mist
    float warmMist = horizon * (0.45 + 0.55 * fbm(vec2(d.x * 3.5 + uTime * 0.015, d.z * 3.5)));
    col += vec3(0.085, 0.048, 0.018) * warmMist * 0.36;

    // Ethereal magical twilight aurora / luminous mist curtains drifting high above the mangrove canopy
    float tAnim = uTime * mix(0.09, 0.0, uReducedMotion);
    vec2 aurUv = vec2(atan(d.x, -d.z) * 1.45, y * 4.2);
    float curtain1 = fbm(vec2(aurUv.x * 1.8 + tAnim, aurUv.y * 0.65 - tAnim * 0.4));
    float curtain2 = fbm(vec2(aurUv.x * 3.1 - tAnim * 0.7, aurUv.y * 1.1 + curtain1 * 1.4));
    float ribbon = smoothstep(0.48, 0.82, curtain2) * smoothstep(0.04, 0.22, y) * smoothstep(0.68, 0.22, y);
    vec3 aurAqua = vec3(0.09, 0.54, 0.52);
    vec3 aurGold = vec3(0.72, 0.42, 0.12);
    vec3 aurCol = mix(aurAqua, aurGold, smoothstep(0.44, 0.78, curtain1) * 0.48);
    col += aurCol * ribbon * (0.20 + 0.18 * uRoarFlash);

    // Crisp luminous Full Moon + delicate silver-teal corona framed upper-left behind the canopy
    vec3 moonDir = normalize(vec3(-0.34, 0.36, -0.87));
    float mDot = max(dot(d, moonDir), 0.0);
    float moonDisc = smoothstep(0.9986, 0.9994, mDot);
    float moonInnerHalo = pow(max(mDot, 1e-5), 110.0) * 0.28;
    float moonOuterHalo = pow(max(mDot, 1e-5), 14.0) * 0.095;
    col += vec3(0.98, 0.94, 0.84) * moonDisc * 1.15;
    col += vec3(0.36, 0.74, 0.78) * moonInnerHalo;
    col += vec3(0.10, 0.34, 0.42) * moonOuterHalo;

    // Soft distant moonlit mist clouds drifting across the moon & canopy rim
    float clouds = fbm(vec2(d.x * 4.2 + tAnim * 0.6, d.y * 8.5 + d.z * 2.5));
    col += vec3(0.045, 0.16, 0.19) * smoothstep(0.46, 0.86, clouds) * midBand * 0.22;

    // Crisp twinkling zenith starfield
    vec2 starGrid = vec2(atan(d.x, d.z) * 44.0, asin(clamp(d.y, -1.0, 1.0)) * 44.0);
    vec2 sId = floor(starGrid);
    vec2 sF = fract(starGrid) - 0.5;
    float sRnd = hash21(sId);
    if (sRnd > 0.942 && y > 0.10) {
      vec2 jitter = (vec2(hash21(sId + 11.3), hash21(sId + 29.7)) - 0.5) * 0.65;
      float starCore = exp(-dot(sF - jitter, sF - jitter) * 52.0);
      float twinkle = mix(0.60 + 0.40 * sin(uTime * (1.8 + 3.2 * fract(sRnd * 73.1)) + sRnd * 90.0), 0.82, uReducedMotion);
      vec3 starCol = mix(vec3(0.65, 0.94, 1.0), vec3(1.0, 0.84, 0.52), fract(sRnd * 19.3));
      col += starCol * starCore * twinkle * smoothstep(0.10, 0.34, y) * 0.85;
    }

    // Gentle roar sky reverberation shimmer
    col *= (0.76 + 0.30 * uWorldReveal) * (1.0 + 0.14 * uRoarFlash) * uFade;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const GOD_RAY_VERT_GLSL = /* glsl */ `
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vDepth = max(-mv.z, 0.1);
    gl_Position = projectionMatrix * mv;
  }
`;

const GOD_RAY_FRAG_GLSL = /* glsl */ `
  uniform float uTime, uWorldReveal, uFade, uReducedMotion, uSeed, uRoarFlash;
  varying vec2 vUv;
  varying float vDepth;

  void main() {
    // Soft vertical moonlight shaft tapering gently from canopy crown down to water surface
    // Guard sin(...) >= 1e-5 so vUv.x == 1.0 never emits NaN from pow(negative, 2.1) on Metal/HalfFloat!
    float sideFade = pow(max(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265), 1e-5), 2.1);
    float vertFade = smoothstep(0.0, 0.24, vUv.y) * smoothstep(1.0, 0.28, vUv.y);
    float tAnim = uTime * mix(1.0, 0.0, uReducedMotion);
    float shimmer = 0.72 + 0.28 * sin(tAnim * (0.45 + 0.25 * uSeed) + vUv.x * 5.0 + uSeed * 19.0);
    float rib = 0.68 + 0.32 * sin(vUv.x * 18.0 + uSeed * 11.0 + tAnim * 0.22);
    float distFade = smoothstep(1.6, 4.2, vDepth) * smoothstep(26.0, 9.0, vDepth);

    vec3 moonCyan = vec3(0.24, 0.84, 0.86);
    vec3 warmGold = vec3(1.0, 0.76, 0.36);
    vec3 col = mix(moonCyan, warmGold, 0.28 + 0.22 * fract(uSeed * 3.7) + 0.20 * uRoarFlash);

    float alpha = sideFade * vertFade * shimmer * rib * distFade * (0.024 + 0.018 * uWorldReveal + 0.025 * uRoarFlash) * uFade;
    gl_FragColor = vec4(col * alpha, 1.0);
  }
`;

const LEAVES_VERT_GLSL = /* glsl */ `
  uniform float uTime, uFocus, uProj, uAperture, uFade, uMirror, uWorldReveal, uReducedMotion;
  uniform float uTigerZ, uRoarImpulse;
  uniform vec3 uRoarOrigin;
  attribute vec4 aLeaf; // x: sx, y: sy, z: sz, w: seed
  varying vec3 vCol;
  varying float vBlur;
  varying float vAngle;

  void main() {
    float s1 = aLeaf.x, s2 = aLeaf.y, s3 = aLeaf.z, seed = aLeaf.w;
    float t = uTime * mix(1.0, 0.15, uReducedMotion);
    vec2 box = vec2(9.5, 13.0);
    vec2 lo = vec2(-0.5 * box.x, uTigerZ - 6.5);

    // Gentle lazy helical tumble downward through moonlit canopy beams
    float fallSpeed = 0.14 + 0.18 * fract(seed * 7.13);
    float y = mod(s3 * 3.6 - t * fallSpeed, 3.6);
    float swirlX = 0.32 * sin(t * (0.55 + 0.5 * seed) + seed * 40.0);
    float swirlZ = 0.28 * cos(t * (0.48 + 0.4 * fract(seed * 3.1)) + seed * 27.0);
    vec2 xz = lo + mod(vec2(s1, s2) * box + vec2(swirlX + t * 0.08, swirlZ - t * 0.05) - lo, box);

    vec3 p = vec3(xz.x, max(0.04, y), xz.y);

    // Push leaves dramatically outward during a tiger roar!
    if (uRoarImpulse > 0.001) {
      vec3 fromRoar = p - uRoarOrigin;
      float rDist = length(fromRoar) + 0.05;
      p += normalize(fromRoar + vec3(0.0, 1e-5, 0.0)) * uRoarImpulse * 0.65 * exp(-rDist / 3.2);
    }

    vec4 mv = viewMatrix * vec4(p, 1.0);
    float depth = -mv.z;
    if (depth < 0.25 || (uMirror > 0.5 && p.y < 0.02)) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vCol = vec3(0.0);
      vBlur = 0.0;
      vAngle = 0.0;
      return;
    }

    gl_Position = projectionMatrix * mv;
    vec2 q = (p.xz - lo) / box;
    float edge = smoothstep(0.0, 0.10, q.x) * smoothstep(1.0, 0.90, q.x)
               * smoothstep(0.0, 0.10, q.y) * smoothstep(1.0, 0.90, q.y)
               * smoothstep(0.04, 0.30, y) * smoothstep(3.6, 3.0, y);

    float flutter = 0.55 + 0.45 * sin(t * (2.4 + 2.8 * seed) + seed * 31.0);
    float isGoldLeaf = step(0.52, fract(seed * 13.7));
    vec3 tealLeaf = vec3(0.24, 0.94, 0.84);
    vec3 goldLeaf = vec3(1.0, 0.72, 0.26);
    vec3 col = mix(tealLeaf, goldLeaf, isGoldLeaf);

    float bri = (0.72 + 1.15 * flutter) * edge * (0.45 + 0.55 * uWorldReveal) * smoothstep(0.25, 0.85, depth);
    bri *= mix(1.0, 0.65 * exp(-p.y / 1.2), uMirror);

    float leafRad = (0.011 + 0.010 * fract(seed * 5.9));
    float px = max(leafRad * uProj / depth, 2.4);
    float coc = uAperture * abs(1.0 - uFocus / depth);
    float s = max(sqrt(px * px + coc * coc), 1.0);
    gl_PointSize = min(s * 1.4, 42.0);
    vBlur = clamp(coc / s, 0.0, 1.0);
    vAngle = t * (1.2 + 1.8 * seed) + seed * 12.0;
    vCol = col * bri * (px * px) / (s * s) * exp(-depth / 14.0) * uFade;
  }
`;

const LEAVES_FRAG_GLSL = /* glsl */ `
  varying vec3 vCol;
  varying float vBlur;
  varying float vAngle;

  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float ca = cos(vAngle), sa = sin(vAngle);
    vec2 r = vec2(ca * c.x - sa * c.y, sa * c.x + ca * c.y);
    // Elongated botanical mangrove leaf silhouette softening into circular bokeh out of focus
    vec2 leafCoord = mix(vec2(r.x * 1.05, r.y * 2.25), c, vBlur * 0.85);
    float d2 = dot(leafCoord, leafCoord);
    if (d2 > 1.0) discard;
    float core = exp(-d2 * 3.8);
    float rim = smoothstep(1.0, 0.35, sqrt(d2));
    gl_FragColor = vec4(vCol * (0.65 * core + 0.45 * rim), 1.0);
  }
`;

export interface SkyAndMagicSystem {
  group: THREE.Group;
  update: (
    simTime: number,
    tigerRootZ: number,
    muzzlePos: THREE.Vector3,
    roarProgress: number,
    roarIntensity: number
  ) => void;
}

export function createSkyAndMagicSystem(shared: SharedUniforms): SkyAndMagicSystem {
  const group = new THREE.Group();

  // 1. Moonlit Estuarine Sky Dome
  const skyUniforms: Record<string, THREE.IUniform> = {
    uTime: shared.uTime,
    uWorldReveal: shared.uWorldReveal,
    uFade: shared.uFade,
    uReducedMotion: shared.uReducedMotion,
    uRoarFlash: { value: 0 },
  };
  const skyGeo = new THREE.SphereGeometry(72, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: SKY_DOME_VERT_GLSL,
    fragmentShader: SKY_DOME_FRAG_GLSL,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.renderOrder = -10;
  skyDome.frustumCulled = false;
  group.add(skyDome);

  // 2. Volumetric Moonlight God-Rays angled down through the mangrove canopy
  const rayGroup = new THREE.Group();
  const rayRand = mulberry32(44901);
  const raySpecs: Array<{
    mesh: THREE.Mesh;
    mat: THREE.ShaderMaterial;
    x: number;
    zOffset: number;
  }> = [];

  const rayGeo = new THREE.PlaneGeometry(1.8, 7.6);
  for (let i = 0; i < GOD_RAY_COUNT; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (1.55 + rayRand() * 3.4);
    const zOffset = -7.5 + (i / GOD_RAY_COUNT) * 14.5 + (rayRand() - 0.5) * 1.4;
    const seed = rayRand();
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: shared.uTime,
        uWorldReveal: shared.uWorldReveal,
        uFade: shared.uFade,
        uReducedMotion: shared.uReducedMotion,
        uSeed: { value: seed },
        uRoarFlash: { value: 0 },
      },
      vertexShader: GOD_RAY_VERT_GLSL,
      fragmentShader: GOD_RAY_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(rayGeo, mat);
    mesh.position.set(x, 3.25, zOffset);
    mesh.rotation.z = side * (0.20 + 0.14 * rayRand());
    mesh.rotation.y = (rayRand() - 0.5) * 0.85;
    mesh.frustumCulled = false;
    rayGroup.add(mesh);
    raySpecs.push({ mesh, mat, x, zOffset });
  }
  group.add(rayGroup);

  // 3. Drifting Luminous Mangrove Leaves & Magic Spores
  const leafRand = mulberry32(91234);
  const leafPos = new Float32Array(LEAF_PARTICLE_COUNT * 3);
  const leafAtt = new Float32Array(LEAF_PARTICLE_COUNT * 4);
  for (let i = 0; i < LEAF_PARTICLE_COUNT; i++) {
    leafAtt[4 * i] = leafRand();
    leafAtt[4 * i + 1] = leafRand();
    leafAtt[4 * i + 2] = leafRand();
    leafAtt[4 * i + 3] = leafRand();
  }
  const leafGeo = new THREE.BufferGeometry();
  leafGeo.setAttribute('position', new THREE.BufferAttribute(leafPos, 3));
  leafGeo.setAttribute('aLeaf', new THREE.BufferAttribute(leafAtt, 4));
  const leafUniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uTigerZ: { value: 0 },
    uRoarImpulse: { value: 0 },
    uRoarOrigin: { value: new THREE.Vector3() },
  };
  const leavesPoints = new THREE.Points(
    leafGeo,
    new THREE.ShaderMaterial({
      uniforms: leafUniforms,
      vertexShader: LEAVES_VERT_GLSL,
      fragmentShader: LEAVES_FRAG_GLSL,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  leavesPoints.frustumCulled = false;
  group.add(leavesPoints);

  return {
    group,
    update(_simTime, tigerRootZ, muzzlePos, _roarProgress, roarIntensity) {
      skyDome.position.set(0, 0, tigerRootZ);
      skyUniforms.uRoarFlash.value = roarIntensity * 0.45;

      // Wrap god-ray Z smoothly around tigerRootZ so moonlight beams continuously line the creek
      const span = 16.0;
      for (const spec of raySpecs) {
        const relZ = ((((spec.zOffset - tigerRootZ) % span) + span + span * 0.5) % span) - span * 0.5;
        spec.mesh.position.z = tigerRootZ + relZ;
        spec.mat.uniforms.uRoarFlash.value = roarIntensity * 0.45;
      }

      leafUniforms.uTigerZ.value = tigerRootZ;
      leafUniforms.uRoarImpulse.value = roarIntensity;
      (leafUniforms.uRoarOrigin.value as THREE.Vector3).copy(muzzlePos);
    },
  };
}
