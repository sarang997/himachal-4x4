/**
 * Has a robot drive parts of the journey in a real browser, and tells what every slow frame was busy with.
 * `node bench/himachal.mjs [--places panipat,kaza] [--seconds 14] [--backend webgl2] [--journey 6] [--uncapped]`
 * With URL set, it uses the server there instead of building and serving the game by itself.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { root, viteBin } from '../scripts/processes.mjs';
import { openBrowser } from './browser.mjs';

/** Where to start, in road samples of 4 m from a town, which way to go, the hour, and the weather and state of the road that are held. */
const PLACES = {
  panipat: { town: 'Panipat', plus: 60, way: 1, hour: 10, top: 25, sky: { cloud: 0.3 } },
  chandigarh: { town: 'Chandigarh', plus: -150, way: 1, hour: 17, top: 20, sky: { cloud: 0.4 } },
  shimla: { town: 'Shimla', plus: -60, way: 1, hour: 21, top: 14, sky: { cloud: 1, rain: 0.7 }, road: { wet: 1 } },
  kullu: { town: 'Kullu', plus: -90, way: 1, hour: 11, top: 16, sky: { cloud: 0.2 } },
  marhi: { town: 'Marhi', plus: 10, way: 1, hour: 14, top: 12, sky: { cloud: 1, snow: 0.8, warmth: -5 }, road: { fresh: 0.6, freeze: 0.5 } },
  kaza: { town: 'Kaza', plus: -100, way: 1, hour: 12, top: 16, sky: { cloud: 0.2 } },
};

const { values } = parseArgs({
  options: {
    places: { type: 'string', default: Object.keys(PLACES).join(',') },
    seconds: { type: 'string', default: '14' },
    backend: { type: 'string', default: 'auto' }, // auto or webgl2
    journey: { type: 'string', default: '0' }, // jumps from town to town afterwards, for memory
    headed: { type: 'boolean', default: false },
    uncapped: { type: 'boolean', default: false },
    longest: { type: 'string', default: '4' }, // slow frames to tell about for each place
    pictures: { type: 'string' }, // folder for a picture of each place
  },
});

let server = null;
let url = process.env.URL;
if (!url) {
  const { preview } = await import('vite');
  const built = spawnSync(process.execPath, [viteBin, 'build', 'apps/client', '--mode', 'bench', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status ?? 1);
  server = await preview({ root: join(root, 'apps/client'), mode: 'bench', logLevel: 'error', build: { outDir: 'dist-bench' }, preview: { port: 4180, host: '127.0.0.1' } });
  url = server.resolvedUrls.local[0];
}

/** Runs in the page: puts a clock on every part of the game, and counts what goes to the graphics card. */
function instrument() {
  const game = window.__game;
  const { scenery } = game;
  const { renderer } = game.gfx;
  const probe = (window.__probe = { frames: [], spans: {}, bytes: 0, sends: 0, pipelines: 0, last: 0, on: false, gpu: [] });
  const clock = (thing, name, method) => {
    const old = thing?.[method];
    if (typeof old !== 'function') return;
    thing[method] = function (...a) {
      const t = performance.now();
      try { return old.apply(this, a); } finally { probe.spans[name] = (probe.spans[name] ?? 0) + performance.now() - t; }
    };
  };
  for (const [name, thing] of Object.entries({
    ground: scenery.ground, shade: scenery.shade, stands: scenery.stands, flora: scenery.flora, town: scenery.town, props: scenery.props, meadow: scenery.meadow, bores: scenery.bores,
    sky: scenery.sky, lamps: scenery.sky.lamps, fall: scenery.fall, splashes: scenery.splashes, streaks: scenery.streaks, traffic: game.traffic, audio: game.audio, hud: game.hud,
  })) clock(thing, name, name === 'sky' ? 'advance' : 'update');
  for (const [name, thing] of Object.entries({ 'flora+': scenery.flora, 'town+': scenery.town, 'props+': scenery.props, 'lamps+': scenery.sky.lamps })) {
    clock(thing, name, 'add');
    clock(thing, `${name.slice(0, -1)}-`, 'remove');
  }
  clock(scenery.ground, 'ground+', 'add');
  clock(game.drive, 'simulation', 'advance');
  clock(game.drive.flow, 'road traffic', 'drive');
  clock(game.drive.roaming, 'roaming', 'update');
  clock(scenery, 'scenery', 'update');
  clock(renderer, 'render', 'render');
  const count = (proto, method, size) => {
    const old = proto?.[method];
    if (!old) return;
    proto[method] = function (...a) {
      const t = performance.now();
      const r = old.apply(this, a);
      probe.bytes += size(a);
      probe.sends++;
      probe.spans[method] = (probe.spans[method] ?? 0) + performance.now() - t;
      return r;
    };
  };
  const of = (d) => d?.byteLength ?? 0;
  if (window.GPUQueue) {
    count(GPUQueue.prototype, 'writeBuffer', (a) => (a[4] !== undefined ? a[4] * (a[2].BYTES_PER_ELEMENT ?? 1) : of(a[2])));
    count(GPUQueue.prototype, 'writeTexture', (a) => { const s = a[3]; return (a[2].bytesPerRow ?? 0) * (s.height ?? s[1] ?? 1) * (s.depthOrArrayLayers ?? s[2] ?? 1); });
    count(GPUDevice.prototype, 'createBuffer', (a) => (a[0].mappedAtCreation ? a[0].size : 0));
    for (const m of ['createRenderPipeline', 'createRenderPipelineAsync']) {
      const old = GPUDevice.prototype[m];
      GPUDevice.prototype[m] = function (d) { probe.pipelines++; if (probe.on) (probe.made ??= []).push(d.label); return old.call(this, d); };
    }
  }
  const gl = WebGL2RenderingContext.prototype;
  count(gl, 'bufferData', (a) => (typeof a[1] === 'number' ? 0 : of(a[1])));
  count(gl, 'bufferSubData', (a) => (a[4] !== undefined ? a[4] * a[2].BYTES_PER_ELEMENT : of(a[2])));
  count(gl, 'texSubImage3D', (a) => of(a[10]));
  count(gl, 'texSubImage2D', (a) => of(a[8]));
  count(gl, 'generateMipmap', () => 0);
  count(gl, 'linkProgram', () => { probe.pipelines++; return 0; });
  if (renderer.backend.device?.features.has('timestamp-query')) renderer.backend.trackTimestamp = true;

  // The time between two frames is down to what ran since the first of them began.
  const frame = game.frame;
  game.frame = function (now) {
    if (probe.on && probe.last) probe.frames.push({ interval: now - probe.last, script: probe.script, spans: probe.spans, bytes: probe.bytes, sends: probe.sends, pipelines: probe.pipelines, draws: probe.draws, triangles: probe.triangles });
    probe.last = now;
    [probe.spans, probe.bytes, probe.sends, probe.pipelines] = [{}, 0, 0, 0];
    const t = performance.now();
    frame.call(game, now);
    probe.script = performance.now() - t;
    probe.draws = renderer.info.render.drawCalls;
    probe.triangles = renderer.info.render.triangles;
    if (renderer.backend.trackTimestamp && !probe.asking) {
      probe.asking = true;
      renderer.resolveTimestampsAsync('render').then((ms) => { probe.asking = false; if (probe.on && ms > 0) probe.gpu.push(ms); }, () => { probe.asking = false; });
    }
  };
}

/** Runs in the page: sets the robot down somewhere, and drives for a while. */
async function drive({ town, plus, way, hour, top, sky, road, seconds, settle }) {
  const game = window.__game;
  const { drive: d, scenery } = game;
  const probe = window.__probe;
  const place = d.net.land.data.places.find((p) => p.name.toLowerCase().startsWith(town.toLowerCase()));
  d.weather.held = sky;
  d.weather.hours = hour;
  d.weather.__advance ??= d.weather.advance.bind(d.weather);
  d.weather.advance = (...a) => { d.weather.__advance(...a); Object.assign(d.weather, road); };
  const from = place.sample + plus;
  const { count } = d.net.land.roads[place.road];
  const began = performance.now();
  if (settle) await game.move(() => d.travel(d.net.pad(place.road, from, way)));
  else d.travel(d.net.pad(place.road, from, way));
  const moved = performance.now() - began;
  const robot = new window.__tools.RoadRobot(d.net, d.roaming, [{ road: place.road, from, to: way > 0 ? count - 4 : 3 }], top);
  robot.traffic = d.flow;
  game.autopilot = (truck) => robot.drive(truck);
  Object.assign(probe, { frames: [], gpu: [], made: [], last: 0, on: true });
  await new Promise((done) => setTimeout(done, seconds * 1000));
  probe.on = false;
  game.autopilot = null;
  const { memory } = game.gfx.renderer.info;
  return { moved, frames: probe.frames, gpu: probe.gpu, made: probe.made, metres: robot.travelled, standing: scenery.standing, memory: { ...memory }, heap: performance.memory?.usedJSHeapSize ?? 0 };
}

const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return +(s[Math.max(0, Math.ceil(s.length * q) - 1)] ?? 0).toFixed(2); };
const top = (spans, n) => Object.entries(spans).filter(([, v]) => v > 0.4).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ');

const browser = await openBrowser({ headless: !values.headed, uncapped: values.uncapped });
const report = { createdAt: new Date().toISOString(), backend: values.backend, ceiling: browser.ceiling, places: {}, journey: [] };
try {
  const page = await browser.context.newPage();
  let said = 0;
  page.on('pageerror', (e) => console.log('Page error:', e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && said++ < 12) console.log(`${m.type()}:`, m.text().slice(0, 400)); });
  const opened = Date.now();
  await page.goto(`${url}?map=himachal&sky=100${values.backend === 'webgl2' ? '&backend=webgl2' : ''}`);
  await page.waitForSelector('html[data-ready=true], .fault', { timeout: 90_000, state: 'attached' });
  report.ready = Date.now() - opened;
  await page.evaluate(() => document.querySelector('.card')?.classList.add('gone'));
  await page.evaluate(instrument);
  console.log(`Ready in ${(report.ready / 1000).toFixed(1)} s, display ceiling ${browser.ceiling}, load ${loadavg().map((v) => v.toFixed(1)).join(' ')}`);
  for (const name of values.places.split(',').filter(Boolean)) {
    const r = await page.evaluate(drive, { ...PLACES[name], seconds: Number(values.seconds), settle: true });
    const { frames } = r;
    if (values.pictures) await page.screenshot({ path: join(values.pictures, `${name}-${values.backend}.png`) });
    const all = (key) => frames.map((f) => f[key]);
    const mean = {};
    for (const f of frames) for (const [k, v] of Object.entries(f.spans)) mean[k] = (mean[k] ?? 0) + v / frames.length;
    const line = {
      frames: frames.length, metres: Math.round(r.metres), move: Math.round(r.moved), interval: [0.5, 0.95, 0.99, 1].map((q) => at(all('interval'), q)), over50: frames.filter((f) => f.interval > 50).length,
      script: [0.5, 0.95, 0.99, 1].map((q) => at(all('script'), q)), gpu: r.gpu.length ? [0.5, 0.95, 1].map((q) => at(r.gpu, q)) : null,
      draws: [0.5, 1].map((q) => at(all('draws'), q)), triangles: [0.5, 1].map((q) => at(all('triangles'), q)), kilobytes: [0.5, 0.95, 1].map((q) => Math.round(at(all('bytes'), q) / 1024)),
      pipelines: frames.reduce((n, f) => n + f.pipelines, 0), made: [...new Set(r.made)], mean: Object.fromEntries(Object.entries(mean).filter(([, v]) => v > 0.03).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, +v.toFixed(2)])),
      heapMB: Math.round(r.heap / 2 ** 20), gpuMB: Math.round((r.memory.total ?? 0) / 2 ** 20), geometries: r.memory.geometries, textures: r.memory.textures, load: +loadavg()[0].toFixed(1),
    };
    report.places[name] = line;
    console.log(`\n${name}:`, JSON.stringify(line));
    for (const f of [...frames].sort((a, b) => b.interval - a.interval).slice(0, Number(values.longest))) console.log(`   ${f.interval.toFixed(0)} ms, script ${(f.script ?? 0).toFixed(1)}, ${Math.round(f.bytes / 1024)} KB in ${f.sends}, pipelines ${f.pipelines}: ${top(f.spans, 9)}`);
    const busiest = [...frames].sort((a, b) => (b.script ?? 0) - (a.script ?? 0)).slice(0, 3);
    for (const f of busiest) console.log(`   most script ${(f.script ?? 0).toFixed(1)} ms (frame ${f.interval.toFixed(0)}): ${top(f.spans, 9)}`);
  }
  // Jumps without waiting, over and over: whatever is not given back shows up here.
  const towns = ['Delhi', 'Manali', 'Kaza', 'Shimla', 'Chandigarh', 'Keylong', 'Dharamshala', 'Kalpa'];
  for (let i = 0; i < Number(values.journey); i++) {
    const r = await page.evaluate(drive, { town: towns[i % towns.length], plus: 40, way: towns[i % towns.length] === 'Kaza' || towns[i % towns.length] === 'Manali' ? -1 : 1, hour: 10, top: 20, sky: null, seconds: 5, settle: false });
    const line = { town: towns[i % towns.length], heapMB: Math.round(r.heap / 2 ** 20), gpuMB: Math.round((r.memory.total ?? 0) / 2 ** 20), geometries: r.memory.geometries, attributes: r.memory.attributes, textures: r.memory.textures, p99: at(r.frames.map((f) => f.interval), 0.99), longest: at(r.frames.map((f) => f.interval), 1) };
    report.journey.push(line);
    console.log('Jump', JSON.stringify(line));
  }
} finally {
  await browser.close();
  await server?.close();
}
const directory = join(root, 'bench/reports');
mkdirSync(directory, { recursive: true });
const file = join(directory, `himachal-${report.createdAt.replace(/[:.]/g, '-')}.json`);
writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
console.log(`Saved ${file}`);
