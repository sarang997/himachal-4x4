import { expect, type Page } from '@playwright/test';

export const speed = (page: Page): Promise<number> => page.locator('[data-hud="speed"]').innerText().then(Number);
export const diag = (page: Page, id: string) => page.locator(`[data-diag="${id}"]`);

/** Opens the game and collects every console and page error. */
export async function open(page: Page, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`/${query}`);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 25_000 });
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
