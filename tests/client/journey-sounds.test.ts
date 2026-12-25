import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { JourneyDrive } from '@switchback/netcode';
import { initPhysics, type Weather } from '@switchback/sim';
import { decodeWorld, heightAt, Land, sitesOf } from '@switchback/world';
import { beforeAll, describe, expect, it } from 'vitest';
import { HappeningVoices } from '../../apps/client/src/audio/happening-voices.ts';
import { JourneyAmbience } from '../../apps/client/src/audio/journey-ambience.ts';
import { Mixer } from '../../apps/client/src/audio/mixer.ts';
import { startingPlace } from '../../apps/client/src/journey/start.ts';
import type { Climate, Sounding } from '../../apps/client/src/render/scenery.ts';
import { install, shelf, Speakers } from './fake-audio.ts';

const report = (label: string, what: string | number, unit: string): void => console.log(`[measured] ${label}: ${what} ${unit}`);

install();
const library = shelf();
let land: Land;
beforeAll(async () => {
  await initPhysics();
  land = new Land(decodeWorld(gunzipSync(readFileSync(new URL('../../apps/client/public/worlds/himachal.world', import.meta.url)))));
  const began = performance.now();
  report('sites found', sitesOf(land).all.length, `in ${(performance.now() - began).toFixed(0)} ms`);
});

/** Listens for a while beside the truck at some town, and tells what was heard and how loud it was at the end. */
function listen(town: string, hour: number, weather: Partial<Weather>, seconds: number) {
  const drive = new JourneyDrive(land, startingPlace(land, town), { hour, seed: 100 });
  drive.weather.held = weather;
  const stand = drive.truck.body.translation();
  const spot = drive.roaming.toWorld(stand);
  drive.weather.advance(0.1, spot.x, stand.y, spot.z);
  const speakers = new Speakers();
  speakers.silence();
  const mixer = new Mixer(speakers as unknown as AudioContext, library);
  const ambience = new JourneyAmbience(mixer, drive);
  const climate: Climate = { rain: weather.rain ?? 0, snow: 0, wet: weather.rain ? 1 : 0, cold: 0, dark: 0, dim: 0 };
  const heard = new Map<string, number>();
  const once = mixer.once.bind(mixer);
  mixer.once = (name, ...rest) => { heard.set(name, (heard.get(name) ?? 0) + 1); once(name, ...rest); };
  const eye = { x: 0, y: 0, z: 0 };
  const place = (): void => { const p = drive.truck.body.translation(); Object.assign(eye, { x: p.x - 4, y: Math.max(p.y, heightAt(drive.sim.map, p.x, p.z)) + 3, z: p.z - 4 }); };
  const costs: number[] = [];
  const tick = (): void => {
    place();
    speakers.pass(1 / 60);
    mixer.listen(eye, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 });
    const began = performance.now();
    ambience.update(climate, 0, 1 / 60);
    costs.push(performance.now() - began);
  };
  for (let i = 0; i < seconds * 60; i++) tick();
  costs.sort((a, b) => a - b);
  const now = speakers.playing();
  report(`${town} at ${hour}, ambience a frame, p50 and p99`, `${costs[costs.length >> 1]!.toFixed(3)} and ${costs[Math.floor(costs.length * 0.99)]!.toFixed(3)}`, 'ms');
  report(`${town} at ${hour}`, now.slice(0, 9).map((s) => `${s.name} ${s.level.toFixed(0)}`).join(', '), 'dB');
  report(`${town} at ${hour}, heard`, [...heard].map(([k, n]) => `${k} ${n}`).join(', '), '');
  const level = (name: string): number => Math.max(-99, ...now.filter((s) => s.name === name).map((s) => s.level));
  return { drive, mixer, speakers, heard, level, eye, tick, ambience };
}
const any = (heard: ReadonlyMap<string, number>, ...names: string[]): boolean => [...heard.keys()].some((k) => names.some((n) => k.startsWith(n)));

describe('the country around the journey', () => {
  it('is a city by day at Delhi', () => {
    const { level, heard } = listen('Delhi', 11, { rain: 0, thunder: 0 }, 60);
    expect(level('townMurmur')).toBeGreaterThan(-60);
    expect(any(heard, 'crow', 'koel', 'parakeet', 'chirps', 'kite')).toBe(true);
    expect(any(heard, 'chough', 'owl', 'barbet', 'rooster', 'longHorns')).toBe(false);
    for (const name of ['rainGround', 'rainRoof', 'nightInsects', 'gale']) expect(level(name), name).toBeLessThan(-60);
  });

  it('is rain on the roof and a river below at Kullu', () => {
    const { level } = listen('Kullu', 16, { rain: 0.8, wind: 0.7 }, 20);
    expect(level('rainGround')).toBeGreaterThan(-40);
    expect(level('rainRoof')).toBeGreaterThan(-45);
    expect(level('bigRiver')).toBeGreaterThan(-60);
    expect(level('nightInsects')).toBeLessThan(-60);
  });

  it('is wind and dogs, without insects, at Kaza by night', () => {
    const { level, heard } = listen('Kaza', 22.5, { rain: 0, thunder: 0 }, 90);
    expect(level('pineWind')).toBeGreaterThan(-50);
    expect(any(heard, 'shepherdDog', 'streetDog')).toBe(true);
    expect(any(heard, 'chirps', 'koel', 'parakeet', 'cuckoo')).toBe(false);
    for (const name of ['nightInsects', 'fieldCrickets', 'rainGround']) expect(level(name), name).toBeLessThan(-60);
  });

  it('wakes with cocks and birds in a village at dawn, and with insects on a warm night', () => {
    expect(any(listen('Naggar', 6, { rain: 0, thunder: 0, warmth: 12 }, 60).heard, 'rooster')).toBe(true);
    expect(listen('Kasauli', 22, { rain: 0, thunder: 0, warmth: 22, wind: 0.2 }, 15).level('nightInsects')).toBeGreaterThan(-50);
    expect(listen('Karnal', 21, { rain: 0, thunder: 0, warmth: 24, wind: 0.2 }, 15).level('fieldCrickets')).toBeGreaterThan(-55);
  });
});

describe('what happens beside the road', () => {
  it('lets thunder follow its flash at the speed of sound, duller from far away', () => {
    const { mixer, speakers, eye } = listen('Kullu', 16, { rain: 0.8 }, 1);
    const voices = new HappeningVoices(mixer);
    const levels: number[] = [];
    for (const far of [500, 1100, 2400, 3800]) {
      voices.update([{ kind: 'thunder', x: eye.x + far, y: eye.y, z: eye.z, strength: 0.8 }], [], 1 / 60);
      const clap = speakers.playing().filter((s) => s.name.startsWith('thunder')).sort((a, b) => b.from - a.from)[0]!;
      expect(clap.from - speakers.currentTime).toBeCloseTo(far / 340, 1);
      expect(clap.name.startsWith('thunderNear')).toBe(far < 1300);
      levels.push(clap.level);
      report(`thunder ${far} m away`, `${clap.name} ${clap.level.toFixed(0)} dB after ${(clap.from - speakers.currentTime).toFixed(2)}`, 's');
    }
    expect(levels[3]!).toBeLessThan(levels[0]! - 5);
  });

  it('gives every sheep of a flock a voice of its own, and never more than a few at once', () => {
    const { mixer, speakers, eye } = listen('Manali', 10, { rain: 0 }, 1);
    const voices = new HappeningVoices(mixer);
    const rates = new Set<string>();
    let most = 0;
    for (let i = 0; i < 600; i++) {
      voices.update([{ kind: 'sheep', x: eye.x + 12, y: eye.y - 2, z: eye.z + (i % 20), strength: 0.8 }], [], 1 / 60);
      speakers.pass(1 / 60);
      const flock = speakers.playing().filter((s) => s.name.startsWith('sheep'));
      for (const s of flock) rates.add(`${s.name}@${s.rate.toFixed(3)}`);
      most = Math.max(most, flock.length);
    }
    expect(most).toBeLessThanOrEqual(4);
    expect(rates.size).toBeGreaterThan(12);
  });

  it('keeps a train where it is when the world is given a new middle, and lets it fade when it has gone', () => {
    const { mixer, speakers, eye } = listen('Delhi', 11, { rain: 0 }, 1);
    const voices = new HappeningVoices(mixer);
    const train: Sounding = { kind: 'train', x: eye.x + 40, y: eye.y + 8, z: eye.z - 30, strength: 1 };
    const level = (): number => speakers.playing().find((s) => s.name === 'metro')?.level ?? -99;
    const frame = (): void => { mixer.listen(eye, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }); voices.update([], [train], 1 / 60); speakers.pass(1 / 60); };
    for (let i = 0; i < 8; i++) { train.z += 0.3; frame(); }
    const [before, rate] = [level(), speakers.playing().find((s) => s.name === 'metro')!.rate];
    mixer.shift(-64, 128);
    voices.shift(-64, 128);
    Object.assign(eye, { x: eye.x - 64, z: eye.z + 128 });
    Object.assign(train, { x: train.x - 64, z: train.z + 128.3 });
    frame();
    expect(level()).toBeCloseTo(before, 0);
    expect(speakers.playing().find((s) => s.name === 'metro')!.rate).toBeCloseTo(rate, 1);
    voices.update([], [], 1 / 60);
    speakers.pass(1);
    expect(level()).toBe(-99);
  });
});
