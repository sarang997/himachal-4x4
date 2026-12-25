import { expect, test, type Page } from '@playwright/test';
import { open, speed } from './helpers.ts';

/** The world is unpacked and its first tiles are made before the game is ready, which takes a busy machine a while. */
const LOADING = 60_000;
const line = (page: Page) => page.locator('[data-hud="gate"]');
const card = (page: Page) => page.locator('[data-hud="controls"]');
const go = (page: Page) => card(page).locator('form button');

/** Same sky every time, so that nobody meets a snowstorm by chance. */
const start = (page: Page, query = ''): Promise<string[]> => open(page, `?sky=100${query}`, LOADING);

test('the journey starts in Delhi, offers towns, and W drives off', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = await start(page);
  await expect(page.getByLabel('Set off from')).toHaveValue('Delhi');
  const towns = await page.getByLabel('Set off from').locator('option').allInnerTexts();
  expect(towns.length).toBeGreaterThan(15);
  // Towns are listed with their real height.
  expect(towns.filter((t) => !/^\D+, [\d,]+ m$/.test(t))).toEqual([]);
  await expect(card(page).getByText('Map credits')).toBeVisible();
  await card(page).getByText('Map credits').click();
  await expect(card(page).getByText('© OpenStreetMap contributors')).toBeVisible();
  await expect(card(page).getByText('ESA WorldCover project 2021')).toBeVisible();
  await expect(card(page).getByText('© DLR e.V. 2010-2014')).toBeVisible();

  await expect(line(page)).toHaveText(/^Delhi\s+[\d,]+ m\s+8:0\d\s+\d+ °C$/);
  await page.keyboard.down('w');
  await expect.poll(() => speed(page), { timeout: 20_000 }).toBeGreaterThan(25);
  await expect(card(page)).toHaveClass(/gone/);
  // The clock runs twelve times as fast as at home.
  await expect(line(page)).not.toHaveText(/\s8:0[01]\s/, { timeout: 30_000 });
  // Holding R stands the truck on the nearest road. From this speed it would roll on for much longer than two seconds.
  await expect.poll(() => speed(page), { timeout: 20_000 }).toBeGreaterThan(25);
  await page.keyboard.up('w');
  await page.keyboard.down('r');
  await expect(page.locator('[data-hud="recovery"]')).toBeVisible();
  await expect.poll(() => speed(page), { timeout: 8000 }).toBe(0);
  await page.keyboard.up('r');
  await expect(page.locator('[data-hud="recovery"]')).toBeHidden();
  expect(errors).toEqual([]);
});

test('the card takes the truck to Manali and to Kaza', async ({ page }) => {
  test.setTimeout(200_000);
  const errors = await start(page);
  for (const [town, hour, clock] of [['Manali', '17', /\s17:\d\d\s/], ['Kaza', '6', /\s6:\d\d\s/]] as const) {
    if (await card(page).evaluate((e) => e.classList.contains('gone'))) await page.getByRole('button', { name: 'Start somewhere else' }).click();
    await page.getByLabel('Set off from').selectOption(town);
    await page.getByLabel('Time of day').selectOption(hour);
    await expect(go(page)).toHaveText(`Go to ${town}`);
    await go(page).click();
    await expect(page.locator('#loading')).toHaveCount(0, { timeout: LOADING });
    await expect(card(page)).toHaveClass(/gone/);
    await expect(line(page)).toContainText(town, { timeout: 15_000 });
    await expect(line(page)).toHaveText(clock);
    // A reload would come back here.
    expect(new URL(page.url()).searchParams.get('from')).toBe(town);
    await page.keyboard.down('w');
    await expect.poll(() => speed(page), { timeout: 20_000 }).toBeGreaterThan(12);
    await page.keyboard.up('w');
  }
  expect(errors).toEqual([]);
});

test('sound starts with the first key', async ({ page }) => {
  test.setTimeout(120_000);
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
  const level = (): Promise<number> => page.evaluate(() => {
    const { ear } = window as unknown as { ear?: AnalyserNode };
    if (!ear) return 0;
    const heard = new Float32Array(ear.fftSize);
    ear.getFloatTimeDomainData(heard);
    return Math.sqrt(heard.reduce((sum, v) => sum + v * v, 0) / heard.length);
  });
  const errors = await start(page, '&from=Kullu');
  expect(await level()).toBe(0);
  await page.keyboard.down('w');
  await expect.poll(level, { timeout: 30_000 }).toBeGreaterThan(0.03);
  await page.keyboard.up('w');
  await page.keyboard.press('m');
  await expect.poll(level, { timeout: 10_000 }).toBeLessThan(1e-4);
  expect(errors).toEqual([]);
});
