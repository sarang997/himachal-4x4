import { expect, test, type Page } from '@playwright/test';
import { open, ready, speed } from './helpers.ts';

const button = (page: Page) => page.locator('.sound button');

/** Listens to whatever the page sends to the speakers. */
async function listen(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...to: unknown[]) => unknown;
    AudioNode.prototype.connect = function (this: AudioNode, ...to: unknown[]) {
      if (to[0] === this.context.destination) {
        const ear = new AnalyserNode(this.context, { fftSize: 8192 });
        connect.call(this, ear);
        (window as unknown as { ear: AnalyserNode }).ear = ear;
      }
      return connect.apply(this, to);
    } as typeof AudioNode.prototype.connect;
  });
  return () => page.evaluate(() => {
    const { ear } = window as unknown as { ear?: AnalyserNode };
    if (!ear) return 0;
    const heard = new Float32Array(ear.fftSize);
    ear.getFloatTimeDomainData(heard);
    return Math.sqrt(heard.reduce((sum, v) => sum + v * v, 0) / heard.length);
  });
}

test('sound starts with the first key, grows with the engine, and can be turned off for good', async ({ page }) => {
  const level = await listen(page);
  const errors = await open(page);
  expect(await level()).toBe(0);

  await page.keyboard.down('w');
  // The game does not wait for its sounds, which a worker is still making when it starts. A busy computer takes long over them.
  await expect.poll(level, { timeout: 40_000 }).toBeGreaterThan(0.05);
  await page.keyboard.up('w');

  await page.keyboard.press('m');
  await expect(button(page)).toHaveAccessibleName('Turn sound on');
  await expect.poll(level).toBeLessThan(1e-4);

  // The choice outlives a reload.
  await page.reload();
  await ready(page);
  await expect(button(page)).toHaveAccessibleName('Turn sound on');
  await button(page).click();
  await expect(button(page)).toHaveAccessibleName('Turn sound off');
  await expect.poll(level, { timeout: 40_000 }).toBeGreaterThan(0.002);
  expect(errors).toEqual([]);
});

test('the game plays on in silence when sound cannot be made', async ({ page }) => {
  await page.addInitScript(() => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(options?.name === 'sounds' ? 'data:text/javascript,throw new Error("no sound")' : url, options);
      }
    };
  });
  const errors = await open(page);
  await page.keyboard.down('w');
  await expect.poll(() => speed(page), { timeout: 8000 }).toBeGreaterThan(20);
  // A worker that throws is itself reported by the browser. Nothing else may be.
  expect(errors.filter((e) => !e.includes('no sound'))).toEqual([]);
});
