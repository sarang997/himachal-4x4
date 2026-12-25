import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

/**
 * Opens a browser with a throwaway profile at 1600 x 900 and a pixel ratio of 1. Below 20% battery Chrome's Energy Saver
 * holds every page to 30 FPS, which would measure the battery instead of the game, so it is off in this profile.
 */
export async function openBrowser({ headless = false, uncapped = false } = {}) {
  const channel = process.env.E2E_CHANNEL ?? 'chrome';
  const profile = mkdtempSync(join(tmpdir(), 'switchback-bench-'));
  writeFileSync(join(profile, 'Local State'), JSON.stringify({ performance_tuning: { battery_saver_mode: { state: 0 } } }));
  const context = await chromium.launchPersistentContext(profile, {
    ...(channel === 'bundled' ? {} : { channel }), headless, viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1,
    // The page may play sound without a click. It is mixed in full, then sent nowhere.
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-audio-output', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--window-size=1600,1000', '--window-position=0,0', ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [])],
  });
  // Not the first tab, which is still busy opening Chrome's own start page.
  const page = await context.newPage();
  await page.bringToFront();
  // The frame rate that this browser allows, so that a capped run can never pass for a slow game.
  const ceiling = await page.evaluate(() => new Promise((done) => {
    const list = [];
    let last = performance.now();
    const frame = (now) => {
      list.push(now - last);
      last = now;
      if (list.length < 60) requestAnimationFrame(frame);
      else done(1000 / list.sort((a, b) => a - b)[30]);
    };
    requestAnimationFrame(frame);
  }));
  await page.close();
  return {
    context, ceiling: Math.round(ceiling), name: `${channel} ${context.browser()?.version() ?? ''}`.trim(),
    close: async () => {
      await context.close();
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
