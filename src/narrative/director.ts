import { CHAPTERS } from './chapters';
import { clamp, lerp, smoothstep } from '../engine/math';

export const AUTO_ORBIT_SCROLL_THRESHOLD = 0.88;

export interface EvaluatedNarrativeState {
  progress: number;
  chapterIndex: number;
  chapterBlend: number;
  yaw: number;
  height: number;
  distance: number;
  targetY: number;
  targetZOffset: number;
  apertureScale: number;
  focusBias: number;
  speedScale: number;
  worldReveal: number;
  eyeContact: number;
  breathIntensity: number;
  wakeIntensity: number;
  autoOrbit: boolean;
  reducedMotion: boolean;
}

interface KeyframeStop {
  p: number;
  ch: number;
}

const KEYFRAME_STOPS: readonly KeyframeStop[] = [
  { p: 0.0, ch: 0 },
  { p: 0.14, ch: 0 },
  { p: 0.26, ch: 1 },
  { p: 0.36, ch: 1 },
  { p: 0.48, ch: 2 },
  { p: 0.58, ch: 2 },
  { p: 0.70, ch: 3 },
  { p: 0.80, ch: 3 },
  { p: 0.90, ch: 4 },
  { p: 1.0, ch: 4 },
];

/**
 * Pure continuous scroll state evaluator across s in [0, 1].
 * Plateaus cleanly inside each chapter's core window (e.g. speedScale === 0.28 at 0.53)
 * and transitions via C1 Hermite smoothstep between chapters.
 */
export function evaluateScrollState(
  rawProgress: number,
  reducedMotion = false
): EvaluatedNarrativeState {
  const progress = clamp(Number.isFinite(rawProgress) ? rawProgress : 0, 0, 1);

  let chapterIndex = CHAPTERS.length - 1;
  for (let i = 0; i < CHAPTERS.length; i++) {
    const [start, end] = CHAPTERS[i].range;
    if (progress >= start && (progress < end || i === CHAPTERS.length - 1)) {
      chapterIndex = i;
      break;
    }
  }

  // Find surrounding keyframe stops for smooth plateau-and-glide interpolation
  let segIdx = 0;
  for (let i = 0; i < KEYFRAME_STOPS.length - 1; i++) {
    if (progress >= KEYFRAME_STOPS[i].p && progress <= KEYFRAME_STOPS[i + 1].p) {
      segIdx = i;
      break;
    }
  }

  const stopA = KEYFRAME_STOPS[segIdx];
  const stopB = KEYFRAME_STOPS[segIdx + 1];
  const rawT =
    stopB.p > stopA.p ? (progress - stopA.p) / (stopB.p - stopA.p) : 0;
  const t = smoothstep(0, 1, rawT);

  const chA = CHAPTERS[stopA.ch];
  const chB = CHAPTERS[stopB.ch];

  // Within Chapter I (0.0 -> 0.14), let worldReveal warm gradually from 0.34 -> 0.58
  const ch1Warm = progress < 0.20 ? smoothstep(0.0, 0.18, progress) * 0.24 : 0;

  let yaw = lerp(chA.camera.yaw, chB.camera.yaw, t);
  let height = lerp(chA.camera.height, chB.camera.height, t);
  let distance = lerp(chA.camera.distance, chB.camera.distance, t);
  const targetY = lerp(chA.camera.targetY, chB.camera.targetY, t);
  const targetZOffset = lerp(chA.camera.targetZOffset, chB.camera.targetZOffset, t);
  const apertureScale = lerp(chA.camera.apertureScale, chB.camera.apertureScale, t);
  const focusBias = lerp(chA.camera.focusBias, chB.camera.focusBias, t);

  const speedScale = lerp(chA.sim.speedScale, chB.sim.speedScale, t);
  const worldReveal = clamp(
    lerp(chA.sim.worldReveal, chB.sim.worldReveal, t) + ch1Warm,
    0.12,
    1.0
  );
  const eyeContact = lerp(chA.sim.eyeContact, chB.sim.eyeContact, t);
  const breathIntensity = lerp(chA.sim.breathIntensity, chB.sim.breathIntensity, t);
  const wakeIntensity = lerp(chA.sim.wakeIntensity, chB.sim.wakeIntensity, t);

  if (reducedMotion) {
    // Damp wide lateral camera swings while keeping framing distinct & steady
    yaw *= 0.62;
    height = lerp(height, 0.54, 0.25);
    distance = lerp(distance, 2.95, 0.2);
  }
  const effectiveSpeedScale = reducedMotion ? Math.min(speedScale, 0.65) : speedScale;

  const [cStart, cEnd] = CHAPTERS[chapterIndex].range;
  const chapterMid = (cStart + cEnd) * 0.5;
  const halfSpan = Math.max((cEnd - cStart) * 0.5, 0.05);
  const chapterBlend = 1 - clamp(Math.abs(progress - chapterMid) / halfSpan, 0, 1) * 0.35;

  return {
    progress,
    chapterIndex,
    chapterBlend,
    yaw,
    height,
    distance,
    targetY,
    targetZOffset,
    apertureScale: reducedMotion ? apertureScale * 0.75 : apertureScale,
    focusBias,
    speedScale: effectiveSpeedScale,
    worldReveal,
    eyeContact,
    breathIntensity,
    wakeIntensity,
    autoOrbit: progress >= AUTO_ORBIT_SCROLL_THRESHOLD,
    reducedMotion,
  };
}

export class ScrollDirector {
  private targetProgress = 0;
  private smoothedProgress = 0;
  private manualFreeRoam = false;
  private manualSlowMo = false;
  private manualEyeContact = false;
  private reducedMotion = false;
  private dragYawOffset = 0;
  private dragPitchOffset = 0;
  private targetDragYaw = 0;
  private targetDragPitch = 0;

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  setScrollProgress(progress: number, immediate = true): void {
    this.targetProgress = clamp(progress, 0, 1);
    if (immediate) {
      this.smoothedProgress = this.targetProgress;
    }
  }

  setTargetScrollProgress(progress: number): void {
    this.targetProgress = clamp(progress, 0, 1);
  }

  getScrollProgress(): number {
    return this.smoothedProgress;
  }

  update(dt: number): EvaluatedNarrativeState {
    const rate = this.reducedMotion ? 10.0 : 5.5;
    const alpha = 1 - Math.exp(-rate * Math.max(dt, 0));
    this.smoothedProgress = lerp(this.smoothedProgress, this.targetProgress, alpha);

    // Smoothly damp pointer-drag parallax in guided Chapters I-IV
    const dragAlpha = 1 - Math.exp(-7.5 * Math.max(dt, 0));
    this.dragYawOffset = lerp(this.dragYawOffset, this.targetDragYaw, dragAlpha);
    this.dragPitchOffset = lerp(this.dragPitchOffset, this.targetDragPitch, dragAlpha);
    // Gentle spring-back toward composed chapter angle
    const relax = Math.exp(-0.65 * Math.max(dt, 0));
    this.targetDragYaw *= relax;
    this.targetDragPitch *= relax;

    return this.getEffectiveState();
  }

  addDragParallax(deltaYawRad: number, deltaPitchRad: number): void {
    if (this.isOrbitEnabled()) return;
    this.targetDragYaw = clamp(this.targetDragYaw + deltaYawRad, -0.36, 0.36);
    this.targetDragPitch = clamp(this.targetDragPitch + deltaPitchRad, -0.18, 0.18);
  }

  getDragOffsets(): { yaw: number; pitch: number } {
    return { yaw: this.dragYawOffset, pitch: this.dragPitchOffset };
  }

  toggleFreeRoam(force?: boolean): boolean {
    this.manualFreeRoam = force !== undefined ? force : !this.manualFreeRoam;
    if (!this.manualFreeRoam) {
      this.targetDragYaw = 0;
      this.targetDragPitch = 0;
    }
    return this.manualFreeRoam;
  }

  isManualFreeRoam(): boolean {
    return this.manualFreeRoam;
  }

  toggleSlowMo(force?: boolean): boolean {
    this.manualSlowMo = force !== undefined ? force : !this.manualSlowMo;
    return this.manualSlowMo;
  }

  isManualSlowMo(): boolean {
    return this.manualSlowMo;
  }

  toggleEyeContact(force?: boolean): boolean {
    this.manualEyeContact = force !== undefined ? force : !this.manualEyeContact;
    return this.manualEyeContact;
  }

  isManualEyeContact(): boolean {
    return this.manualEyeContact;
  }

  /**
   * OrbitControls drag rotation is active in Chapter V (>= 0.88) OR when manually toggled on.
   */
  isOrbitEnabled(): boolean {
    return this.manualFreeRoam || this.smoothedProgress >= AUTO_ORBIT_SCROLL_THRESHOLD;
  }

  /**
   * Wheel zoom is ONLY handed to OrbitControls when manual Free Roam is explicitly toggled on,
   * so visitors scrolled to Chapter V can always scroll upward with the mouse wheel without being trapped.
   */
  isWheelZoomEnabled(): boolean {
    return this.manualFreeRoam;
  }

  jumpToChapter(chapterIndex: number): number {
    const idx = clamp(Math.round(chapterIndex), 0, CHAPTERS.length - 1);
    this.manualFreeRoam = false;
    this.targetDragYaw = 0;
    this.targetDragPitch = 0;
    const anchor = CHAPTERS[idx].anchorProgress;
    this.setScrollProgress(anchor, false);
    this.smoothedProgress = anchor;
    return anchor;
  }

  getEffectiveState(): EvaluatedNarrativeState {
    const base = evaluateScrollState(this.smoothedProgress, this.reducedMotion);
    return {
      ...base,
      speedScale: this.manualSlowMo ? 0.28 : base.speedScale,
      eyeContact: this.manualEyeContact ? 1.0 : base.eyeContact,
    };
  }
}
