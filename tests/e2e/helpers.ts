import { expect, test, type Page } from '@playwright/test';

export const speed = (page: Page): Promise<number> => page.locator('[data-hud="speed"]').innerText().then(Number);
export const diag = (page: Page, id: string) => page.locator(`[data-diag="${id}"]`);

/** Milliseconds that a busy computer may take to load a game. An idle one needs a few seconds. */
const LOADING = 60_000;

/** Waits until a page that is loading can be driven. The wait is added to the time that the test has, not taken from it. */
export async function ready(page: Page, most = LOADING): Promise<void> {
  const info = test.info();
  const { timeout } = info;
  const began = Date.now();
  info.setTimeout(timeout + most);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: most });
  const took = Date.now() - began;
  info.setTimeout(timeout + took);
  console.log(`[ready] ${(took / 1000).toFixed(1)} s`);
}

/** Opens the game and collects every console and page error. */
export async function open(page: Page, query = '', most = LOADING): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // The server says so when it falls behind, which is the computer's fault and not the page's.
    if (m.text().includes('503') && m.location().url.endsWith('/health')) console.log('[health] the server fell behind');
    else errors.push(m.text());
  });
  await page.goto(`/${query}`);
  await ready(page, most);
  return errors;
}

/** Starts a shared drive and returns its invite fragment. */
export async function host(page: Page, callsign: string): Promise<string> {
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByRole('button', { name: 'Drive with friends' }).click();
  await expect(page.locator('.roster')).toBeVisible({ timeout: 15_000 });
  const { hash } = new URL(page.url());
  expect(hash).toMatch(/^#join=/);
  return hash;
}

export async function join(page: Page, callsign: string): Promise<void> {
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByRole('button', { name: 'Join the drive' }).click();
}
