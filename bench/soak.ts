// Drives real clients against a real server over a delayed connection and reports what they saw.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Client } from '@colyseus/sdk';
import { OnlineDrive, type ExpeditionState } from '@switchback/netcode';
import { createFingerprint, MESSAGE, parseHealthReport, parseInvite, ROOM_NAME, type Welcome } from '@switchback/protocol';
import { FIGURE_EIGHT, initPhysics, NEUTRAL_INPUT, PROVING_LAP, RouteDriver, thereAndBack, tuningHash, type Truck } from '@switchback/sim';
import { DEFAULT_MAP, getMap, terrainChecksum } from '@switchback/world';

const { values } = parseArgs({
  options: {
    seconds: { type: 'string', default: '45' },
    clients: { type: 'string', default: '4' },
    rtt: { type: 'string', default: '100' },
    jitter: { type: 'string', default: '20' },
    /** Seconds between dropped connections, or 0 for none. */
    drop: { type: 'string', default: '20' },
    /** Joins this `#join=` invite on a running server instead of starting one. */
    join: { type: 'string' },
    port: { type: 'string', default: '4195' },
    map: { type: 'string', default: DEFAULT_MAP },
  },
});
const seconds = Number(values.seconds);
const rtt = Number(values.rtt);
const jitter = Number(values.jitter);
const root = join(import.meta.dirname, '..');
const PORT = Number(values.port);
const invite = values.join ? parseInvite(values.join) : null;
const LAGGED = 4196;

/** Forwards bytes in order, each chunk held for half the round trip give or take the jitter. */
function forward(from: Socket, to: Socket): void {
  let last = 0;
  // Timers with nearly equal delays can fire out of order, so each one runs whatever is next in line.
  const line: (() => void)[] = [];
  const later = (act: () => void): void => {
    last = Math.max(last, performance.now() + rtt / 2 + ((Math.random() * 2 - 1) * jitter) / 2);
    line.push(act);
    setTimeout(() => line.shift()!(), last - performance.now());
  };
  from.on('data', (chunk) => later(() => to.writable && to.write(chunk)));
  from.on('close', () => later(() => to.destroy()));
  from.on('error', () => undefined);
}
const proxied = new Set<Socket>();
const proxy = createServer((socket) => {
  const upstream = connect(PORT, '127.0.0.1');
  socket.setNoDelay(true);
  upstream.setNoDelay(true);
  proxied.add(socket);
  socket.on('close', () => proxied.delete(socket));
  forward(socket, upstream);
  forward(upstream, socket);
}).listen(LAGGED, '127.0.0.1');

const server = invite ? null : spawn(process.execPath, ['apps/server/src/main.ts'], { cwd: root, env: { ...process.env, PORT: String(PORT), MAP: values.map }, stdio: ['ignore', 'pipe', 'inherit'] });
// Never leave the server behind, whatever ends this script.
process.on('exit', () => server?.kill());
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));
if (server) await new Promise((ready) => server.stdout.once('data', ready));

const quantile = (list: readonly number[], q: number): number => {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(s.length * q) - 1)] ?? 0;
};

await initPhysics();
const map = getMap(values.map)!;
/** A first leg short enough that everyone meets the others coming back. */
const routes = map.trails.length > 0
  ? [0, 1, 2, 3].map((i) => thereAndBack(map.trails[0]!, { from: 24 + i * 8, to: 420 + i * 30, aside: 1.7, up: 9 + i * 0.6 }))
  : [PROVING_LAP, FIGURE_EIGHT, PROVING_LAP, FIGURE_EIGHT];
const options = { ...createFingerprint(map, tuningHash(), terrainChecksum(map)), key: invite?.key ?? 'soak-test-key-0123456789' };
let roomId = invite?.roomId ?? '';
const quiet: number[] = [];
const eventful: number[] = [];
const gaps: number[] = [];

async function player(index: number) {
  const client = new Client(`http://127.0.0.1:${LAGGED}`);
  const mine = { ...options, callsign: `Soak ${index + 1}` };
  const room = await (roomId ? client.joinById(roomId, mine) : client.create(ROOM_NAME, mine));
  roomId = room.roomId;
  Object.assign(room.reconnection, { minUptime: 0, delay: 200, maxDelay: 1200, maxEnqueuedMessages: 0 });
  const state = { drive: null as OnlineDrive | null, drops: 0, resumed: 0, ended: false, room, ping: [] as number[] };
  let last = 0;
  room.onMessage(MESSAGE.roster, () => undefined);
  room.onMessage(MESSAGE.expedition, (e: ExpeditionState) => { if (state.drive) state.drive.expedition = e; });
  room.onMessage(MESSAGE.tow, () => undefined);
  room.onMessage(MESSAGE.welcome, (w: Welcome) => {
    if (state.drive) state.drive.reset();
    else state.drive = new OnlineDrive(map, w.slot, (bytes) => { if (room.connection.isOpen) room.sendBytes(MESSAGE.input, bytes); });
    last = 0;
  });
  room.onMessage(MESSAGE.snapshot, (bytes: Uint8Array) => {
    const now = performance.now();
    if (last) gaps.push(now - last);
    last = now;
    state.drive?.receive(bytes);
  });
  room.onDrop(() => { state.drops++; });
  room.onReconnect(() => { state.resumed++; });
  room.onLeave(() => { state.ended = true; });

  const lap = new RouteDriver(routes[index % routes.length]!, true);
  let stuck = 0;
  // Followers set off later, so that the drive covers both close company and open ground.
  const departs = performance.now() + Math.floor(index / 2) * 14_000;
  const sample = (truck: Truck) => {
    if (performance.now() < departs) return { ...NEUTRAL_INPUT, handbrake: true, recover: false };
    // A pile-up can wedge a scripted driver, so it recovers as a person would.
    stuck = Math.abs(truck.forwardSpeed) < 0.4 ? stuck + 1 : 0;
    const recover = stuck > 360;
    if (recover) stuck = 0;
    return { ...NEUTRAL_INPUT, ...lap.drive(truck), recover };
  };
  let before = performance.now();
  const frame = setInterval(() => {
    const now = performance.now();
    state.drive?.advance((now - before) / 1000, sample);
    before = now;
  }, 1000 / 60);
  const pinger = setInterval(() => room.ping((ms) => state.ping.push(ms)), 1000);
  return { state, lap, stop: () => { clearInterval(frame); clearInterval(pinger); } };
}

const players: Awaited<ReturnType<typeof player>>[] = [];
for (let i = 0; i < Number(values.clients); i++) players.push(await player(i));
const began = performance.now();
const elapsed = (): number => (performance.now() - began) / 1000;
const drop = Number(values.drop);
let nextDrop = drop;
let cuts = 0;
/** Speed sampled once a second, which adds up to distance. */
const driven = players.map(() => 0);
const health: { p95: number; backlog: number; dropped: number; skipped: number; memoryMB: number }[] = [];

while (elapsed() < seconds) {
  await new Promise((r) => setTimeout(r, 1000));
  const report = parseHealthReport(await (await fetch(`http://127.0.0.1:${PORT}/health`)).json());
  if (!report) throw new Error('The server sent an unexpected health report');
  health.push({ p95: report.stepMs.p95, backlog: report.backlogTicks, dropped: report.droppedTicks, skipped: report.skippedSnapshots, memoryMB: process.memoryUsage().rss / 1e6 });
  players.forEach(({ state }, i) => {
    const s = state.drive?.truck?.captureState();
    if (s) driven[i] = driven[i]! + Math.hypot(s[7]!, s[9]!);
  });
  for (const { state } of players) {
    if (!state.drive) continue;
    quiet.push(...state.drive.stats.corrections.splice(0));
    eventful.push(...state.drive.stats.eventCorrections.splice(0));
  }
  if (drop > 0 && elapsed() > nextDrop && elapsed() < seconds - 10) {
    nextDrop += drop;
    const sockets = [...proxied];
    sockets[cuts++ % sockets.length]?.destroy();
  }
}

const tail = health.at(-1)!;
const stats = players.map(({ state }) => state.drive!.stats);
const result = {
  createdAt: new Date().toISOString(),
  clients: players.length, seconds: Math.round(elapsed()), roundTripMs: rtt, jitterMs: jitter,
  measuredRoundTripMs: { p50: quantile(players.flatMap((p) => p.state.ping), 0.5), p95: quantile(players.flatMap((p) => p.state.ping), 0.95) },
  correctionMetres: { samples: quiet.length, p50: quantile(quiet, 0.5), p95: quantile(quiet, 0.95), p99: quantile(quiet, 0.99), max: quantile(quiet, 1) },
  nearOthersMetres: { samples: eventful.length, p50: quantile(eventful, 0.5), p95: quantile(eventful, 0.95), p99: quantile(eventful, 0.99), max: quantile(eventful, 1) },
  snapshotGapMs: { p50: quantile(gaps, 0.5), p95: quantile(gaps, 0.95), p99: quantile(gaps, 0.99) },
  lateSnapshots: stats.map((s) => `${s.late}/${s.snapshots}`), resyncs: stats.map((s) => s.resyncs),
  laps: players.map((p) => p.lap.laps), metresDriven: driven.map(Math.round),
  connections: { cut: cuts, dropped: players.reduce((n, p) => n + p.state.drops, 0), resumed: players.reduce((n, p) => n + p.state.resumed, 0), ended: players.filter((p) => p.state.ended).length },
  server: {
    stepP95Ms: quantile(health.map((h) => h.p95), 0.95), worstBacklogTicks: Math.max(...health.map((h) => h.backlog)),
    droppedTicks: tail.dropped, skippedSnapshots: tail.skipped,
  },
};
console.log(JSON.stringify(result, null, 2));
const directory = join(root, 'bench/reports');
mkdirSync(directory, { recursive: true });
writeFileSync(join(directory, `soak-${result.createdAt.replace(/[:.]/g, '-')}.json`), `${JSON.stringify(result, null, 2)}\n`);

for (const p of players) {
  p.stop();
  void p.state.room.leave();
}
await new Promise((r) => setTimeout(r, 400));
proxy.close();
process.exit(result.connections.ended === 0 ? 0 : 1);
