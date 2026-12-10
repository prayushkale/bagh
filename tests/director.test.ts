import { describe, expect, it } from 'vitest';
import { ProceduralSoundscape } from '../src/audio/soundscape';
import { CHAPTERS } from '../src/narrative/chapters';
import { evaluateScrollState, ScrollDirector } from '../src/narrative/director';

describe('5-chapter narrative director, input arbitration, and WebAudio safety', () => {
  it('defines 5 poetic chapters free of banned AI copy tropes and interpolates 0.28x slow-motion in Chapter III', () => {
    expect(CHAPTERS).toHaveLength(5);
    for (const ch of CHAPTERS) {
      expect(ch.title.length).toBeGreaterThan(2);
      expect(ch.verse).not.toMatch(/No\s+\w+\.\s+No\s+\w+\./i);
    }

    const ch1 = evaluateScrollState(0.0, false);
    const ch2 = evaluateScrollState(0.30, false);
    const ch3 = evaluateScrollState(0.53, false);
    const ch4 = evaluateScrollState(0.75, false);
    const ch5 = evaluateScrollState(0.94, false);

    expect(ch1.chapterIndex).toBe(0);
    expect(ch1.worldReveal).toBeLessThan(0.5);

    expect(ch2.chapterIndex).toBe(1);
    // Lateral framing through mangrove prop-roots
    expect(ch2.yaw).toBeGreaterThan(1.0);

    expect(ch3.chapterIndex).toBe(2);
    expect(ch3.speedScale).toBeCloseTo(0.28, 3);
    expect(ch3.height).toBeLessThan(0.30);

    expect(ch4.chapterIndex).toBe(3);
    expect(ch4.speedScale).toBeCloseTo(1.0, 2);
    expect(ch4.distance).toBeGreaterThan(3.2);

    expect(ch5.chapterIndex).toBe(4);
    expect(ch5.autoOrbit).toBe(true);
  });

  it('arbitrates Free Roam, wheel zoom, upward scroll escape, and chapter jumps without trapping the user', () => {
    const director = new ScrollDirector();

    director.setScrollProgress(0.30);
    expect(director.isOrbitEnabled()).toBe(false);
    expect(director.isWheelZoomEnabled()).toBe(false);

    // Entering Chapter V (>= 0.88) enables 360 orbit while keeping wheel free to scroll back upward
    director.setScrollProgress(0.92);
    expect(director.isOrbitEnabled()).toBe(true);
    expect(director.isWheelZoomEnabled()).toBe(false);

    // Scrolling upward out of Chapter V returns seamlessly to guided scroll choreography
    director.setScrollProgress(0.76);
    expect(director.isOrbitEnabled()).toBe(false);

    // Manual Free Roam toggle from any chapter unlocks both 360 orbit and wheel zoom
    expect(director.toggleFreeRoam()).toBe(true);
    expect(director.isOrbitEnabled()).toBe(true);
    expect(director.isWheelZoomEnabled()).toBe(true);

    // Jumping to a chapter via the Chapter Rail cleanly exits manual Free Roam
    director.jumpToChapter(1);
    expect(director.isManualFreeRoam()).toBe(false);
    expect(director.isOrbitEnabled()).toBe(false);
    expect(director.isWheelZoomEnabled()).toBe(false);

    // Manual Slow Motion and Eye Contact overrides toggle cleanly
    expect(director.toggleSlowMo()).toBe(true);
    expect(director.getEffectiveState().speedScale).toBeCloseTo(0.28, 3);
    expect(director.toggleSlowMo()).toBe(false);

    expect(director.toggleEyeContact()).toBe(true);
    expect(director.getEffectiveState().eyeContact).toBeGreaterThan(0.9);
  });

  it('honors prefers-reduced-motion by damping camera yaw swings and high-frequency motion', () => {
    const fullMotion = evaluateScrollState(0.31, false);
    const reduced = evaluateScrollState(0.31, true);

    expect(Math.abs(reduced.yaw)).toBeLessThan(Math.abs(fullMotion.yaw));
    expect(reduced.reducedMotion).toBe(true);
  });

  it('keeps ProceduralSoundscape inert and no-throw prior to an explicit user gesture and across tab visibility changes', () => {
    const sound = new ProceduralSoundscape();
    expect(sound.isEnabled()).toBe(false);

    // Must never throw or instantiate active audio when called prior to user gesture
    expect(() => {
      sound.update(1.5, 0.4, 1.0);
      sound.onPawTouchdown({
        pawIndex: 0,
        x: 0.1,
        z: 1.2,
        simTime: 1.5,
        animTime: 1.5,
        strength: 1.0,
        isForepaw: true,
      }, 0.28);
      sound.setTabHidden(true);
      sound.setTabHidden(false);
    }).not.toThrow();
    expect(sound.isEnabled()).toBe(false);
  });
});
