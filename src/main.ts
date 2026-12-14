import './ui/styles.css';
import Lenis from 'lenis';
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
import { createSkyAndMagicSystem } from './engine/skyAndMagic';
import { createTideflatSystem } from './engine/tideflat';
import { loadBengalTiger, type AnatomyPinId } from './engine/tiger';
import { createVolumetricMistPass } from './engine/volumetricMist';
import { ScrollDirector } from './narrative/director';
import {
  PUGMARK_DECAY_SEC,
  REAL_WAKE_DECAY_SEC,
} from './shaders/tideflat.glsl';
import { mountDiegeticOverlay, type ProjectedPin } from './ui/overlay';

declare global {
  interface Window {
    __baghReady?: boolean;
    __baghDebug?: {
      ready: boolean;
      chapterIndex: number;
      scrollProgress: number;
      cursorRippleCount: number;
      roarCount: number;
      freeRoam: boolean;
      autoFreeRoam: boolean;
      slowMo: boolean;
      eyeContact: boolean;
      soundEnabled: boolean;
      dossierOpen: boolean;
      anatomyPinsVisible: boolean;
      reducedMotion: boolean;
    };
  }
}

const ANATOMY_PIN_IDS: readonly AnatomyPinId[] = ['skull', 'eyes', 'stripes', 'voice', 'paws'];

async function bootstrap(): Promise<void> {
  const stageEl = document.getElementById('webgl-stage')!;
  const uiRoot = document.getElementById('diegetic-ui')!;

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // Calibrated jewel-bright exposure so saffron fur, turquoise water & moonlit emerald canopy pop without blowing out!
  renderer.toneMappingExposure = 1.16;
  stageEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06131c);

  const camera = new THREE.PerspectiveCamera(
    38,
    window.innerWidth / Math.max(window.innerHeight, 1),
    0.04,
    110
  );

  const shared = createSharedUniforms();
  const wake = createWakeUniforms();

  const director = new ScrollDirector();
  const soundscape = new ProceduralSoundscape();

  // Single-clock silky Lenis smooth scroll (disabled cleanly under prefers-reduced-motion)
  let lenis: Lenis | null = null;
  let lastLenisScrollY = window.scrollY;
  let syncingExternalScroll = false;

  const syncLenisMode = (reduced: boolean): void => {
    if (reduced && lenis) {
      lenis.destroy();
      lenis = null;
    } else if (!reduced && !lenis) {
      lenis = new Lenis({
        autoRaf: false,
        lerp: 0.085,
        smoothWheel: true,
        wheelMultiplier: 0.92,
        touchMultiplier: 1.15,
      });
      lastLenisScrollY = window.scrollY;
      lenis.on('scroll', (instance: Lenis) => {
        lastLenisScrollY = instance.scroll;
        director.setTargetScrollProgress(clamp(instance.progress, 0, 1));
      });
    }
  };

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  director.setReducedMotion(reducedMotionQuery.matches);
  syncLenisMode(reducedMotionQuery.matches);
  reducedMotionQuery.addEventListener('change', (e) => {
    director.setReducedMotion(e.matches);
    syncLenisMode(e.matches);
  });

  const scrollToNormalizedProgress = (norm: number, smooth = true): void => {
    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      1
    );
    const targetY = clamp(norm, 0, 1) * maxScroll;
    if (lenis && smooth && !director.isReducedMotion()) {
      lenis.scrollTo(targetY, { duration: 1.05 });
    } else {
      window.scrollTo({
        top: targetY,
        behavior: smooth && !director.isReducedMotion() ? 'smooth' : 'auto',
      });
    }
  };

  const readWindowScrollProgress = (): number => {
    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      1
    );
    return clamp(window.scrollY / maxScroll, 0, 1);
  };

  let cursorRippleTotal = 0;
  let roarCount = 0;
  let anatomyPinsVisible = false;
  let simTime = 0;

  // Load resculpted ferocious Bengal tiger asset and build world systems
  const tiger = await loadBengalTiger('/bengal_tiger.glb', shared);
  scene.add(tiger.group);

  const skyMagic = createSkyAndMagicSystem(shared);
  scene.add(skyMagic.group);

  const tideflat = createTideflatSystem(shared, wake.uniforms);
  scene.add(tideflat.ground, tideflat.mesh, tideflat.splashPoints, tideflat.surfaceGlints);

  const mangroves = createMangroveEcosystem(shared, wake.uniforms);
  scene.add(mangroves.group, mangroves.reeds, mangroves.fireflies);

  const mist = createVolumetricMistPass(tiger, camera, shared);
  scene.add(mist.wakeEmbers);

  const post = createPostComposer(renderer, scene, camera, mist.pass);

  // OrbitControls for Chapter V, Drag Auto-Free-Roam, and manual Locked Free Roam
  const orbit = new OrbitControls(camera, renderer.domElement);
  renderer.domElement.style.touchAction = 'pan-y';
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.068;
  orbit.enablePan = false;
  orbit.minDistance = 1.10;
  orbit.maxDistance = 8.5;
  orbit.maxPolarAngle = Math.PI * 0.492;
  orbit.enabled = false;
  orbit.enableZoom = false;

  const triggerTigerRoar = (unlockAudio = true): void => {
    // Audio continues in real time even when the simulation caps long frames.
    const start = performance.now() / 1000;
    const take = roarCount % 2 === 0 ? 0 : 1;
    if (!tiger.triggerRoar(start, take)) return;
    roarCount++;

    // Ripple water violently underneath the tiger during the roar shockwave!
    const tz = tiger.rootZ();
    tideflat.addCursorRipple(0.0, tz + 0.55, 1.45, simTime);
    tideflat.addCursorRipple(0.28, tz + 0.30, 1.15, simTime);
    tideflat.addCursorRipple(-0.28, tz + 0.30, 1.15, simTime);

    if (unlockAudio) {
      void soundscape.unlockIfNotMuted().then((active) => {
        if (active) soundscape.triggerRoar(start, take);
      });
    } else if (soundscape.isEnabled()) {
      soundscape.triggerRoar(start, take);
    }
  };

  const overlay = mountDiegeticOverlay(uiRoot, {
    onSelectChapter(chapterIdx) {
      soundscape.onUiTick();
      const anchor = director.jumpToChapter(chapterIdx);
      scrollToNormalizedProgress(anchor, true);
    },
    onToggleEyeContact() {
      soundscape.onUiTick();
      const on = director.toggleEyeContact();
      if (on && soundscape.isEnabled()) soundscape.triggerGrowl();
    },
    onToggleSlowMo() {
      soundscape.onUiTick();
      director.toggleSlowMo();
    },
    onToggleFreeRoam() {
      soundscape.onUiTick();
      const locked = director.toggleFreeRoam();
      if (locked) {
        overlay.showHint('Free Roam locked · Drag to orbit, wheel to zoom, Esc to exit');
      }
    },
    onResumeStory() {
      soundscape.onUiTick();
      director.toggleFreeRoam(false);
      director.setFocusedAnatomyPin(null);
    },
    onToggleSound() {
      void soundscape.toggle();
    },
    onTriggerRoar() {
      triggerTigerRoar(true);
    },
    onToggleAnatomyPins() {
      soundscape.onUiTick();
      anatomyPinsVisible = !anatomyPinsVisible;
      if (!anatomyPinsVisible) {
        director.setFocusedAnatomyPin(null);
      }
    },
    onSelectAnatomyPin(pinId) {
      soundscape.onUiTick();
      anatomyPinsVisible = true;
      director.setFocusedAnatomyPin(pinId);
      if (pinId === 'voice') {
        triggerTigerRoar(false);
      }
    },
  });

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
    baseAperture = pixelH * 0.0024;

    post.setSize(w, h, dpr);
    tideflat.setSize(pixelW, pixelH);
  };

  window.addEventListener('resize', handleResize);
  handleResize();

  // Scroll & wheel arbitration: scrolling ALWAYS smoothly exits Auto Free Roam & resumes guided flow!
  // Also reconciles external native jumps (scrollbar drag, Home/End, window.scrollTo) into Lenis without fighting!
  director.setScrollProgress(readWindowScrollProgress(), true);
  window.addEventListener(
    'scroll',
    () => {
      if (lenis && !syncingExternalScroll && Math.abs(window.scrollY - lastLenisScrollY) > 6) {
        syncingExternalScroll = true;
        lastLenisScrollY = window.scrollY;
        lenis.scrollTo(window.scrollY, { immediate: true, force: true });
        syncingExternalScroll = false;
      }
      director.setTargetScrollProgress(readWindowScrollProgress());
    },
    { passive: true }
  );

  window.addEventListener(
    'wheel',
    (e) => {
      if (overlay.isDossierOpen() && (e.target as HTMLElement)?.closest('#dossier-drawer')) {
        return;
      }
      if (!director.isManualFreeRoam() && Math.abs(e.deltaY) > 2) {
        director.onUserScrollIntent();
      }
    },
    { passive: true }
  );

  // Keyboard shortcuts for desktop ergonomics & accessibility
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.key === 'r' || e.key === 'R') {
      triggerTigerRoar(true);
    } else if (e.key === 'm' || e.key === 'M') {
      void soundscape.toggle();
    } else if (e.key === 'i' || e.key === 'I') {
      if (overlay.isDossierOpen()) overlay.closeDossier();
      else overlay.openDossier();
    } else if (e.key === 'Escape') {
      if (overlay.isDossierOpen()) overlay.closeDossier();
      else {
        director.toggleFreeRoam(false);
        director.setFocusedAnatomyPin(null);
      }
    } else if (e.key >= '1' && e.key <= '5') {
      const idx = Number(e.key) - 1;
      const anchor = director.jumpToChapter(idx);
      scrollToNormalizedProgress(anchor, true);
    }
  });

  // Pointer arbitration:
  //  - Drag (> 8px) anywhere on the 3D stage -> automatically engage 360° Auto Free Roam (zero camera jump!)
  //  - Click tiger head -> full ferocious roar!
  //  - Click tiger flank -> golden-cyan pelt ripple + low growl + gaze lock!
  //  - Click water -> luminous Noctiluca ripple + curiosity gaze!
  //  - Desktop hover -> subtle predator gaze & firefly magnetic attraction!
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const waterHit = new THREE.Vector3();
  const curiosityTarget = new THREE.Vector3();
  const hoverWorldPos = new THREE.Vector4(0, 0, 0, 0);
  let curiosityUntilSimTime = -1;
  let lastHoverAtSimTime = -99;

  let pointerDown = false;
  let downX = 0;
  let downY = 0;
  let prevX = 0;
  let prevY = 0;
  let movedSq = 0;
  let autoRoamTriggeredThisDrag = false;
  let activePointerType = 'mouse';

  const setPointerRay = (clientX: number, clientY: number): void => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointerNdc.set(
      ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
      -(((clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1)
    );
    raycaster.setFromCamera(pointerNdc, camera);
  };

  renderer.domElement.addEventListener('pointerdown', (e) => {
    pointerDown = true;
    downX = prevX = e.clientX;
    downY = prevY = e.clientY;
    movedSq = 0;
    autoRoamTriggeredThisDrag = false;
    activePointerType = e.pointerType || 'mouse';
  });

  window.addEventListener('pointermove', (e) => {
    // Desktop hover: gently draw fireflies & show clickable cursor when hovering over the tiger
    if (!pointerDown && e.pointerType === 'mouse' && e.target === renderer.domElement) {
      setPointerRay(e.clientX, e.clientY);
      const hitTiger = tiger.hitTest(raycaster);
      stageEl.classList.toggle('tiger-hover', hitTiger !== null);
      if (raycaster.ray.intersectPlane(waterPlane, waterHit)) {
        const tz = tiger.rootZ();
        if (Math.hypot(waterHit.x, waterHit.z - tz) < 12.0) {
          hoverWorldPos.set(waterHit.x, 0.55, waterHit.z, 1.0);
          lastHoverAtSimTime = simTime;
        }
      }
      return;
    }

    if (!pointerDown) return;
    const dx = e.clientX - downX;
    const dy = e.clientY - downY;
    const stepDx = e.clientX - prevX;
    const stepDy = e.clientY - prevY;
    prevX = e.clientX;
    prevY = e.clientY;
    movedSq = dx * dx + dy * dy;

    // Automatic Free Roam on drag!
    // On touch devices, engage Auto Free Roam on horizontal/deliberate lateral drag so vertical swipe scrolls cleanly.
    const isIntentionalOrbitDrag =
      activePointerType === 'touch'
        ? Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.25
        : movedSq > 64;

    if (isIntentionalOrbitDrag && !autoRoamTriggeredThisDrag && !director.isOrbitEnabled()) {
      autoRoamTriggeredThisDrag = true;
      director.enterAutoFreeRoam();
      orbit.enabled = true;
      overlay.showHint('Free Roam active · Scroll anytime to return to story');
    }

    // If Auto Free Roam just activated mid-gesture (after OrbitControls missed initial pointerdown),
    // orbit smoothly around orbit.target using client-delta spherical rotation so the VERY FIRST drag responds immediately!
    if (autoRoamTriggeredThisDrag && director.isAutoFreeRoam()) {
      const offset = camera.position.clone().sub(orbit.target);
      const sph = new THREE.Spherical().setFromVector3(offset);
      sph.theta -= stepDx * 0.0065;
      sph.phi = clamp(sph.phi - stepDy * 0.005, 0.14, Math.PI * 0.485);
      offset.setFromSpherical(sph);
      camera.position.copy(orbit.target).add(offset);
      camera.lookAt(orbit.target);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (!pointerDown) return;
    pointerDown = false;
    autoRoamTriggeredThisDrag = false;

    // Clean click / tap (< 8px drag) onto the 3D stage
    if (movedSq < 64 && e.target === renderer.domElement) {
      setPointerRay(e.clientX, e.clientY);

      // 1. Direct interactive hit on the Bengal tiger!
      const tigerHit = tiger.hitTest(raycaster);
      if (tigerHit) {
        if (tigerHit.zone === 'head') {
          triggerTigerRoar(true);
          overlay.showHint('Bengal Tiger Roar · 18 Hz infrasonic wave');
          return;
        }
        if (tigerHit.zone === 'flank') {
          tiger.triggerPeltRipple(tigerHit.point, simTime);
          curiosityTarget.copy(camera.position);
          curiosityUntilSimTime = simTime + 2.8;
          void soundscape.unlockIfNotMuted().then((active) => {
            if (active) soundscape.triggerGrowl();
          });
          overlay.showHint('Bioluminescent pelt ripple · Territorial growl');
          return;
        }
        if (tigerHit.zone === 'paw') {
          tideflat.addCursorRipple(tigerHit.point.x, tigerHit.point.z, 1.35, simTime);
          cursorRippleTotal++;
          curiosityTarget.set(tigerHit.point.x, 0.08, tigerHit.point.z);
          curiosityUntilSimTime = simTime + 2.4;
          soundscape.onWaterRippleTap();
          return;
        }
      }

      // 2. Otherwise click onto the tidal water spawns a luminous Noctiluca ripple + tiger curiosity glance!
      if (raycaster.ray.intersectPlane(waterPlane, waterHit)) {
        const tz = tiger.rootZ();
        if (Math.hypot(waterHit.x, waterHit.z - tz) < 24.0) {
          tideflat.addCursorRipple(waterHit.x, waterHit.z, 1.25, simTime);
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
  const projVec = new THREE.Vector3();
  const projectedPins: ProjectedPin[] = ANATOMY_PIN_IDS.map((id) => ({
    id,
    x: 0,
    y: 0,
    visible: false,
  }));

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

  renderer.setAnimationLoop((nowMs) => {
    if (isTabHidden) return;

    // Drive single-clock Lenis smooth scroll in lockstep with WebGL render frame
    if (lenis && !director.isManualFreeRoam()) {
      lenis.raf(nowMs);
    }

    const dt = Math.min(clock.getDelta(), 0.1);
    simTime += dt;
    shared.uTime.value = simTime;

    const state = director.update(dt);
    shared.uWorldReveal.value = state.worldReveal;
    shared.uReducedMotion.value = state.reducedMotion ? 1 : 0;

    // 1. Advance zero-slip Bengal tiger locomotion, jaw roar, & paw touchdown events
    tiger.update(simTime, dt, {
      roarTime: performance.now() / 1000,
      speedScale: state.speedScale,
      breathIntensity: state.breathIntensity,
    });
    const roar = tiger.roarState();

    const recentTouchdowns = tiger.consumeRecentTouchdowns();
    for (const evt of recentTouchdowns) {
      soundscape.onPawTouchdown(evt, state.speedScale);
    }
    soundscape.update(simTime, camera.position.y, state.speedScale, state.worldReveal);

    // 2. Camera Rig Arbitration: Guided 5-Chapter Choreography vs. Drag Auto-Free-Roam vs. Locked Free Roam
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
      const portraitDistScale = aspect < 1 ? 1 + 0.80 * (1 - aspect) : 1;
      const drag = director.getDragOffsets();
      const yaw = (aspect < 1 ? state.yaw * 0.82 : state.yaw) + drag.yaw;
      const dist = state.distance * portraitDistScale;
      const camH = Math.max(0.12, state.height + drag.pitch * 0.65);

      desiredLookTarget.set(0, state.targetY, curRootZ + state.targetZOffset);
      const maxLateralX = aspect < 1 ? 2.15 : 99;
      desiredCamPos.set(
        clamp(Math.sin(yaw) * dist, -maxLateralX, maxLateralX),
        camH,
        desiredLookTarget.z + Math.cos(yaw) * dist
      );

      // Subtle visceral roar acoustic micro-shake (disabled under prefers-reduced-motion)
      if (roar.intensity > 0.05 && !state.reducedMotion) {
        const shake = 0.006 * roar.intensity ** 2;
        desiredCamPos.x += Math.sin(simTime * 48.0) * shake;
        desiredCamPos.y += Math.cos(simTime * 57.0) * shake * 0.7;
      }

      const camSmooth = 1 - Math.exp(-(state.reducedMotion ? 12 : 6.2) * dt);
      camera.position.z += dz;
      orbit.target.z += dz;
      camera.position.lerp(desiredCamPos, camSmooth);
      orbit.target.lerp(desiredLookTarget, camSmooth);
      camera.lookAt(orbit.target);
    }
    wasOrbitActive = orbitActive;
    camera.updateMatrixWorld();

    // 3. Tiger Gaze Tracking (strict viewer eye-contact lock when Eye Contact is active or in Chapter I/V)
    const manualEyeLock = director.isManualEyeContact();
    const strongEyeContact = manualEyeLock || state.eyeContact >= 0.55;
    const curiosityActive = !manualEyeLock && simTime < curiosityUntilSimTime;
    const hoverFresh = simTime - lastHoverAtSimTime < 1.6 && !state.reducedMotion;
    hoverWorldPos.w = hoverFresh ? smoothstep(1.6, 0.2, simTime - lastHoverAtSimTime) : 0;

    if (strongEyeContact && !curiosityActive) {
      tiger.lookAt(camera.position, manualEyeLock ? 1.0 : state.eyeContact, simTime);
    } else if (curiosityActive) {
      const curiosityFade = smoothstep(curiosityUntilSimTime, curiosityUntilSimTime - 0.5, simTime);
      gazeTarget.copy(camera.position).lerp(curiosityTarget, curiosityFade);
      tiger.lookAt(gazeTarget, Math.max(state.eyeContact, 0.88 * curiosityFade), simTime);
    } else if (hoverFresh && !strongEyeContact) {
      gazeTarget.set(hoverWorldPos.x * 0.6, 0.65, hoverWorldPos.z);
      tiger.lookAt(gazeTarget, Math.max(state.eyeContact, 0.42 * hoverWorldPos.w), simTime);
    } else {
      tiger.lookAt(camera.position, state.eyeContact, simTime);
    }

    // 4. Optical Depth-of-Field Focus & Magical World Ecosystem Sync
    const headPos = tiger.headWorldPos();
    const muzzlePos = tiger.muzzleWorldPos();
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

    skyMagic.update(simTime, curRootZ, muzzlePos, roar.progress, roar.intensity);

    tigerWaterPos.set(0, 0, curRootZ);
    tideflat.update(simTime, tigerWaterPos, pawRipples, realWake, pugmarks);
    mangroves.update(curRootZ, headPos, camera, isMobileViewport, tiger.glints, {
      roarOrigin: muzzlePos,
      roarImpulse: roar.intensity,
      pointerAttract: hoverWorldPos,
    });
    mist.update(
      simTime,
      [...tideflat.getCursorRipples(simTime, 2.6), ...pawRipples].sort((a, b) => a[2] - b[2]),
      state.wakeIntensity,
      roar.intensity
    );

    // 5. Half-Res Planar Tidal Reflection -> Volumetric Mist -> UnrealBloom -> Bright Filmic Grade
    tideflat.reflect(renderer, scene, camera);
    const entryFade = smoothstep(0, 0.42, simTime);
    shared.uFade.value = 1.0;
    post.update(simTime, entryFade, state.reducedMotion, roar.intensity);
    post.composer.render();

    // 6. Project 3D Interactive Anatomy Pins when enabled
    const focusedPin = director.getFocusedAnatomyPin();
    const showPins = anatomyPinsVisible && !focusedPin && !roar.active;
    if (showPins) {
      const anchors = tiger.getAnatomyAnchors();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      for (let i = 0; i < ANATOMY_PIN_IDS.length; i++) {
        const id = ANATOMY_PIN_IDS[i];
        projVec.copy(anchors[id]).project(camera);
        const inFront = projVec.z > -1 && projVec.z < 1;
        const sx = (projVec.x * 0.5 + 0.5) * vw;
        const sy = (-projVec.y * 0.5 + 0.5) * vh;
        projectedPins[i].x = clamp(sx, 68, vw - 86);
        projectedPins[i].y = clamp(sy, 74, vh - 120);
        projectedPins[i].visible = inFront;
      }
    }
    overlay.updateAnatomyPins(projectedPins, showPins);

    // 7. Sync Diegetic Monograph UI & Debug Telemetry
    overlay.renderState(state, {
      manualFreeRoam: director.isManualFreeRoam(),
      autoFreeRoam: director.isAutoFreeRoam(),
      manualSlowMo: director.isManualSlowMo(),
      manualEyeContact: director.isManualEyeContact(),
      soundEnabled: soundscape.isEnabled(),
      roarActive: roar.active,
      anatomyPinsVisible,
      focusedPinId: focusedPin,
      spectrum: soundscape.getSpectrumLevels(),
    });

    window.__baghDebug = {
      ready: true,
      chapterIndex: state.chapterIndex,
      scrollProgress: state.progress,
      cursorRippleCount: cursorRippleTotal,
      roarCount,
      freeRoam: director.isManualFreeRoam(),
      autoFreeRoam: director.isAutoFreeRoam(),
      slowMo: director.isManualSlowMo(),
      eyeContact: director.isManualEyeContact(),
      soundEnabled: soundscape.isEnabled(),
      dossierOpen: overlay.isDossierOpen(),
      anatomyPinsVisible,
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
