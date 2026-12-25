/** Sends robot drivers along the roads without graphics. Run `node tools/himachal/robot.ts Delhi Manali`, or with no names to drive every road. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { JourneyDrive } from '../../packages/netcode/src/journey.ts';
import { initPhysics, NEUTRAL_INPUT, RoadRobot } from '../../packages/sim/src/index.ts';
import { decodeWorld, Land, ROAD_STEP, SURFACES, type Leg } from '../../packages/world/src/index.ts';

export function readLand(): Land {
  return new Land(decodeWorld(gunzipSync(readFileSync(new URL('../../apps/client/public/worlds/himachal.world', import.meta.url)))));
}

export interface Trip { readonly metres: number; readonly seconds: number; readonly stuck: number; readonly recoveries: number; readonly flips: number; readonly worstStep: number; readonly p99Step: number; readonly faults: string[] }

/** Drives a list of legs, and reports how it went. `limit` is in seconds of driving. */
export function drive(land: Land, legs: readonly Leg[], limit: number, say: (line: string) => void = () => undefined): Trip {
  const net = new JourneyDrive(land, { x: land.roads[legs[0]!.road]!.x[legs[0]!.from]!, z: land.roads[legs[0]!.road]!.z[legs[0]!.from]!, yaw: 0 });
  const first = legs[0]!;
  net.travel(net.net.pad(first.road, first.from, first.to > first.from ? 1 : -1));
  const robot = new RoadRobot(net.net, net.roaming, legs);
  const faults: string[] = [];
  const steps: number[] = [];
  let [flips, tipped, tick, recoveries] = [0, 0, 0, 0];
  const place = (): string => {
    const leg = legs[Math.min(robot.leg, legs.length - 1)]!;
    const road = land.roads[leg.road]!;
    const i = Math.min(road.count - 1, Math.max(0, Math.round(robot.s / ROAD_STEP)));
    return `${road.id} at ${(robot.s / 1000).toFixed(2)} km (${road.x[i]!.toFixed(0)}, ${road.z[i]!.toFixed(0)})`;
  };
  let lastFault = -1e9;
  let [best, since] = [0, 0];
  while (!robot.finished && tick < limit * 60) {
    const recover = tipped > 120 || robot.astray > 40;
    if (recover) {
      recoveries++;
      tipped = 0;
    }
    robot.trust = net.weather.grip ** 2;
    const t0 = performance.now();
    net.step((truck) => ({ ...(robot.finished ? NEUTRAL_INPUT : robot.drive(truck)), recover }));
    steps.push(performance.now() - t0);
    tick++;
    if (robot.travelled > best + 2) [best, since] = [robot.travelled, 0];
    else if (++since > 1500) {
      // Going nowhere for 25 seconds. Note it and carry on beyond.
      faults.push(`blocked on ${place()}`);
      const leg = legs[Math.min(robot.leg, legs.length - 1)]!;
      const way = Math.sign(leg.to - leg.from) as 1 | -1;
      robot.s += way * 48;
      if ((leg.to * ROAD_STEP - robot.s) * way < 8) break;
      net.travel(net.net.pad(leg.road, Math.round(robot.s / ROAD_STEP), way));
      robot.s = Math.round(robot.s / ROAD_STEP) * ROAD_STEP;
      [best, since] = [robot.travelled, 0];
    }
    tipped = net.truck.uprightness < 0.35 ? tipped + 1 : 0;
    if (tipped === 1) flips++;
    if ((tipped === 1 || robot.astray > 6 || recover) && tick - lastFault > 300) {
      lastFault = tick;
      faults.push(`${recover ? 'recovered' : tipped ? 'on its side' : `astray by ${robot.astray.toFixed(1)} m`} on ${place()} doing ${(net.truck.forwardSpeed * 3.6).toFixed(0)} km/h on ${SURFACES[net.truck.wheels[0]!.surface].name}`);
    }
    if (tick % 7200 === 0) say(`${(tick / 3600).toFixed(0)} min: ${place()}, ${(robot.left / 1000).toFixed(1)} km left`);
  }
  if (!robot.finished && tick >= limit * 60) faults.push(`gave up on ${place()} with ${(robot.left / 1000).toFixed(1)} km left`);
  const metres = robot.travelled;
  net.dispose();
  steps.sort((a, b) => a - b);
  return { metres, seconds: tick / 60, stuck: robot.stuck, recoveries, flips, worstStep: steps[steps.length - 1]!, p99Step: steps[Math.floor(steps.length * 0.99)]!, faults };
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll(' ', '%20')}`) {
  await initPhysics();
  const land = readLand();
  const [from, to] = process.argv.slice(2);
  const { RoadNet } = await import('../../packages/world/src/index.ts');
  const net = new RoadNet(land);
  const find = (name: string): { road: number; sample: number } => {
    const place = land.data.places.find((p) => p.name.toLowerCase().startsWith(name.toLowerCase()));
    if (!place) throw new Error(`No place is called ${name}`);
    return place;
  };
  const trips: { name: string; legs: Leg[] }[] = from && to ? [{ name: `${from} to ${to}`, legs: net.route(find(from), find(to))! }]
    : land.roads.filter((r) => !from || r.id === from).map((r) => ({ name: r.name, legs: [{ road: land.roads.indexOf(r), from: 3, to: r.count - 4 }] }));
  for (const { name, legs } of trips) {
    const t = performance.now();
    const trip = drive(land, legs, 7200);
    console.log(`${name}: ${(trip.metres / 1000).toFixed(1)} km in ${(trip.seconds / 60).toFixed(1)} min (${((trip.metres / trip.seconds) * 3.6).toFixed(0)} km/h), stuck ${trip.stuck}, tipped ${trip.flips}, recovered ${trip.recoveries}, step p99 ${trip.p99Step.toFixed(2)} ms, worst ${trip.worstStep.toFixed(1)} ms [${((performance.now() - t) / 1000).toFixed(0)} s]`);
    for (const f of trip.faults.slice(0, 12)) console.log(`   ${f}`);
  }
}
