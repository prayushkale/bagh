import './ui/styles.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ProceduralSoundscape } from './audio/soundscape';
import { createPostComposer } from './engine/composer';
import { createMangroveEcosystem } from './engine/mangroves';
import {
  clamp,
  createSharedUniforms,
  createWakeUniforms,
  smoothstep,
} from './engine/math';
import { createTideflatSystem } from './engine/tideflat';
import { loadBengalTiger } from './engine/tiger';
import { createVolumetricMistPass } from './engine/volumetricMist';
import { ScrollDirector } from './narrative/director';
import {
  PUGMARK_DECAY_SEC,
  REAL_WAKE_DECAY_SEC,
} from './shaders/tideflat.glsl';
import { mountDiegeticOverlay } from './ui/overlay';

declare global {
  interface Window {
    __baghReady?: boolean;
    __baghDebug?: {
      ready: boolean;
      chapterIndex: number;
      scrollProgress: number;
      cursorRippleCount: number;
      freeRoam: boolean;
      slowMo: boolean;
      eyeContact: boolean;
      soundEnabled: boolean;
      reducedMotion: boolean;
    };
  }
}

async function bootstrap(): Promise<void> {
  const stageEl = document.getElementById('webgl-stage')!;
  const uiRoot = document.getElementById('diegetic-ui')!;

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  stageEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x020306);

  const camera = new THREE.PerspectiveCamera(
    38,
    window.innerWidth / Math.max(window.innerHeight, 1),
    0.04,
    95
  );

  const shared = createSharedUniforms();
  const wake = createWakeUniforms();

  const director = new ScrollDirector();
  const soundscape = new ProceduralSoundscape();

  // Reduced-motion media query binding
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  director.setReducedMotion(reducedMotionQuery.matches);
  reducedMotionQuery.addEventListener('change', (e) => {
    director.setReducedMotion(e.matches);
  });

  const scrollToNormalizedProgress = (norm: number, smooth = true): void => {
    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      1
    );
    window.scrollTo({
      top: clamp(norm, 0, 1) * maxScroll,
      behavior: smooth && !director.isReducedMotion() ? 'smooth' : 'auto',
    });
  };

  const readWindowScrollProgress = (): number => {
    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      1
    );
    return clamp(window.scrollY / maxScroll, 0, 1);
  };

  let cursorRippleTotal = 0;

  const overlay = mountDiegeticOverlay(uiRoot, {
    onSelectChapter(chapterIdx) {
      const anchor = director.jumpToChapter(chapterIdx);
      scrollToNormalizedProgress(anchor, true);
    },
    onToggleEyeContact() {
      director.toggleEyeContact();
    },
    onToggleSlowMo() {
      director.toggleSlowMo();
    },
    onToggleFreeRoam() {
      director.toggleFreeRoam();
    },
    onToggleSound() {
      void soundscape.toggle();
    },
  });

  // Load rigged Bengal tiger asset and build world systems
  const tiger = await loadBengalTiger('/bengal_tiger.glb', shared);
  scene.add(tiger.group);

  const tideflat = createTideflatSystem(shared, wake.uniforms);
  scene.add(tideflat.ground, tideflat.mesh, tideflat.splashPoints, tideflat.surfaceGlints);

  const mangroves = createMangroveEcosystem(shared, wake.uniforms);
  scene.add(mangroves.group, mangroves.reeds, mangroves.fireflies);

  const mist = createVolumetricMistPass(tiger, camera, shared);
  scene.add(mist.wakeEmbers);

  const post = createPostComposer(renderer, scene, camera, mist.pass);

  // OrbitControls for Chapter V and manual Free Roam
  // Note: OrbitControls constructor sets inline canvas.style.touchAction = 'none';
  // immediately restore 'pan-y' so touch vertical scrolling works across Chapters I-V!
  const orbit = new OrbitControls(camera, renderer.domElement);
  renderer.domElement.style.touchAction = 'pan-y';
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.065;
  orbit.enablePan = false;
  orbit.minDistance = 1.05;
  orbit.maxDistance = 8.5;
  orbit.maxPolarAngle = Math.PI * 0.492;
  orbit.enabled = false;
  orbit.enableZoom = false;

  let baseAperture = 10;
  let isMobileViewport = window.innerWidth < 768;

  const handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, 1);
    isMobileViewport = w < 768;
    const dpr = Math.min(window.devicePixelRatio || 1, isMobileViewport ? 1.75 : 2.0);

    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    const pixelH = h * dpr;
    const pixelW = w * dpr;
    shared.uProj.value =
      pixelH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));
    baseAperture = pixelH * 0.0028;

    post.setSize(w, h, dpr);
    tideflat.setSize(pixelW, pixelH);
  };

  window.addEventListener('resize', handleResize);
  handleResize();

  // Scroll listener
  director.setScrollProgress(readWindowScrollProgress(), true);
  window.addEventListener(
    'scroll',
    () => {
      director.setTargetScrollProgress(readWindowScrollProgress());
    },
    { passive: true }
  );

  // Pointer drag parallax (Chapters I-IV) + Raycast water-click Noctiluca ripples + Tiger curiosity gaze
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const waterHit = new THREE.Vector3();
  const curiosityTarget = new THREE.Vector3();
  let curiosityUntilSimTime = -1;

  let pointerDown = false;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  let movedSq = 0;

  let simTime = 0;

  renderer.domElement.addEventListener('pointerdown', (e) => {
    pointerDown = true;
    downX = lastX = e.clientX;
    downY = lastY = e.clientY;
    movedSq = 0;
  });

  window.addEventListener('pointermove', (e) => {
    if (!pointerDown) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    movedSq = (e.clientX - downX) ** 2 + (e.clientY - downY) ** 2;

    if (!director.isOrbitEnabled()) {
      director.addDragParallax(-dx * 0.0028, dy * 0.0018);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (!pointerDown) return;
    pointerDown = false;

    // Clean click/tap (< 8px drag) onto the water plane spawns a live Noctiluca cyan ripple!
    if (movedSq < 64 && e.target === renderer.domElement) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.set(
        ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
        -(((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1)
      );
      raycaster.setFromCamera(pointerNdc, camera);
      if (raycaster.ray.intersectPlane(waterPlane, waterHit)) {
        const tz = tiger.rootZ();
        if (Math.hypot(waterHit.x, waterHit.z - tz) < 24.0) {
          tideflat.addCursorRipple(waterHit.x, waterHit.z, 1.15, simTime);
          cursorRippleTotal++;
          curiosityTarget.set(waterHit.x, 0.10, waterHit.z);
          curiosityUntilSimTime = simTime + 2.6;
          soundscape.onWaterRippleTap();
        }
      }
    }
  });

  // Tab hide pause & clean WebAudio mute/resume
  let isTabHidden = document.hidden;
  const clock = new THREE.Clock();

  document.addEventListener('visibilitychange', () => {
    isTabHidden = document.hidden;
    soundscape.setTabHidden(isTabHidden);
    if (!isTabHidden) {
      clock.getDelta();
    }
  });

  // Initialize camera tracking state
  let lastRootZ = tiger.rootZ();
  let wasOrbitActive = false;
  const desiredCamPos = new THREE.Vector3();
  const desiredLookTarget = new THREE.Vector3();
  const gazeTarget = new THREE.Vector3();
  const tigerWaterPos = new THREE.Vector3();
  const tigerBodyPos = new THREE.Vector3();

  // Position camera immediately for initial frame
  {
    const init = director.getEffectiveState();
    const aspect = camera.aspect;
    const distScale = aspect < 1 ? 1 + 0.68 * (1 - aspect) : 1;
    const yaw = aspect < 1 ? init.yaw * 0.8 : init.yaw;
    const dist = init.distance * distScale;
    orbit.target.set(0, init.targetY, lastRootZ + init.targetZOffset);
    camera.position.set(
      Math.sin(yaw) * dist,
      init.height,
      orbit.target.z + Math.cos(yaw) * dist
    );
    camera.lookAt(orbit.target);
  }

  let frameRendered = false;

  renderer.setAnimationLoop(() => {
    if (isTabHidden) return;

    const dt = Math.min(clock.getDelta(), 0.1);
    simTime += dt;
    shared.uTime.value = simTime;

    const state = director.update(dt);
    shared.uWorldReveal.value = state.worldReveal;
    shared.uReducedMotion.value = state.reducedMotion ? 1 : 0;

    // 1. Advance zero-slip Bengal tiger locomotion & paw touchdown events
    tiger.update(simTime, dt, {
      speedScale: state.speedScale,
      breathIntensity: state.breathIntensity,
    });

    const recentTouchdowns = tiger.consumeRecentTouchdowns();
    for (const evt of recentTouchdowns) {
      soundscape.onPawTouchdown(evt, state.speedScale);
    }
    soundscape.update(simTime, camera.position.y, state.speedScale);

    // 2. Camera Rig Arbitration: Guided 5-Chapter Choreography vs. 360 OrbitControls
    const curRootZ = tiger.rootZ();
    const dz = curRootZ - lastRootZ;
    lastRootZ = curRootZ;

    const orbitActive = director.isOrbitEnabled();
    const wheelZoomActive = director.isWheelZoomEnabled();
    const manualFreeRoam = director.isManualFreeRoam();
    orbit.enabled = orbitActive;
    orbit.enableZoom = wheelZoomActive;
    renderer.domElement.style.touchAction = manualFreeRoam ? 'none' : 'pan-y';
    stageEl.classList.toggle('orbit-active', orbitActive);
    stageEl.classList.toggle('free-roam-active', manualFreeRoam);

    if (orbitActive) {
      if (!wasOrbitActive) {
        orbit.target.set(0, state.targetY, curRootZ + state.targetZOffset);
      } else {
        camera.position.z += dz;
        orbit.target.z += dz;
      }
      orbit.update();
    } else {
      const aspect = camera.aspect;
      const portraitDistScale = aspect < 1 ? 1 + 0.85 * (1 - aspect) : 1;
      const drag = director.getDragOffsets();
      const yaw = (aspect < 1 ? state.yaw * 0.82 : state.yaw) + drag.yaw;
      const dist = state.distance * portraitDistScale;
      const camH = Math.max(0.10, state.height + drag.pitch * 0.65);

      desiredLookTarget.set(0, state.targetY, curRootZ + state.targetZOffset);
      // On narrow mobile portrait viewports, keep lateral camera inside the mangrove creek-bank corridor (|x| <= 2.15 m)
      const maxLateralX = aspect < 1 ? 2.15 : 99;
      desiredCamPos.set(
        clamp(Math.sin(yaw) * dist, -maxLateralX, maxLateralX),
        camH,
        desiredLookTarget.z + Math.cos(yaw) * dist
      );

      const camSmooth = 1 - Math.exp(-(state.reducedMotion ? 12 : 6.5) * dt);
      camera.position.z += dz;
      orbit.target.z += dz;
      camera.position.lerp(desiredCamPos, camSmooth);
      orbit.target.lerp(desiredLookTarget, camSmooth);
      camera.lookAt(orbit.target);
    }
    wasOrbitActive = orbitActive;
    camera.updateMatrixWorld();

    // 3. Tiger Gaze Tracking (curiosity water splash or eye-contact camera lock)
    const curiosityActive = simTime < curiosityUntilSimTime;
    if (curiosityActive) {
      const curiosityFade = smoothstep(curiosityUntilSimTime, curiosityUntilSimTime - 0.5, simTime);
      gazeTarget.copy(camera.position).lerp(curiosityTarget, curiosityFade);
      tiger.lookAt(gazeTarget, Math.max(state.eyeContact, 0.85 * curiosityFade), simTime);
    } else {
      tiger.lookAt(camera.position, state.eyeContact, simTime);
    }

    // 4. Optical Depth-of-Field Focus & World Ecosystem Sync
    const headPos = tiger.headWorldPos();
    shared.uFocus.value = Math.max(
      0.35,
      camera.position.distanceTo(headPos) * state.focusBias
    );
    shared.uAperture.value = baseAperture * state.apertureScale;

    const pawRipples = tiger.ripples(simTime, 2.6, true);
    const realWake = tiger.ripples(simTime, REAL_WAKE_DECAY_SEC, true);
    const pugmarks = tiger.ripples(simTime, PUGMARK_DECAY_SEC, true);

    tigerBodyPos.set(0, 0.48, curRootZ + 0.12);
    wake.update(tigerBodyPos, tiger.ripples(simTime, 3.2, true));

    tigerWaterPos.set(0, 0, curRootZ);
    tideflat.update(simTime, tigerWaterPos, pawRipples, realWake, pugmarks);
    mangroves.update(curRootZ, headPos, camera, isMobileViewport, tiger.glints);
    mist.update(
      simTime,
      [...tideflat.getCursorRipples(simTime, 2.6), ...pawRipples].sort((a, b) => a[2] - b[2]),
      state.wakeIntensity
    );

    // 5. Half-Res Planar Tidal Reflection -> Volumetric Mist -> UnrealBloom -> Film Grade
    tideflat.reflect(renderer, scene, camera);
    const entryFade = smoothstep(0, 0.45, simTime);
    shared.uFade.value = 1.0;
    post.update(simTime, entryFade, state.reducedMotion);
    post.composer.render();

    // 6. Sync Diegetic Typography & Debug Telemetry
    overlay.renderState(state, {
      manualFreeRoam: director.isManualFreeRoam(),
      manualSlowMo: director.isManualSlowMo(),
      manualEyeContact: director.isManualEyeContact(),
      soundEnabled: soundscape.isEnabled(),
    });

    window.__baghDebug = {
      ready: true,
      chapterIndex: state.chapterIndex,
      scrollProgress: state.progress,
      cursorRippleCount: cursorRippleTotal,
      freeRoam: director.isManualFreeRoam(),
      slowMo: director.isManualSlowMo(),
      eyeContact: director.isManualEyeContact(),
      soundEnabled: soundscape.isEnabled(),
      reducedMotion: state.reducedMotion,
    };

    if (!frameRendered) {
      frameRendered = true;
      window.__baghReady = true;
      overlay.hideLoading();
    }
  });
}

void bootstrap().catch((err) => {
  console.error('[BAGH] Fatal initialization error:', err);
});
