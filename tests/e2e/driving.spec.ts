import { expect, test, type Page } from '@playwright/test';
import { diag, open, speed } from './helpers.ts';

/** Samples the rendered canvas, to prove that a varied scene was drawn rather than a blank. */
async function distinctColours(page: Page): Promise<number> {
  const shot = (await page.screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = new OffscreenCanvas(64, 36);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0, 64, 36);
    const px = ctx.getImageData(0, 0, 64, 36).data;
    const seen = new Set<number>();
    for (let i = 0; i < px.length; i += 4) seen.add(((px[i]! >> 4) << 8) | ((px[i + 1]! >> 4) << 4) | (px[i + 2]! >> 4));
    return seen.size;
  }, shot);
}

test('the production build starts, drives, brakes and reverses', async ({ page }) => {
  const errors = await open(page);
  await page.keyboard.press('F3');
  await expect(diag(page, 'backend')).toHaveText(/^(WebGPU|WebGL 2)$/);
  await expect(diag(page, 'server')).toContainText('ok');
  console.log(`[backend] ${await diag(page, 'backend').innerText()}`);
  expect(await distinctColours(page)).toBeGreaterThan(40);
  // Shader compilation belongs behind the loading screen, not in the first driven frames.
  expect(parseFloat(await diag(page, 'dropped').innerText())).toBeLessThan(0.5);

  await page.keyboard.down('w');
  await expect.poll(() => speed(page), { timeout: 8000 }).toBeGreaterThan(25);
  await expect(page.locator('[data-hud="controls"]')).toHaveClass(/gone/);
  await page.keyboard.down('a');
  await page.waitForTimeout(700);
  await page.keyboard.press('F3');
  await page.screenshot({ path: 'docs/driving.png' });
  await page.keyboard.press('F3');
  await page.keyboard.up('a');
  await page.keyboard.up('w');

  await page.keyboard.down('s');
  await expect(page.locator('[data-hud="gear"]')).toHaveText('R', { timeout: 8000 });
  await expect.poll(() => speed(page)).toBeGreaterThan(5);
  await page.keyboard.up('s');

  await expect.poll(async () => Number((await diag(page, 'steps').innerText()).split(' ')[0])).toBeGreaterThan(50);
  expect(errors).toEqual([]);
});

test('forced WebGL 2 mode renders the same track', async ({ page }) => {
  const errors = await open(page, '?backend=webgl2');
  await page.keyboard.press('F3');
  await expect(diag(page, 'backend')).toHaveText('WebGL 2 (forced)');
  expect(await distinctColours(page)).toBeGreaterThan(40);
  await page.keyboard.press('F3');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'docs/webgl2.png' });
  expect(errors).toEqual([]);
});

test('a clear recovery screen appears when no backend starts', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('3D graphics could not start');
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open in WebGL 2 mode' })).toBeVisible();
});

test('losing focus releases every held control', async ({ page }) => {
  await open(page);
  await page.keyboard.down('w');
  await expect.poll(() => speed(page), { timeout: 8000 }).toBeGreaterThan(25);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const at = await speed(page);
  await page.waitForTimeout(1500);
  expect(await speed(page)).toBeLessThan(at);
});

test('a resumed tab resynchronises instead of fast-forwarding', async ({ page }) => {
  await open(page);
  await page.keyboard.press('F3');
  const hide = (hidden: boolean) => page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { value: h, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  const tick = async (): Promise<number> => Number(await diag(page, 'tick').innerText());
  await hide(true);
  await page.waitForTimeout(1500);
  const before = await tick();
  await hide(false);
  await page.waitForTimeout(500);
  expect((await tick()) - before).toBeLessThan(75);
  expect(parseFloat(await diag(page, 'dropped').innerText())).toBeGreaterThan(1.4);
});

test('holding R for two seconds returns to the checkpoint, and a tap does not', async ({ page }) => {
  await open(page);
  await page.keyboard.down('w');
  await expect.poll(() => speed(page), { timeout: 8000 }).toBeGreaterThan(20);
  await page.keyboard.press('r');
  await page.waitForTimeout(200);
  expect(await speed(page)).toBeGreaterThan(15);
  await page.keyboard.up('w');
  await page.keyboard.down('r');
  await expect(page.locator('[data-hud="recovery"]')).toBeVisible();
  await expect.poll(() => speed(page), { timeout: 4000 }).toBe(0);
  await page.keyboard.up('r');
  await expect(page.locator('[data-hud="recovery"]')).toBeHidden();
});

test('L selects low range', async ({ page }) => {
  await open(page);
  await page.keyboard.press('l');
  await expect(page.locator('[data-hud="range"]')).toHaveText('Low range');
  await page.keyboard.press('l');
  await expect(page.locator('[data-hud="range"]')).toHaveText('High range');
});

test('the mouse looks around, the wheel zooms, and driving on brings the view back', async ({ page }) => {
  await open(page);
  await page.keyboard.press('F3');
  const view = async (): Promise<{ yaw: number; distance: number }> => {
    const [yaw, distance] = (await diag(page, 'view').innerText()).match(/-?[\d.]+/g)!.map(Number) as [number, number];
    return { yaw: (yaw * Math.PI) / 180, distance };
  };
  await expect(diag(page, 'view')).not.toBeEmpty();
  const before = await view();
  await page.mouse.move(700, 300);
  await page.mouse.down();
  await page.mouse.move(900, 300, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await view()).yaw - before.yaw)).toBeGreaterThan(0.4);
  // Standing still, the view stays where the player put it.
  await page.waitForTimeout(3200);
  expect(Math.abs((await view()).yaw)).toBeGreaterThan(0.4);
  await page.mouse.wheel(0, 400);
  await expect.poll(async () => (await view()).distance).toBeGreaterThan(before.distance * 1.1);
  await page.keyboard.down('w');
  await expect.poll(async () => Math.abs((await view()).yaw), { timeout: 9000 }).toBeLessThan(0.1);
});

test('a click captures the mouse, and moving it looks around with no button held', async ({ page }) => {
  await open(page);
  // Browsers refuse capture to a page that is not in front.
  await page.bringToFront();
  await page.keyboard.press('F3');
  const captured = () => page.evaluate(() => document.pointerLockElement?.tagName ?? null);
  await expect(diag(page, 'view')).toContainText('0° from ahead');
  await page.mouse.click(1000, 600);
  await expect.poll(captured).toBe('CANVAS');
  await page.mouse.move(800, 600, { steps: 10 });
  const angle = async (): Promise<number> => Math.abs(parseInt(await diag(page, 'view').innerText(), 10));
  await expect.poll(angle).toBeGreaterThan(20);

  await page.evaluate(() => document.exitPointerLock());
  await expect.poll(captured).toBeNull();
  // The view glides to rest and the overlay refreshes a few times a second, so let both catch up.
  await page.waitForTimeout(1000);
  const before = await angle();
  await page.mouse.move(1000, 600, { steps: 10 });
  await page.waitForTimeout(1000);
  expect(Math.abs(await angle() - before)).toBeLessThan(2);
});

test('the public build does not offer the journey that is still being built', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(r.url()));
  const errors = await open(page, '?map=himachal&from=Manali');
  await expect(page.getByRole('button', { name: 'Drive with friends' })).toBeVisible();
  await expect(page.getByLabel('Set off from')).toHaveCount(0);
  await expect(page.locator('[data-hud="gate"]')).toHaveText(/^Creek in \d+ m$/);
  expect(asked.filter((url) => url.includes('worlds/'))).toEqual([]);
  expect(errors).toEqual([]);
});
