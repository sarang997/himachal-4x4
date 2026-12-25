import { beforeAll, describe, expect, it } from 'vitest';
import { JourneyDrive } from '@switchback/netcode';
import { fairWeather, forecast, initPhysics, JourneyWeather, patches, patchEdge, RoadRobot, type Weather } from '@switchback/sim';
import { hash2, REAL_HEIGHT, RoadNet, Surface, tunnelsOf } from '@switchback/world';
import { report } from './helpers.ts';
import { land, placeNamed } from './journey.ts';

const NAMES = ['Delhi', 'Chandigarh', 'Shimla', 'Mandi', 'Manali', 'Rohtang La', 'Kaza'] as const;
const at = (name: string): { x: number; y: number; z: number } => {
  const { road, sample } = placeNamed(name);
  const r = land.roads[road]!;
  return { x: r.x[sample]!, y: r.y[sample]!, z: r.z[sample]! };
};
const sky = (seed: number, name: string, hours: number): Weather => {
  const p = at(name);
  return forecast(seed, p.x, p.y, p.z, hours, fairWeather());
};
/** Weather that is held as it is, on a truck that stands at a place for a while. */
function hold(weather: JourneyWeather, name: string, seconds: number, now: Partial<Weather>): void {
  const p = at(name);
  weather.held = now;
  weather.altitude = p.y * REAL_HEIGHT;
  for (let t = 0; t < seconds; t += 0.1) weather.advance(0.1, p.x, p.y, p.z);
}

beforeAll(initPhysics);

describe('the forecast', () => {
  it('is the same for everyone with the same seed and hour, and differs between seeds', () => {
    let different = 0;
    for (let k = 0; k < 200; k++) {
      const [name, hours] = [NAMES[k % NAMES.length]!, hash2(k, 1, 5) * 200];
      expect(sky(100, name, hours)).toEqual(sky(100, name, hours));
      const [a, b] = [sky(100, name, hours), sky(4242, name, hours)];
      if (Math.abs(a.cloud - b.cloud) + Math.abs(a.wind - b.wind) + Math.abs(a.rain - b.rain) > 0.02) different++;
    }
    expect(different).toBeGreaterThan(190);
  });

  it('stays within its limits everywhere, at every hour', () => {
    const { x0, z0, x1, z1 } = land.bounds;
    let [coldest, warmest, wettest] = [Infinity, -Infinity, 0];
    for (let k = 0; k < 20_000; k++) {
      const [x, z] = [x0 + (x1 - x0) * hash2(k, 2, 5), z0 + (z1 - z0) * hash2(k, 3, 5)];
      const w = forecast(k % 97, x, 40 + hash2(k, 4, 5) * 960, z, hash2(k, 5, 5) * 400, fairWeather());
      for (const part of ['cloud', 'rain', 'snow', 'haze', 'fog', 'dust', 'wind', 'thunder', 'veil'] as const) {
        if (!(w[part] >= 0 && w[part] <= 1)) expect(w[part], `${part} at ${x}, ${z}`).toBeNaN();
      }
      expect(w.rain * w.snow === 0 || w.rain + w.snow <= 1).toBe(true);
      coldest = Math.min(coldest, w.warmth);
      warmest = Math.max(warmest, w.warmth);
      wettest = Math.max(wettest, w.rain);
    }
    report('coldest and highest place', coldest, '°C');
    report('warmest and lowest place', warmest, '°C');
    expect(coldest).toBeGreaterThan(-30);
    expect(warmest).toBeLessThan(45);
    expect(wettest).toBeGreaterThan(0.8);
  });

  it('is warm on the plains and freezes on the passes, and nights are colder than days', () => {
    const mean = (name: string, hour: number): number => { let sum = 0; for (let day = 0; day < 40; day++) sum += sky(100, name, day * 24 + hour).warmth; return sum / 40; };
    const days = NAMES.map((name) => mean(name, 14));
    NAMES.forEach((name, i) => {
      report(`${name}, afternoon`, days[i]!, '°C');
      report(`${name}, before dawn`, mean(name, 4), '°C');
      expect(mean(name, 4), name).toBeLessThan(days[i]! - 5);
    });
    const [delhi, , shimla, , manali, rohtang] = days as [number, number, number, number, number, number];
    expect(delhi).toBeGreaterThan(24);
    expect(delhi).toBeGreaterThan(shimla + 8);
    expect(shimla).toBeGreaterThan(rohtang);
    expect(manali).toBeGreaterThan(rohtang + 6);
    expect(mean('Rohtang La', 4)).toBeLessThan(0);
  });
});

describe('the roads', () => {
  it('get wet in rain and dry again, faster in the sun', () => {
    const drying: number[] = [];
    for (const hour of [12, 1]) {
      const weather = new JourneyWeather(100, hour);
      hold(weather, 'Mandi', 1, { rain: 0, snow: 0, cloud: 0 });
      expect(weather.wet).toBeLessThan(0.01);
      hold(weather, 'Mandi', 40, { rain: 0.8, snow: 0, cloud: 1 });
      expect(weather.wet).toBeGreaterThan(0.85);
      expect(weather.feel(Surface.Tarmac, 10, 20, 150)).toBe(Surface.WetTarmac);
      expect(weather.grip).toBeLessThan(0.9);
      let seconds = 0;
      while (weather.wet > 0.3 && seconds < 900) {
        hold(weather, 'Mandi', 1, { rain: 0, snow: 0, cloud: 0 });
        seconds++;
      }
      drying.push(seconds);
      expect(weather.feel(Surface.Tarmac, 10, 20, 150)).toBe(Surface.Tarmac);
    }
    report('dry after rain at noon', drying[0]!, 's');
    report('dry after rain at night', drying[1]!, 's');
    expect(drying[0]).toBeGreaterThan(45);
    expect(drying[1]).toBeGreaterThan(drying[0]! * 1.4);
    expect(drying[1]).toBeLessThan(400);
  });

  it('turn white where it is cold enough, and clear again', () => {
    const weather = new JourneyWeather(100, 10);
    const { x, y, z } = at('Rohtang La');
    hold(weather, 'Rohtang La', 1, { rain: 0, snow: 0, warmth: -4 });
    expect(weather.fresh).toBeLessThan(0.01);
    hold(weather, 'Rohtang La', 120, { rain: 0, snow: 0.9, warmth: -4 });
    expect(weather.feel(Surface.Tarmac, x, z, y)).toBe(Surface.Snow);
    expect(weather.feel(Surface.Grass, x, z, y)).toBe(Surface.Snow);
    // The same snowfall is rain far below.
    expect(weather.feel(Surface.Tarmac, x, z, at('Mandi').y)).not.toBe(Surface.Snow);
    const slippery = weather.grip;
    expect(slippery).toBeLessThan(0.75);
    hold(weather, 'Rohtang La', 300, { rain: 0, snow: 0, warmth: 7, cloud: 0 });
    expect(weather.fresh).toBeLessThan(0.05);
    expect(weather.feel(Surface.Tarmac, x, z, y)).not.toBe(Surface.Snow);
    expect(weather.grip).toBeGreaterThan(slippery + 0.1);
  });

  it('are muddy exactly where the pattern that is drawn says so', () => {
    const weather = new JourneyWeather(100, 12);
    hold(weather, 'Mandi', 60, { rain: 0.9, snow: 0, cloud: 1 });
    let [muddy, all, different, drift] = [0, 0, 0, 0];
    for (let x = 0; x < 1024; x += 7) for (let z = 0; z < 1024; z += 7) {
      const drawn = patches(x + 71, z) > patchEdge(weather.wet * 0.62);
      all++;
      if (drawn) muddy++;
      if ((weather.feel(Surface.Gravel, x, z, 150) === Surface.Mud) !== drawn) different++;
      // The pattern repeats, so that a shader can work it out without losing precision.
      drift = Math.max(drift, Math.abs(patches(x + 1024, z - 2048) - patches(x, z)));
    }
    expect(different).toBe(0);
    expect(drift).toBeLessThan(1e-6);
    report('share of a wet track that is mud', (muddy / all) * 100, '%');
    expect(muddy / all).toBeGreaterThan(0.03);
    expect(muddy / all).toBeLessThan(0.6);
  });

  it('stay dry inside a tunnel while it pours outside', { timeout: 120_000 }, () => {
    const net = new RoadNet(land);
    // The shortest one that is long enough for a whole truck to be inside.
    const tunnel = tunnelsOf(land.roads).filter((t) => t.to - t.from > 15).sort((a, b) => a.to - a.from - b.to + b.from)[0]!;
    const drive = new JourneyDrive(land, net.pad(tunnel.road, tunnel.from - 14, 1), { hour: 12 });
    drive.weather.held = { rain: 0.9, snow: 0, warmth: 18 };
    const robot = new RoadRobot(drive.net, drive.roaming, [{ road: tunnel.road, from: tunnel.from - 14, to: tunnel.to + 14 }], 12);
    const felt = { before: new Set<number>(), inside: new Set<number>(), after: new Set<number>() };
    for (let t = 0; t < 60 * 60 && !robot.finished; t++) {
      drive.step((truck) => ({ ...robot.drive(truck), recover: false }));
      const i = robot.s / 4;
      const part = i < tunnel.from - 6 && t > 60 * 3 ? 'before' : i > tunnel.from + 5 && i < tunnel.to - 5 ? 'inside' : i > tunnel.to + 7 ? 'after' : null;
      if (part) for (const w of drive.truck.wheels) if (w.contact) felt[part].add(w.surface);
    }
    expect(robot.finished).toBe(true);
    expect([...felt.inside]).toEqual([Surface.Tarmac]);
    expect(felt.after.has(Surface.WetTarmac)).toBe(true);
    expect(felt.after.has(Surface.Tarmac)).toBe(false);
    drive.dispose();
  });
});
