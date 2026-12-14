import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCRATCH_DIR = path.resolve(process.cwd(), 'scratch');

const CHAPTER_STOPS = [
  { pct: 0.0, index: 0, title: 'BAGH', slug: 'ch1' },
  { pct: 0.28, index: 1, title: 'Disruptive Shadow', slug: 'ch2' },
  { pct: 0.53, index: 2, title: 'Two Hundred & Fifty Kilograms', slug: 'ch3' },
  { pct: 0.75, index: 3, title: 'The Noctiluca Wake', slug: 'ch4' },
  { pct: 0.95, index: 4, title: 'Sovereign Territory', slug: 'ch5' },
] as const;

async function analyzePngLuminance(
  page: Page,
  pngBuffer: Buffer
): Promise<{ brightPixelCount: number; maxLuma: number; warmCount: number; cyanCount: number }> {
  const base64 = pngBuffer.toString('base64');
  return page.evaluate(async (b64) => {
    const res = await fetch(`data:image/png;base64,${b64}`);
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    // Sample down to 360x225 for fast deterministic pixel statistics
    canvas.width = 360;
    canvas.height = 225;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let brightPixelCount = 0;
    let maxLuma = 0;
    let warmCount = 0;
    let cyanCount = 0;

    // Exclude bottom-left text region (y > 145, x < 180) so we measure actual 3D WebGL scene pixels
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (y > 145 && x < 195) continue;
        if (y < 24) continue;
        if (x > 330) continue;
        const i = (y * canvas.width + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (luma > 18) brightPixelCount++;
        if (luma > maxLuma) maxLuma = luma;
        if (r > 60 && r > b * 1.45) warmCount++;
        if (b > 50 && g > 50 && b > r * 1.25) cyanCount++;
      }
    }
    bmp.close();
    return { brightPixelCount, maxLuma, warmCount, cyanCount };
  }, base64);
}

async function scrollToProgress(page: Page, pct: number): Promise<void> {
  await page.evaluate((targetPct) => {
    const maxScroll = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      1
    );
    window.scrollTo({ top: targetPct * maxScroll, behavior: 'auto' });
  }, pct);

  await page.waitForFunction(
    (targetPct) => {
      const dbg = (window as unknown as { __baghDebug?: { scrollProgress: number } }).__baghDebug;
      return Boolean(dbg && Math.abs(dbg.scrollProgress - targetPct) < 0.03);
    },
    pct,
    { timeout: 10_000 }
  );

  // Allow damped camera lerp and stride lighting to settle cleanly
  await page.waitForTimeout(550);
}

test.describe('BAGH — Sundarbans Tideflat Nocturne E2E', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCRATCH_DIR, { recursive: true });
  });

  for (const vp of [
    { label: 'desktop', width: 1440, height: 900 },
    { label: 'mobile', width: 390, height: 844 },
  ] as const) {
    test(`renders all 5 chapters, zero overflow, water ripples & controls at ${vp.width}x${vp.height} (${vp.label})`, async ({
      page,
    }) => {
      const pageErrors: string[] = [];
      const webglErrors: string[] = [];

      page.on('pageerror', (err) => {
        pageErrors.push(err.message);
      });

      page.on('console', (msg) => {
        const text = msg.text();
        if (
          msg.type() === 'error' ||
          /THREE\.WebGLProgram|Shader Error|GL_INVALID|INVALID_OPERATION|Fatal initialization/i.test(
            text
          )
        ) {
          webglErrors.push(`[${msg.type()}] ${msg.location().url} ${text}`);
        }
      });

      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/');

      await page.waitForFunction(
        () => (window as unknown as { __baghReady?: boolean }).__baghReady === true,
        undefined,
        { timeout: 25_000 }
      );

      // Let entry fade & loading veil dissolve completely
      await page.waitForTimeout(700);

      // Verify OrbitControls does NOT override touch-action: pan-y on <canvas> in guided chapters,
      // and verify real wheel input over <canvas> scrolls the document cleanly!
      const initialTouchAction = await page.evaluate(() => {
        const c = document.querySelector('#webgl-stage canvas')!;
        return getComputedStyle(c).touchAction;
      });
      expect(initialTouchAction).toBe('pan-y');

      await page.mouse.move(Math.round(vp.width * 0.5), Math.round(vp.height * 0.5));
      await page.mouse.wheel(0, 420);
      await page.waitForFunction(() => window.scrollY > 50, undefined, { timeout: 5_000 });
      await scrollToProgress(page, 0.0);

      // Mobile header/footer control budget check (< 768px)
      if (vp.label === 'mobile') {
        const secondaryVisibleInitially = await page
          .locator('#secondary-toggles')
          .isVisible();
        expect(secondaryVisibleInitially).toBe(false);

        const primaryButtonCount = await page
          .locator('.primary-toggles .tactile-btn:visible')
          .count();
        expect(primaryButtonCount).toBeLessThanOrEqual(2);
      }

      // Verify all 5 scroll chapters
      for (const stop of CHAPTER_STOPS) {
        await scrollToProgress(page, stop.pct);

        const noHorizontalOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        );
        expect(noHorizontalOverflow).toBe(true);

        await expect(page.locator('#chapter-title')).toHaveText(stop.title);

        // Even in Chapter V auto-orbit, touch-action must remain pan-y so mobile touch users are never trapped!
        const stopTouchAction = await page.evaluate(() => {
          const c = document.querySelector('#webgl-stage canvas')!;
          return getComputedStyle(c).touchAction;
        });
        expect(stopTouchAction).toBe('pan-y');

        const shotPath = path.join(SCRATCH_DIR, `e2e-${vp.label}-${stop.slug}.png`);
        const png = await page.screenshot({
          path: shotPath,
          fullPage: false,
          animations: 'disabled',
        });
        // Verify all 5 scroll chapters render richly & brightly with zero horizontal overflow
        const stats = await analyzePngLuminance(page, png);

        expect(stats.brightPixelCount).toBeGreaterThan(600);
        expect(stats.maxLuma).toBeGreaterThan(80);
      }

      // Verify unmistakable Scroll Beacon shows on Chapter I and disappears once scrolled
      await scrollToProgress(page, 0.0);
      await expect(page.locator('#scroll-beacon')).not.toHaveClass(/hidden/);
      await scrollToProgress(page, 0.30);
      await expect(page.locator('#scroll-beacon')).toHaveClass(/hidden/);

      // Verify Drag -> Automatic Free Roam, then Wheel Scroll -> Seamless Return to normal flow!
      if (vp.label === 'desktop') {
        const cx = Math.round(vp.width * 0.52);
        const cy = Math.round(vp.height * 0.42);
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx + 120, cy - 20, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(200);
        const autoRoamAfterDrag = await page.evaluate(
          () => (window as unknown as { __baghDebug: { autoFreeRoam: boolean } }).__baghDebug.autoFreeRoam
        );
        expect(autoRoamAfterDrag).toBe(true);

        await page.mouse.wheel(0, 320);
        await page.waitForTimeout(260);
        const autoRoamAfterScroll = await page.evaluate(
          () => (window as unknown as { __baghDebug: { autoFreeRoam: boolean } }).__baghDebug.autoFreeRoam
        );
        expect(autoRoamAfterScroll).toBe(false);
      }

      // Verify Roar trigger button increments roarCount cleanly
      const beforeRoars = await page.evaluate(
        () => (window as unknown as { __baghDebug: { roarCount: number } }).__baghDebug.roarCount
      );
      await page.locator('[data-action="roar"]').click();
      await page.waitForTimeout(240);
      const afterRoars = await page.evaluate(
        () => (window as unknown as { __baghDebug: { roarCount: number } }).__baghDebug.roarCount
      );
      expect(afterRoars).toBeGreaterThan(beforeRoars);

      // Verify Field Dossier monograph drawer opens, switches tabs, and closes cleanly
      await page.locator('[data-action="dossier-toggle"]').click();
      await expect(page.locator('#dossier-drawer')).toHaveClass(/open/);
      await page.locator('[data-dossier-tab="voice"]').click();
      await expect(page.locator('#dossier-heading')).toContainText('Infrasonic');
      await page.locator('[data-action="dossier-close"]').click();
      await expect(page.locator('#dossier-drawer')).not.toHaveClass(/open/);

      // Scroll to Chapter IV (sweeping tidal view) and click the water canvas to dispatch a Noctiluca ripple
      await scrollToProgress(page, 0.75);
      const beforeRipples = await page.evaluate(
        () =>
          (window as unknown as { __baghDebug: { cursorRippleCount: number } })
            .__baghDebug.cursorRippleCount
      );

      await page.mouse.click(Math.round(vp.width * 0.5), Math.round(vp.height * 0.78));
      await page.waitForTimeout(180);

      const afterRipples = await page.evaluate(
        () =>
          (window as unknown as { __baghDebug: { cursorRippleCount: number } })
            .__baghDebug.cursorRippleCount
      );
      expect(afterRipples).toBeGreaterThan(beforeRipples);

      // Test tactile controls (open mobile drawer first on mobile)
      if (vp.label === 'mobile') {
        await page.locator('[data-action="mobile-tuning"]').click();
        await expect(page.locator('#secondary-toggles')).toBeVisible();
      }

      const eyeBtn = page.locator('[data-action="eye-contact"]');
      await eyeBtn.click();
      await expect(eyeBtn).toHaveAttribute('aria-pressed', 'true');
      await eyeBtn.click();
      await expect(eyeBtn).toHaveAttribute('aria-pressed', 'false');

      const slowBtn = page.locator('[data-action="slow-mo"]');
      await slowBtn.click();
      await expect(slowBtn).toHaveAttribute('aria-pressed', 'true');
      await slowBtn.click();
      await expect(slowBtn).toHaveAttribute('aria-pressed', 'false');

      const roamBtn = page.locator('[data-action="free-roam"]');
      await roamBtn.click();
      await expect(roamBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#free-roam-label')).toHaveText('Exit Free Roam');
      expect(
        await page.evaluate(() =>
          getComputedStyle(document.querySelector('#webgl-stage canvas')!).touchAction
        )
      ).toBe('none');

      if (vp.label === 'mobile') {
        // Close mobile secondary drawer so bottom bar stays unobstructed
        await page.locator('[data-action="mobile-tuning"]').click();
      }

      // Chapter rail click exits manual Free Roam cleanly without trapping the user
      await page.locator('[data-chapter-jump="1"]').click();
      await expect(roamBtn).toHaveAttribute('aria-pressed', 'false');
      expect(
        await page.evaluate(() =>
          getComputedStyle(document.querySelector('#webgl-stage canvas')!).touchAction
        )
      ).toBe('pan-y');

      const soundBtn = page.locator('[data-action="sound"]');
      // Sound may already be unlocked by the Roar click above — verify toggling both directions cleanly
      const wasPressed = await soundBtn.getAttribute('aria-pressed');
      await soundBtn.click();
      await expect(soundBtn).toHaveAttribute('aria-pressed', wasPressed === 'true' ? 'false' : 'true');
      await soundBtn.click();
      await expect(soundBtn).toHaveAttribute('aria-pressed', wasPressed ?? 'false');

      // Test prefers-reduced-motion accessibility
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(
        () =>
          (window as unknown as { __baghDebug?: { reducedMotion: boolean } })
            .__baghDebug?.reducedMotion === true
      );

      // A focused anatomy view should leave the tiger unobstructed.
      await scrollToProgress(page, 0);
      if (vp.label === 'mobile') await page.locator('[data-action="mobile-tuning"]').click();
      await page.locator('[data-action="anatomy"]').click();
      const pins = page.locator('#anatomy-pins-layer');
      await expect(pins).toHaveClass(/active/);
      const eyes = page.locator('[data-pin-id="eyes"]');
      await eyes.focus();
      await eyes.press('Enter');
      await expect(page.locator('#chapter-title')).toHaveText('Tapetum Lucidum Eyes');
      await expect(pins).not.toHaveClass(/active/);
      await expect(page.locator('#dossier-drawer')).not.toHaveClass(/open/);
      await page.locator('[data-action="resume-story"]').click();
      await expect(pins).toHaveClass(/active/);

      expect(pageErrors).toEqual([]);
      expect(webglErrors).toEqual([]);
    });
  }
});
