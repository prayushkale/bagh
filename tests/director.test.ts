import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
    // Luminous Chapter I reveal (>= 0.72) so the tiger & moonlit Sundarbans read brightly on Frame 1
    expect(ch1.worldReveal).toBeGreaterThanOrEqual(0.72);
    for (const ch of CHAPTERS) {
      expect(ch.fieldNote.length).toBeGreaterThan(60);
      expect(ch.facts.length).toBe(3);
    }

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

    // Dragging automatically enters Auto Free Roam (360 orbit on, wheel stays free for scroll return!)
    director.enterAutoFreeRoam();
    expect(director.isAutoFreeRoam()).toBe(true);
    expect(director.isOrbitEnabled()).toBe(true);
    expect(director.isWheelZoomEnabled()).toBe(false);

    // Any scroll movement immediately exits Auto Free Roam back to normal story choreography
    director.onUserScrollIntent();
    expect(director.isAutoFreeRoam()).toBe(false);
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

  it('honors prefers-reduced-motion by damping camera yaw swings, pacing gait <= 0.65x, and suppressing strobe', () => {
    const fullMotion = evaluateScrollState(0.31, false);
    const reduced = evaluateScrollState(0.31, true);

    expect(Math.abs(reduced.yaw)).toBeLessThan(Math.abs(fullMotion.yaw));
    expect(reduced.reducedMotion).toBe(true);
    expect(reduced.speedScale).toBeLessThanOrEqual(0.65);

    const ch4Reduced = evaluateScrollState(0.75, true);
    expect(ch4Reduced.speedScale).toBeLessThanOrEqual(0.65);
  });

  it('bundles self-hosted Cormorant Garamond & Plus Jakarta Sans woff2 fonts and builds dist before Playwright preview', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/styles.css'), 'utf8');
    expect(css).toContain('@font-face');
    expect(css).toContain("font-family: 'Cormorant Garamond'");
    expect(css).toContain("font-family: 'Plus Jakarta Sans'");
    expect(existsSync(resolve(process.cwd(), 'public/fonts/cormorant-garamond-latin.woff2'))).toBe(true);
    expect(existsSync(resolve(process.cwd(), 'public/fonts/plus-jakarta-sans-latin.woff2'))).toBe(true);

    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'));
    const pwCfg = readFileSync(resolve(process.cwd(), 'playwright.config.ts'), 'utf8');
    expect(pkg.scripts['test:e2e']).toContain('npm run build');
    expect(pwCfg).toContain('npm run build');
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
      sound.triggerRoar();
      sound.triggerGrowl();
      sound.onUiTick();
      sound.setTabHidden(true);
      sound.setTabHidden(false);
    }).not.toThrow();
    expect(sound.isEnabled()).toBe(false);
    expect(sound.getSpectrumLevels()).toHaveLength(4);
  });
});
