import { describe, expect, it } from 'vitest';
import { bakeAll, engineLoop, ENGINES, JOURNEY, JOURNEY_COUNT, LOADS, SOUND_COUNT, type EngineName, type Sound } from '../../apps/client/src/audio/bank.ts';
import { peak, rms } from '../../apps/client/src/audio/dsp.ts';
import { report } from '../sim/helpers.ts';

const began = performance.now();
const sounds = new Map<string, Sound>();
for (const sound of bakeAll(true)) sounds.set(sound.name, sound);
const took = performance.now() - began;

/** Sounds that play round and round. A gap where the end meets the start would tick on every turn. */
const LOOPS = [
  'gravelCrunch', 'gravelRoar', 'tarmacRoar', 'treadHum', 'grassSwish', 'mudSquelch', 'waterSplash', 'stonePings', 'windRush', 'squeal', 'rattle', 'pineWind', 'creek', 'winch', 'crickets', 'kitchen', 'flags',
  'rainGround', 'rainRoof', 'wetRoad', 'gale', 'bigRiver', 'nightInsects', 'fieldCrickets', 'sparrows', 'flockBells', 'prayerFlags', 'townMurmur', 'bazaar', 'metro', 'fire',
  'hornOwn', 'hornCar', 'hornBus', 'hornBike', ...[...sounds.keys()].filter((name) => name.includes('.')),
];

/** Strength of one frequency, by correlation with a sine and a cosine. */
function strength(samples: Float32Array, rate: number, f: number): number {
  let [a, b] = [0, 0];
  for (let i = 0; i < samples.length; i++) {
    const w = (2 * Math.PI * f * i) / rate;
    a += samples[i]! * Math.cos(w);
    b += samples[i]! * Math.sin(w);
  }
  return Math.hypot(a, b) / samples.length;
}

describe('the sounds', () => {
  it('are all made, quickly and without a bad sample', () => {
    let [bytes, valley] = [0, 0];
    const far = new Set(JOURNEY.map(([name]) => name));
    for (const { name, channels } of sounds.values()) {
      for (const samples of channels) {
        bytes += samples.byteLength;
        if (!far.has(name)) valley += samples.byteLength;
        expect(samples.every(Number.isFinite), name).toBe(true);
        expect(peak(samples), name).toBeLessThanOrEqual(1);
        expect(rms(samples), name).toBeGreaterThan(0.002);
      }
    }
    expect(sounds.size).toBe(SOUND_COUNT + JOURNEY_COUNT);
    report('time to make every sound', took, 'ms');
    report('memory for every sound', bytes / 2 ** 20, 'MB');
    expect(valley / 2 ** 20).toBeLessThan(40);
    expect(bytes / 2 ** 20).toBeLessThan(48);
  });

  it('come out the same every time', () => {
    const again = bakeAll().next().value as Sound;
    expect(again.channels[0]).toEqual(sounds.get(again.name)!.channels[0]);
  });

  it('loop without a tick', () => {
    for (const name of LOOPS) {
      const [samples] = sounds.get(name)!.channels;
      let largest = 0;
      for (let i = 1; i < samples!.length; i++) largest = Math.max(largest, Math.abs(samples![i]! - samples![i - 1]!));
      const seam = Math.abs(samples![0]! - samples!.at(-1)!);
      expect(seam, name).toBeLessThanOrEqual(largest * 1.05);
      expect(Math.abs(samples!.reduce((sum, v) => sum + v, 0) / samples!.length), `${name} is off centre`).toBeLessThan(0.01);
    }
  });

  it('die away before a one-off sound stops', () => {
    for (const [name, { channels: [samples] }] of sounds) if (!LOOPS.includes(name)) expect(Math.abs(samples!.at(-1)!), name).toBeLessThan(0.004);
  });
});

/** Pitch in hertz of the loudest quarter of a second, by lining the sound up with itself. */
function pitchOf({ channels: [all], rate }: Sound, least: number, most: number): number {
  const window = Math.round(rate * 0.24);
  let [from, loudest] = [0, 0];
  for (let i = 0; i + window <= all!.length; i += Math.round(window / 6)) {
    const loud = rms(all!.subarray(i, i + window));
    if (loud > loudest) [from, loudest] = [i, loud];
  }
  const part = all!.subarray(from, from + window);
  const alike = (lag: number): number => {
    let sum = 0;
    for (let i = 0; i + lag < part.length; i++) sum += part[i]! * part[i + lag]!;
    return sum / (part.length - lag);
  };
  let [best, found] = [0, 0];
  for (let lag = Math.floor(rate / most); lag <= Math.ceil(rate / least); lag++) {
    const a = alike(lag);
    if (a > best) [best, found] = [a, lag];
  }
  return rate / found;
}

/** Share of the energy that lies above a frequency. */
function above({ channels: [samples], rate }: Sound, f: number): number {
  let [smooth, again, low, all] = [0, 0, 0, 0];
  const k = 1 - Math.exp((-2 * Math.PI * f) / rate);
  for (const v of samples!) {
    smooth += (v - smooth) * k;
    again += (smooth - again) * k;
    low += again * again;
    all += v * v;
  }
  return 1 - low / all;
}

describe('the sounds of the journey', () => {
  const get = (name: string): Sound => sounds.get(name)!;

  it('call at the pitch that each animal has', () => {
    for (const [names, least, most] of [
      [['sheep0', 'sheep1', 'sheep2'], 150, 300], [['sheep3'], 360, 520], [['goat0', 'goat1', 'goat2'], 250, 460], [['cow0', 'cow1'], 85, 190], [['yak0', 'yak1'], 45, 100],
      [['streetDog0', 'streetDog1'], 380, 720], [['shepherdDog0', 'shepherdDog1'], 150, 300], [['rooster0', 'rooster1'], 550, 1050], [['longHorns'], 50, 66], [['shout0', 'shout1', 'shout2'], 140, 310],
    ] as const) for (const name of names) {
      const pitch = pitchOf(get(name), least * 0.6, most * 1.6);
      expect(pitch, name).toBeGreaterThan(least);
      expect(pitch, name).toBeLessThan(most);
    }
  });

  it('put far thunder and big things low, and rain and insects high', () => {
    for (const name of ['thunderFar0', 'thunderFar1', 'thunderFar2']) expect(above(get(name), 300), name).toBeLessThan(0.35);
    // A crack close by still has an edge, which the far one has lost.
    for (const take of [0, 1, 2]) expect(above(get(`thunderNear${take}`), 1000)).toBeGreaterThan(above(get(`thunderFar${take}`), 1000) * 2);
    for (const name of ['rainGround', 'wetRoad', 'nightInsects', 'fieldCrickets']) expect(above(get(name), 1500), name).toBeGreaterThan(0.6);
    expect(above(get('rainRoof'), 1500)).toBeLessThan(above(get('rainGround'), 1500));
    expect(above(get('bigRiver'), 1500)).toBeLessThan(above(get('creek'), 1500) + 0.2);
  });

  it('start thunder with a crack only when it is near', () => {
    const early = ({ channels: [s], rate }: Sound): number => rms(s!.subarray(0, Math.round(rate * 0.4))) / rms(s!);
    for (const take of [0, 1, 2]) {
      expect(early(get(`thunderNear${take}`))).toBeGreaterThan(1.3);
      expect(early(get(`thunderFar${take}`))).toBeLessThan(1.2);
    }
  });

  it('leave room above them, and are never the same twice', () => {
    for (const [name] of JOURNEY) expect(peak(get(name).channels[0]!), name).toBeLessThan(0.98);
    for (const [a, b] of [['sheep0', 'sheep1'], ['streetDog0', 'streetDog1'], ['rockHit0', 'rockHit1'], ['thunderNear0', 'thunderNear1']]) expect(get(a!).channels[0]).not.toEqual(get(b!).channels[0]);
  });
});

describe('engines', () => {
  it('fire at the right pitch, with enough above the bass for small speakers', () => {
    for (const engine of Object.keys(ENGINES) as EngineName[]) {
      const { cylinders, speeds } = ENGINES[engine];
      for (const load of LOADS[engine]) {
        for (const speed of speeds) {
          const { channels: [samples], rate, rpm } = sounds.get(engineLoop(engine, load, speed))!;
          expect(Math.abs(rpm! / speed - 1)).toBeLessThan(0.001);
          const firing = (rpm! / 120) * cylinders;
          // A four-stroke engine sounds only multiples of half its firing rate or slower, never notes in between.
          const on = [1, 2, 3, 4].reduce((sum, k) => sum + strength(samples!, rate, firing * k), 0);
          const off = [1.37, 2.41, 3.33].reduce((sum, k) => sum + strength(samples!, rate, firing * k), 0);
          expect(on, `${engine} at ${speed}`).toBeGreaterThan(off * 5);
          let [smooth, low] = [0, 0];
          for (const v of samples!) {
            smooth += (v - smooth) * (1 - Math.exp((-2 * Math.PI * 200) / rate));
            low += smooth * smooth;
          }
          expect(1 - low / samples!.length / rms(samples!) ** 2, `${engine} at ${speed} is all bass`).toBeGreaterThan(0.08);
        }
      }
    }
  });

  it('keep every loop of one engine the same number of cycles long', () => {
    for (const engine of Object.keys(ENGINES) as EngineName[]) {
      for (const load of LOADS[engine]) {
        for (const speed of ENGINES[engine].speeds) {
          const { channels: [samples], rate, rpm } = sounds.get(engineLoop(engine, load, speed))!;
          expect((samples!.length / rate) * (rpm! / 120)).toBeCloseTo(ENGINES[engine].cycles, 6);
        }
      }
    }
  });
});
