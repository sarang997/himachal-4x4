// Frame times in a real browser that shares its drive with three moving trucks over a delayed connection.
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { root, viteBin } from '../scripts/processes.mjs';
import { openBrowser } from './browser.mjs';

const PORT = 4197;
const seconds = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 30);
const headless = process.argv.includes('--headless');
process.env.BUILD_DIR = 'dist-test';
for (const app of ['client', 'server']) {
  const built = spawnSync(process.execPath, [viteBin, 'build', `apps/${app}`, '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) process.exit(1);
}
const server = spawn(process.execPath, ['apps/server/dist-test/main.js'], {
  cwd: root, env: { ...process.env, PORT: String(PORT), CLIENT_DIR: join(root, 'apps/client/dist-test') }, stdio: ['ignore', 'pipe', 'inherit'],
});
let bots = null;
process.on('exit', () => { server.kill(); bots?.kill(); });
await new Promise((ready) => server.stdout.once('data', ready));

const browser = await openBrowser({ headless });
const page = await browser.context.newPage();
await page.goto(`http://127.0.0.1:${PORT}/`);
await page.waitForSelector('html[data-ready=true]', { timeout: 30_000 });
await page.getByRole('button', { name: 'Drive with friends' }).click();
await page.waitForSelector('.roster li');
const { hash } = new URL(page.url());
// The bots are local child processes, and the invite is never printed.
bots = spawn(process.execPath, ['bench/soak.ts', '--port', String(PORT), '--join', hash, '--clients', '3', '--drop', '0', '--seconds', String(seconds + 12)], { cwd: root, stdio: 'ignore' });
await page.waitForFunction(() => document.querySelectorAll('.roster li').length === 4, undefined, { timeout: 20_000 });
await page.keyboard.press('F3');
await page.bringToFront();
// Parked at camp, where the others line up and set off in front of the camera.
await page.keyboard.down('Space');
await page.waitForTimeout(1000);
await page.keyboard.press('F3');
await page.screenshot({ path: join(root, 'docs/crowd.png') });
await page.keyboard.press('F3');
const intervals = await page.evaluate((ms) => new Promise((done) => {
  const list = [];
  let last = performance.now();
  const end = last + ms;
  const frame = (now) => {
    list.push(now - last);
    last = now;
    if (now < end) requestAnimationFrame(frame);
    else done(list.slice(1));
  };
  requestAnimationFrame(frame);
}), seconds * 1000);
const overlay = await page.locator('.diagnostics table').first().innerText();
intervals.sort((a, b) => a - b);
const at = (q) => +intervals[Math.max(0, Math.ceil(intervals.length * q) - 1)].toFixed(1);
console.log({ frames: intervals.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), over50ms: intervals.filter((v) => v > 50).length });
console.log(overlay);
await browser.close();
process.exit(0);
