import { expect, test, type Page } from '@playwright/test';
import { diag, host, join, speed } from './helpers.ts';
import { closePlayers, names, player, takeSeat } from './players.ts';

test.afterEach(closePlayers);

test('two sessions share a drive by link, and a reload returns to the same seat', async ({ browser }) => {
  const a = await player(browser);
  const invite = await host(a.page, 'Asha');
  await expect(names(a.page)).toHaveText(['Asha (you)']);

  const b = await player(browser, invite);
  await join(b.page, 'Tenzin');
  await expect(names(b.page)).toHaveText(['Asha', 'Tenzin (you)']);
  await expect(names(a.page)).toHaveText(['Asha (you)', 'Tenzin']);
  await expect(a.page.getByRole('status').filter({ hasText: 'Tenzin joined' })).toHaveCount(1);

  // Tenzin drives off and Asha sees the label move.
  const tag = a.page.locator('.labels span');
  await expect(tag).toHaveText('Tenzin');
  await b.page.keyboard.down('w');
  await expect.poll(() => speed(b.page), { timeout: 8000 }).toBeGreaterThan(20);
  await a.page.screenshot({ path: 'docs/multiplayer.png' });
  await b.page.keyboard.up('w');

  // Reloading the page mid-drive finds the held seat again, without asking.
  await b.page.reload();
  await expect(names(b.page)).toHaveText(['Asha', 'Tenzin (you)'], { timeout: 25_000 });
  await expect(names(a.page)).toHaveText(['Asha (you)', 'Tenzin']);

  // The room outlives its creator.
  await a.page.getByRole('button', { name: 'Leave' }).click();
  await expect(names(b.page)).toHaveText(['Tenzin (you)']);
  await expect(a.page.getByRole('button', { name: 'Drive with friends' })).toBeVisible();
  await b.page.keyboard.down('w');
  await expect.poll(() => speed(b.page), { timeout: 8000 }).toBeGreaterThan(10);
  expect([...a.errors, ...b.errors]).toEqual([]);
});

interface Place { x: number; z: number; gate: number }

/** Where this browser believes every truck is, by slot. */
async function trucks(page: Page): Promise<Place[]> {
  const lines = (await diag(page, 'trucks').innerText()).split('\n');
  return lines.map((line) => {
    const [, x, z, gate] = line.match(/: (-?[\d.]+), (-?[\d.]+) gate (\d+)/)!.map(Number) as [number, number, number, number];
    return { x, z, gate };
  });
}

test('two browsers agree on a collision and on where both trucks end up', async ({ browser }) => {
  test.setTimeout(120_000);
  const a = await player(browser);
  const invite = await host(a.page, 'Asha');
  const b = await player(browser, invite);
  await join(b.page, 'Tenzin');
  await expect(names(b.page)).toHaveCount(2);
  for (const { page } of [a, b]) {
    await page.keyboard.press('F3');
    await expect(diag(page, 'trucks')).toContainText('2:');
  }
  const [parked] = await trucks(a.page) as [Place, Place];

  // Tenzin pulls ahead, turns around inside the clearing and drives back into the parked truck.
  await steerTo(b.page, 1, { x: parked.x + 6, z: parked.z + 60 }, async () => (await trucks(b.page))[1]!.z > parked.z + 15);
  await steerTo(b.page, 1, parked, async () => {
    const [now] = await trucks(a.page) as [Place, Place];
    return Math.hypot(now.x - parked.x, now.z - parked.z) > 0.4;
  });
  // Camp slopes a little, so both hold still before the two screens are compared.
  await b.page.keyboard.down('Space');
  await a.page.keyboard.down('Space');
  await b.page.waitForTimeout(2500);
  const [seenByA, seenByB] = [await trucks(a.page), await trucks(b.page)];
  seenByA.forEach((t, i) => {
    expect(Math.abs(t.x - seenByB[i]!.x), `truck ${i + 1} x`).toBeLessThan(0.15);
    expect(Math.abs(t.z - seenByB[i]!.z), `truck ${i + 1} z`).toBeLessThan(0.15);
  });
  await b.page.keyboard.up('Space');
  await a.page.keyboard.up('Space');

  expect([...a.errors, ...b.errors]).toEqual([]);
});

/** Holds the throttle and steers by key toward a point until `done`, backing out when something solid is in the way. */
async function steerTo(page: Page, slot: number, goal: { x: number; z: number }, done: () => Promise<boolean>): Promise<void> {
  let last = (await trucks(page))[slot]!;
  let held = '';
  const hold = async (key: string): Promise<void> => {
    if (key === held) return;
    if (held) await page.keyboard.up(held);
    if (key) await page.keyboard.down(key);
    held = key;
  };
  let movedAt = Date.now();
  // Too close to turn onto the goal, so drive on for more room before the next attempt.
  let opening = false;
  // Turns at a crawl, because a fast one runs wide into the trees.
  let limit = 13;
  await page.keyboard.down('w');
  const until = Date.now() + 45_000;
  while (!(await done())) {
    if (Date.now() > until) throw new Error('The truck never got there');
    await page.waitForTimeout(220);
    const now = (await trucks(page))[slot]!;
    const moved = Math.hypot(now.x - last.x, now.z - last.z);
    if (moved > 0.4) {
      const heading = Math.atan2(now.x - last.x, now.z - last.z);
      const error = Math.atan2(goal.x - now.x, goal.z - now.z) - heading;
      const turn = Math.atan2(Math.sin(error), Math.cos(error));
      // Positive is toward +X, which is left.
      const away = Math.hypot(goal.x - now.x, goal.z - now.z);
      if (away < 11 && Math.abs(turn) > 0.7) opening = true;
      if (away > 17) opening = false;
      limit = !opening && Math.abs(turn) < 0.3 ? 24 : 13;
      await hold(opening ? '' : turn > 0.1 ? 'a' : turn < -0.1 ? 'd' : '');
      last = now;
      movedAt = Date.now();
    } else if (Date.now() - movedAt > 2000) {
      await page.keyboard.up('w');
      await hold(held === 'a' ? 'd' : 'a');
      await page.keyboard.down('s');
      await page.waitForTimeout(1800);
      await page.keyboard.up('s');
      await hold('');
      last = (await trucks(page))[slot]!;
      movedAt = Date.now();
    }
    if (Number(await page.locator('[data-hud="speed"]').innerText()) > limit) await page.keyboard.up('w');
    else await page.keyboard.down('w');
  }
  await hold('');
  await page.keyboard.up('w');
}

test('a dropped connection is restored within the window', async ({ browser }) => {
  const a = await player(browser);
  const invite = await host(a.page, 'Asha');
  const b = await player(browser, invite);
  await join(b.page, 'Tenzin');
  await expect(names(a.page)).toHaveCount(2);
  await expect(names(b.page)).toHaveCount(2);
  await b.page.evaluate(() => (window as unknown as { cutConnection: () => void }).cutConnection());
  await expect(names(a.page).last()).toHaveText('Tenzin (reconnecting)');
  await expect(names(a.page).last()).toHaveText('Tenzin', { timeout: 10_000 });
  await expect(b.page.getByRole('alert')).toBeHidden();
  await b.page.keyboard.down('w');
  await expect.poll(() => speed(b.page), { timeout: 8000 }).toBeGreaterThan(10);
});

test('the fifth driver is told that the drive is full', async ({ browser, baseURL }) => {
  const a = await player(browser);
  const invite = await host(a.page, 'One');
  for (const name of ['Two', 'Three', 'Four']) await takeSeat(baseURL!, invite, name);
  await expect(names(a.page)).toHaveCount(4);
  const fifth = await player(browser, invite);
  await join(fifth.page, 'Five');
  await expect(fifth.page.getByRole('alert')).toContainText('This drive is full');
  await fifth.page.getByRole('button', { name: 'Practise solo' }).click();
  await fifth.page.keyboard.down('w');
  await expect.poll(() => speed(fifth.page), { timeout: 12_000 }).toBeGreaterThan(5);
});

test('broken, expired and mismatched invites each explain themselves', async ({ browser }) => {
  const bad = await player(browser, '#join=nonsense');
  await expect(bad.page.getByRole('alert')).toContainText('This invite does not work');
  await bad.page.close();

  const gone = await player(browser, '#join=AAAAAAAAA.abcdefghijklmnopqrstuvwx');
  await join(gone.page, 'Late');
  await expect(gone.page.getByRole('alert')).toContainText('This drive has ended');
  await gone.page.close();

  const a = await player(browser);
  const invite = await host(a.page, 'Asha');
  const forged = await player(browser, invite.replace(/\..*/, '.abcdefghijklmnopqrstuvwx'));
  await join(forged.page, 'Guess');
  await expect(forged.page.getByRole('alert')).toContainText('This invite does not work');
  await forged.page.close();

  const stale = await player(browser, invite);
  await stale.page.route('**/matchmake/**', async (route) => {
    await route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), tuning: 'old' }) });
  });
  await join(stale.page, 'Old');
  await expect(stale.page.getByRole('alert')).toContainText('Reload to join');
  await expect(stale.page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await stale.page.close();

  // A seat that timed out on a slow connection must not claim that everyone left.
  const slow = await player(browser, invite);
  await slow.page.route('**/matchmake/**', (route) => route.fulfill({ status: 524, json: { code: 524, error: 'seat reservation expired.' } }));
  await join(slow.page, 'Slow');
  await expect(slow.page.getByRole('alert')).toContainText('Try again');
  await expect(slow.page.getByRole('alert')).not.toContainText('has ended');
});

test('connection figures appear in the diagnostics overlay', async ({ browser }) => {
  const a = await player(browser);
  await host(a.page, 'Asha');
  await a.page.keyboard.press('F3');
  await expect(diag(a.page, 'ping')).toHaveText(/^\d+ ms$/);
  await a.page.keyboard.down('w');
  await a.page.waitForTimeout(3000);
  const correction = parseFloat(await diag(a.page, 'correction').innerText());
  console.log(`[measured] browser p95 correction on localhost: ${correction} m`);
  expect(correction).toBeLessThan(0.5);
  await expect(diag(a.page, 'queue')).toHaveText(/^\d+ bytes$/);
});
