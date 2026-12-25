// Two real browsers play the whole expedition: one truck bogs down on the shortcut, the other winches it out, they reach
// the lookout together, and then they start again in the same room. Takes about five minutes.
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { root, viteBin } from '../scripts/processes.mjs';
import { openBrowser } from './browser.mjs';

const PORT = 4198;
const built = spawnSync(process.execPath, [viteBin, 'build', 'apps/client', '--mode', 'bench', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
if (built.status !== 0) process.exit(1);
const server = spawn(process.execPath, ['apps/server/src/main.ts'], { cwd: root, env: { ...process.env, PORT: String(PORT), CLIENT_DIR: join(root, 'apps/client/dist-bench') }, stdio: ['ignore', 'pipe', 'inherit'] });
process.on('exit', () => server.kill());
await new Promise((ready) => server.stdout.once('data', ready));

const headless = process.argv.includes('--headless');
const browsers = [await openBrowser({ headless }), await openBrowser({ headless })];
const errors = [];
const [asha, tenzin] = await Promise.all(browsers.map(async (b, i) => {
  const page = await b.context.newPage();
  await page.setViewportSize({ width: 1280, height: 720 });
  page.on('pageerror', (e) => errors.push(`${i}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${i}: ${m.text()}`); });
  return page;
}));
const began = Date.now();
const log = (text) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${text}`);
const ready = (page) => page.waitForSelector('html[data-ready=true]', { timeout: 40_000 });
const shoot = (page, name) => page.screenshot({ path: join(root, `docs/${name}.png`) });

await asha.goto(`http://127.0.0.1:${PORT}/`);
await ready(asha);
await asha.getByLabel('Callsign').fill('Asha');
await asha.getByRole('button', { name: 'Drive with friends' }).click();
await asha.waitForSelector('.roster li');
const { hash } = new URL(asha.url());
await tenzin.goto(`http://127.0.0.1:${PORT}/${hash}`);
await ready(tenzin);
await tenzin.getByLabel('Callsign').fill('Tenzin');
await tenzin.getByRole('button', { name: 'Join the drive' }).click();
await asha.waitForFunction(() => document.querySelectorAll('.roster li').length === 2);

/** Follows a list of legs, each `[trail, from, to, top speed, offset]`, then parks. */
const drive = (page, legs) => page.evaluate((list) => {
  const game = window.__game;
  const { followTrail, RouteDriver } = window.__tools;
  const driver = new RouteDriver(list.flatMap(([trail, from, to, speed, offset]) => followTrail(game.map.trails[trail], speed, { from, to, offset })));
  window.__driver = driver;
  game.autopilot = (truck) => driver.drive(truck);
}, legs);
const finished = (page, timeout) => page.waitForFunction(() => window.__driver.finished, undefined, { timeout });
const state = (page) => page.evaluate(() => window.__game.drive.expedition);
const hold = (page, input) => page.evaluate((i) => { window.__game.autopilot = () => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, lowRange: false, ...i }); }, input);
/** Low range, gently, along the middle of the shortcut. */
const crawl = (page, limit, throttle) => page.evaluate(([v, t]) => {
  const { nearestSample, headingAt } = window.__tools;
  const cut = window.__game.map.trails[1];
  window.__game.autopilot = (truck) => {
    const p = truck.body.translation();
    const q = truck.body.rotation();
    const h = headingAt(cut, Math.min(cut.count - 1, nearestSample(cut, p.x, p.z) + 3));
    const error = Math.atan2(h.x, h.z) - Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
    return { throttle: truck.forwardSpeed < v ? t : 0, brake: 0, handbrake: false, lowRange: true, steer: Math.max(-1, Math.min(1, 2 * Math.atan2(Math.sin(error), Math.cos(error)))) };
  };
}, [limit, throttle]);

const places = await asha.evaluate(() => {
  const { map } = window.__game;
  const [main, cut] = map.trails;
  const { nearestSample } = window.__tools;
  const bogs = [];
  for (let i = 0; i < cut.count; i++) {
    if (map.surfaceAt(cut.x[i], cut.z[i]) !== 6) continue;
    const last = bogs.at(-1);
    if (last && i - last.to < 4) last.to = i;
    else bogs.push({ from: i, to: i });
  }
  return { bogs, fork: nearestSample(main, cut.x[0], cut.z[0]), junction: nearestSample(main, cut.x[cut.count - 1], cut.z[cut.count - 1]), main: main.count, cut: cut.count };
});
const { bogs, fork, junction } = places;
const toFork = (offset) => [[0, 24, fork - 32, 10, offset], [0, fork - 26, fork - 6, 6, offset], [1, 4, 28, 6, 0]];
const toTop = (offset) => [[1, bogs[0].to + 12, places.cut - 28, 12, 0], [1, places.cut - 22, places.cut - 4, 7, 0], [0, junction + 8, places.main - 32, 11, offset]];

const depart = async () => {
  await asha.getByRole('button', { name: /Ready for a timed run|Drive it again/ }).first().click();
  await tenzin.keyboard.press('Enter');
  await asha.waitForFunction(() => window.__game.drive.expedition.phase === 'running', undefined, { timeout: 10_000 });
};
await hold(asha, { handbrake: true });
await hold(tenzin, { handbrake: true });
await depart();
log('departed together');
await shoot(asha, 'expedition-start');

// Asha goes first, takes the mud at speed and waits on the gravel beyond it.
await drive(asha, [...toFork(-1.6), [1, 34, bogs[0].to + 6, 12, 0]]);
await tenzin.waitForTimeout(6000);
await drive(tenzin, [...toFork(-1.6), [1, 34, bogs[0].from - 6, 5, 0]]);
await Promise.all([finished(asha, 90_000), finished(tenzin, 90_000)]);
log('both at the first bog');
await crawl(tenzin, 2.5, 0.6);
await tenzin.waitForTimeout(8000);
const stuck = await tenzin.evaluate(() => window.__game.drive.truck.wheels.map((w) => w.sink));
log(`Tenzin has dug in ${(Math.max(...stuck) * 100).toFixed(0)} cm`);
await shoot(tenzin, 'bogged');
await tenzin.keyboard.press('g');
await asha.waitForFunction(() => window.__game.drive.tow?.attached === false, undefined, { timeout: 5000 });
await shoot(asha, 'winch-request');
await asha.keyboard.press('g');
await asha.waitForFunction(() => window.__game.drive.tow?.attached === true, undefined, { timeout: 5000 });
log('winch attached');
const pulled = Date.now();
// Seen from the side, where the cable shows.
await asha.mouse.move(640, 360);
await asha.mouse.down();
await asha.mouse.move(1010, 330, { steps: 6 });
await asha.mouse.up();
await crawl(asha, 2.5, 0.6);
await asha.waitForTimeout(1800);
await shoot(asha, 'winch');
await tenzin.waitForFunction(() => window.__game.drive.truck.wheels.every((w) => w.surface !== 6), undefined, { timeout: 40_000 });
log(`pulled onto dry gravel in ${((Date.now() - pulled) / 1000).toFixed(1)} s`);
await asha.keyboard.press('x');
await tenzin.waitForFunction(() => window.__game.drive.tow === null);

await drive(asha, toTop(-1.6));
await tenzin.waitForTimeout(5000);
await drive(tenzin, toTop(-1.6));
await Promise.all([asha, tenzin].map((p) => p.waitForFunction(() => window.__game.drive.expedition.result !== null, undefined, { timeout: 280_000 })));
await asha.waitForTimeout(600);
await shoot(asha, 'summit');
const [seenByAsha, seenByTenzin] = [(await state(asha)).result, (await state(tenzin)).result];
if (JSON.stringify(seenByAsha) !== JSON.stringify(seenByTenzin)) throw new Error('The two pages disagree about the result');
log(`finished together: ${(seenByAsha.ticks / 60).toFixed(1)} s, ${seenByAsha.recoveries} recoveries`);
console.log(seenByAsha.drivers);
const corrections = await Promise.all([asha, tenzin].map((p) => p.evaluate(() => {
  const at = (list, q) => [...list].sort((a, b) => a - b)[Math.max(0, Math.ceil(list.length * q) - 1)] ?? 0;
  const { corrections: alone, eventCorrections: near, resyncs } = window.__game.drive.stats;
  return { alone: [at(alone, 0.95), at(alone, 1)], near: [at(near, 0.95), at(near, 1)], resyncs };
})));
console.log('Corrections in metres, p95 and worst:', JSON.stringify(corrections));

await hold(asha, { handbrake: true });
await hold(tenzin, { handbrake: true });
await depart();
const again = await state(tenzin);
const progress = await Promise.all([asha, tenzin].map((p) => p.evaluate(() => window.__game.drive.truck.progress)));
log('departed again in the same room');
if (again.result !== null || again.roster.some((d) => d.checkpoint !== 0 || d.recoveries !== 0 || d.finish !== null) || progress.some((p) => p.checkpoint !== 0 || p.done)) {
  throw new Error(`Something was left over: ${JSON.stringify({ again, progress })}`);
}
log('nothing left over from the last run');
console.log('Page errors:', errors);
await Promise.all(browsers.map((b) => b.close()));
process.exit(errors.length > 0 ? 1 : 0);
