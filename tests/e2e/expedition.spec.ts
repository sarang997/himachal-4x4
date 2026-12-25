import { expect, test, type Page } from '@playwright/test';
import { diag, host, join, open, speed } from './helpers.ts';
import { closePlayers, names, player } from './players.ts';

test.afterEach(closePlayers);

const run = (page: Page, name: string) => page.locator(`[data-run="${name}"]`);
const tow = (page: Page) => page.locator('[data-hud="tow"]');
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });

test('a solo driver can start a timed run and leave it', async ({ page }) => {
  const errors = await open(page);
  await page.getByRole('button', { name: 'Start a timed run' }).click();
  await expect(run(page, 'count')).toHaveText('3');
  await page.keyboard.down('w');
  await page.waitForTimeout(900);
  expect(await speed(page)).toBe(0);
  await expect(run(page, 'count')).toHaveText('Go', { timeout: 6000 });
  await expect.poll(() => speed(page), { timeout: 8000 }).toBeGreaterThan(15);
  await page.keyboard.up('w');
  await expect(page.locator('[data-hud="gate"]')).toHaveText(/^0:\d\d\s+Creek in \d+ m$/);
  await page.getByRole('button', { name: 'Leave this run' }).click();
  await expect(page.locator('[data-hud="gate"]')).toHaveText(/^Creek in \d+ m$/);
  // With nobody else here, the winch key explains itself.
  await page.keyboard.press('g');
  await expect(toast(page, 'Nobody is here to winch you')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('friends agree on a winch, a shared start and who is in the run', async ({ browser }) => {
  test.setTimeout(90_000);
  const a = await player(browser);
  const invite = await host(a.page, 'Asha');
  const b = await player(browser, invite);
  await join(b.page, 'Tenzin');
  await expect(names(a.page)).toHaveCount(2);
  await expect(names(b.page)).toHaveCount(2);

  // Declined, then agreed.
  await b.page.keyboard.press('g');
  await expect(tow(a.page)).toContainText('Tenzin asks for a winch');
  await expect(tow(b.page)).toContainText('Waiting for Asha to accept');
  await a.page.keyboard.press('x');
  await expect(toast(b.page, 'Asha declined the winch')).toHaveCount(1);
  await expect(tow(b.page)).toBeHidden();
  // The server counts four seconds in its own steps, and those take longer on a busy computer.
  await b.page.waitForTimeout(4200);
  await expect(async () => {
    await b.page.keyboard.press('g');
    await expect(tow(a.page)).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect(tow(a.page)).toContainText('Tenzin asks for a winch');
  await a.page.keyboard.press('g');
  await expect(tow(a.page)).toContainText('Winch attached to Tenzin');
  await expect(tow(b.page)).toContainText('Winch attached to Asha');
  await a.page.screenshot({ path: 'docs/winch-camp.png' });
  await b.page.keyboard.press('x');
  await expect(toast(a.page, 'Tenzin released the winch')).toHaveCount(1);
  await expect(tow(a.page)).toBeHidden();

  // One says ready, and the run waits for the other.
  await a.page.getByRole('button', { name: 'Ready for a timed run' }).click();
  await expect(run(a.page, 'note')).toHaveText('Waiting for Tenzin');
  await expect(names(b.page).first()).toHaveAttribute('data-status', 'ready');
  await b.page.keyboard.press('Enter');
  for (const { page } of [a, b]) await expect(run(page, 'count')).toHaveText('3');
  for (const { page } of [a, b]) await expect(run(page, 'count')).toHaveText('Go', { timeout: 6000 });
  for (const { page } of [a, b]) await expect(names(page).last()).toHaveAttribute('data-status', '0 of 4');

  // Somebody who arrives now can help, but is not in this run.
  const c = await player(browser, invite);
  await join(c.page, 'Late');
  await expect(run(c.page, 'note')).toHaveText('You are helping. The next run includes you.');
  await expect(names(a.page).last()).toHaveAttribute('data-status', 'helping');

  // The run goes on without anyone who leaves, and stops when nobody is left in it.
  await b.page.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(names(a.page)).toHaveCount(2);
  await expect(page0(a.page)).toHaveText(/^0:\d\d\s+Creek/);
  await a.page.getByRole('button', { name: 'Leave this run' }).click();
  await expect(run(c.page, 'note')).toBeHidden();
  await expect(c.page.getByRole('button', { name: 'Ready for a timed run' })).toBeVisible();
  expect([...a.errors, ...b.errors, ...c.errors]).toEqual([]);
});

const page0 = (page: Page) => page.locator('[data-hud="gate"]');

test('the valley is the same shape in the browser as on the server', async ({ page }) => {
  await open(page);
  await page.keyboard.press('F3');
  await expect(diag(page, 'terrain')).toContainText(/64|tiles/);
  // Sharing a drive compares a checksum of every height, so joining at all means that the ground matches.
  await host(page, 'Asha');
});
