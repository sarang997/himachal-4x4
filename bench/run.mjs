import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { preview } from 'vite';
import { root, viteBin } from '../scripts/processes.mjs';
import { openBrowser } from './browser.mjs';
import { benchSimulation } from './sim-drive.ts';

const { values } = parseArgs({
  options: {
    seconds: { type: 'string', default: '30' },
    warmup: { type: 'string', default: '5' },
    runs: { type: 'string', default: '1' },
    backend: { type: 'string', default: 'auto' }, // auto or webgl2
    map: { type: 'string' }, // proving-ground, or the valley when left out
    route: { type: 'string' }, // main, shortcut or highway
    way: { type: 'string' }, // 1 to climb the highway, -1 to come down it
    from: { type: 'string' }, // metres along the route
    to: { type: 'string' },
    tour: { type: 'string' }, // laps of the whole route, up and down, faster than life
    'sim-only': { type: 'boolean', default: false },
    headless: { type: 'boolean', default: false },
    uncapped: { type: 'boolean', default: false }, // draws as fast as it can, which shows how much is in hand
  },
});

const quiet = (cmd, args) => {
  try { return execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
};
const power = quiet('pmset', ['-g', 'batt']);
const report = {
  createdAt: new Date().toISOString(),
  commit: quiet('git', ['rev-parse', '--short', 'HEAD']) ?? 'uncommitted',
  dirty: Boolean(quiet('git', ['status', '--porcelain'])),
  machine: {
    cpu: cpus()[0]?.model, cores: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30),
    os: `${process.platform} ${release()}`, node: process.version,
    power: power ? (power.includes('AC Power') ? 'mains' : 'battery') : 'unknown',
    lowPowerMode: /lowpowermode\s+1/.test(quiet('pmset', ['-g']) ?? ''),
  },
  preset: 'default',
  players: 1,
  simulation: await benchSimulation(),
  client: [],
};
console.log('Simulation, four trucks:', report.simulation.stepMs);

if (!values['sim-only']) {
  const built = spawnSync(process.execPath, [viteBin, 'build', 'apps/client', '--mode', 'bench', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status ?? 1);
  const server = await preview({ root: join(root, 'apps/client'), mode: 'bench', logLevel: 'error', build: { outDir: 'dist-bench' }, preview: { port: 4180, host: '127.0.0.1' } });
  const browser = await openBrowser({ headless: values.headless, uncapped: values.uncapped });
  report.displayCeilingFps = browser.ceiling;
  try {
    for (let run = 1; run <= Number(values.runs); run++) {
      const page = await browser.context.newPage();
      const query = new URLSearchParams({ bench: '1', seconds: values.seconds, warmup: values.warmup });
      if (values.backend === 'webgl2') query.set('backend', 'webgl2');
      for (const key of ['map', 'route', 'way', 'from', 'to']) if (values[key]) query.set(key, values[key]);
      if (values.tour) {
        query.delete('bench');
        query.set('tour', values.tour);
        page.on('console', (m) => { if (m.text().startsWith('Lap')) console.log(m.text()); });
        await page.goto(`${server.resolvedUrls.local[0]}?${query}`);
        await page.waitForFunction(() => window.__tour !== undefined, undefined, { timeout: 60_000 });
        await page.bringToFront();
        report.tour = await page.evaluate(() => window.__tour);
        await page.close();
        continue;
      }
      await page.goto(`${server.resolvedUrls.local[0]}?${query}`);
      await page.waitForFunction(() => window.__bench !== undefined, undefined, { timeout: 30_000 });
      await page.bringToFront();
      const result = await page.evaluate(() => window.__bench);
      report.client.push({ run, browser: browser.name, ...(values.route || values.from ? { route: values.route ?? 'main', from: Number(values.from ?? 0) } : {}), headless: values.headless, uncapped: values.uncapped, ...result });
      console.log(`Client run ${run}, ${result.backend}:`, { ceiling: browser.ceiling, fpsMedian: +result.fpsMedian.toFixed(1), ...result.intervalMs, stalls: result.stallsOver50ms, cpuP95: result.cpuFrameMs.p95 });
      await page.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

const directory = join(root, 'bench/reports');
mkdirSync(directory, { recursive: true });
const file = join(directory, `${report.createdAt.replace(/[:.]/g, '-')}.json`);
writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
console.log(`Saved ${file}`);
