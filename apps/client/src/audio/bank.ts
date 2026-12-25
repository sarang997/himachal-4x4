import * as animals from './animals.ts';
import { bakeEngine, BIKE_ENGINE, CAR_ENGINE, JEEP_ENGINE, LORRY_ENGINE, TRUCK_ENGINE, type EngineSpec } from './engines.ts';
import * as journey from './journey-sounds.ts';
import * as strikes from './strikes.ts';
import * as textures from './textures.ts';
import * as wildlife from './wildlife.ts';

/** Every sound in the game, and how to make it. Nothing is downloaded: the player's own machine works them out while the valley loads. */

export interface Sound {
  readonly name: string;
  readonly rate: number;
  /** One array for each ear, or a single one for a sound that comes from a point. */
  readonly channels: readonly Float32Array[];
  /** Engine speed at which an engine loop plays at its natural rate. */
  readonly rpm?: number;
}

export const ENGINES = { truck: TRUCK_ENGINE, lorry: LORRY_ENGINE, jeep: JEEP_ENGINE, car: CAR_ENGINE, bike: BIKE_ENGINE } as const satisfies Record<string, EngineSpec>;
export type EngineName = keyof typeof ENGINES;
/** How hard each engine is recorded working. The player's own has two sets to blend between. */
export const LOADS: Readonly<Record<EngineName, readonly number[]>> = { truck: [0, 1], lorry: [0.6], jeep: [0.6], car: [0.6], bike: [0.6] };
export const engineLoop = (engine: EngineName, load: number, speed: number): string => `${engine}.${load}.${speed}`;

/** Runs of notes for the lorries' pressure horns, in semitones and beats. */
const TUNES = [
  [[0, 1], [4, 1], [7, 1], [4, 1], [9, 1], [7, 2]],
  [[7, 1], [5, 1], [7, 1], [12, 1], [7, 1], [5, 1], [0, 2]],
] as const;

type Maker = (rate: number) => Float32Array | readonly Float32Array[];
type Entry = readonly [name: string, rate: number, make: Maker];

const FULL = 44100;
const HALF = 22050;

const takes = (name: string, count: number, rate: number, make: (rate: number, take: number) => Float32Array): Entry[] =>
  Array.from({ length: count }, (_, i) => [`${name}${i}`, rate, (at: number) => make(at, i)] as const);
const ears = (echo: strikes.Echo): readonly Float32Array[] => [echo.left, echo.right];

/** What the truck itself needs comes first, so that it can be heard as early as possible. */
const FIRST: readonly Entry[] = [
  ['gravelCrunch', FULL, textures.gravelCrunch], ['gravelRoar', FULL, textures.gravelRoar], ['tarmacRoar', 32000, textures.tarmacRoar], ['treadHum', 32000, textures.treadHum],
  ['grassSwish', 32000, textures.grassSwish], ['mudSquelch', 32000, textures.mudSquelch], ['waterSplash', 32000, textures.waterSplash], ['stonePings', 32000, textures.stonePings],
  ['windRush', HALF, textures.windRush], ['squeal', 32000, textures.squeal], ['rattle', 32000, textures.rattle],
  ...takes('thump', 3, 32000, strikes.thump), ...takes('shift', 2, 32000, strikes.shift), ...takes('knock', 3, 32000, strikes.knock),
  ['blowOff', 32000, strikes.blowOff], ['range', 32000, strikes.range], ['handbrake', 32000, strikes.handbrake],
  ['pineWind', HALF, textures.pineWind], ['creek', 32000, textures.creek],
];
const REST: readonly Entry[] = [
  ...takes('crash', 3, 32000, strikes.crash), ...takes('scrape', 2, 32000, strikes.scrape), ...takes('barrel', 2, 32000, strikes.barrel), ['plunge', 32000, strikes.plunge],
  ['valleyEcho', HALF, (rate) => ears(strikes.valleyEcho(rate))], ['tunnelEcho', HALF, (rate) => ears(strikes.tunnelEcho(rate))],
  ['hornOwn', 32000, (rate) => strikes.horn(rate, [410, 512], 1.1)], ['hornCar', 32000, (rate) => strikes.horn(rate, [440, 550], 1.3)], ['hornBus', 32000, (rate) => strikes.horn(rate, [262, 330, 392], 0.9)], ['hornBike', 32000, (rate) => strikes.horn(rate, [404], 1.5)],
  ...TUNES.map((tune, i) => [`hornLorry${i}`, 32000, (rate: number) => strikes.musicalHorn(rate, tune, 0.105)] as const),
  ['airBrake', 32000, strikes.airBrake], ['brakeGroan', 32000, strikes.brakeGroan], ['winch', 32000, textures.winch],
  ...takes('chirps', 5, 32000, wildlife.chirps), ...takes('thrush', 2, HALF, wildlife.thrush), ...takes('crow', 3, HALF, wildlife.crow), ...takes('kite', 2, HALF, wildlife.kite),
  ['barbet', HALF, wildlife.barbet], ['cuckoo', HALF, wildlife.cuckoo], ['crickets', HALF, textures.crickets],
  ['templeBell', 32000, strikes.templeBell], ...takes('cowBell', 2, 32000, strikes.cowBell), ['cooker', HALF, strikes.cooker], ['kitchen', HALF, textures.kitchen], ['flags', HALF, textures.flags], ['flute', HALF, wildlife.flute],
  ['tick', 32000, (rate) => strikes.chime(rate, [0], 0.1)], ['go', 32000, (rate) => strikes.chime(rate, [12, 19], 0.07)], ['gate', 32000, (rate) => strikes.chime(rate, [7, 12], 0.11)], ['finish', 32000, (rate) => strikes.chime(rate, [0, 4, 7, 12, 16], 0.13)],
];

/** Only heard on the way to Himachal, so the valley does not wait for them. Dull sounds need fewer samples. */
const DULL = 11025;
export const JOURNEY: readonly Entry[] = [
  ['rainGround', 32000, journey.rainGround], ['rainRoof', HALF, journey.rainRoof], ['wetRoad', 32000, journey.wetRoad], ['gale', DULL, journey.gale], ['bigRiver', HALF, journey.bigRiver],
  ...takes('thunderNear', 3, HALF, (rate, take) => journey.thunder(rate, 1, take)), ...takes('thunderFar', 3, DULL, (rate, take) => journey.thunder(rate, 0, take)),
  ['nightInsects', HALF, animals.nightInsects], ['fieldCrickets', HALF, animals.fieldCrickets], ['sparrows', HALF, animals.sparrows],
  ...takes('rockfall', 2, HALF, journey.rockfall), ...takes('rockHit', 3, HALF, journey.rockHit), ...takes('splash', 2, HALF, journey.splash), ...takes('hooves', 4, HALF, journey.hooves),
  ...takes('sheep', 4, HALF, animals.sheep), ...takes('goat', 3, HALF, animals.goat), ...takes('cow', 2, HALF, animals.cow), ...takes('yak', 2, HALF, animals.yak), ['mule0', HALF, animals.mule],
  ...takes('streetDog', 2, HALF, animals.streetDog), ...takes('shepherdDog', 2, HALF, animals.shepherdDog), ...takes('monkey', 2, HALF, animals.monkey), ...takes('rooster', 2, HALF, animals.rooster),
  ['koel', HALF, animals.koel], ...takes('parakeet', 2, HALF, animals.parakeet), ...takes('chough', 2, HALF, animals.chough), ['owl', HALF, animals.owl],
  ...takes('muleBell', 2, HALF, journey.muleBell), ['flockBells', HALF, journey.flockBells], ['longHorns', DULL, journey.longHorns], ['puja', HALF, journey.puja], ['shrineBell', HALF, journey.shrineBell], ['prayerFlags', HALF, journey.prayerFlags],
  ['townMurmur', DULL, journey.townMurmur], ['bazaar', 16000, journey.bazaar], ...takes('shout', 3, HALF, journey.shout), ...takes('whistle', 2, HALF, journey.whistle), ['metro', HALF, journey.metro], ['fire', HALF, journey.fire],
];

function* engines(names: readonly EngineName[]): Generator<Sound> {
  for (const name of names) {
    for (const load of LOADS[name]) {
      for (const speed of ENGINES[name].speeds) {
        const { samples, rpm } = bakeEngine(ENGINES[name], speed, load, 32000, 5);
        yield { name: engineLoop(name, load, speed), rate: 32000, channels: [samples], rpm };
      }
    }
  }
}

function* made(entries: readonly Entry[]): Generator<Sound> {
  for (const [name, rate, make] of entries) {
    const out = make(rate);
    yield { name, rate, channels: out instanceof Float32Array ? [out] : out };
  }
}

/** Makes every sound in turn, with those of the long journey at the end if they are wanted. */
export function* bakeAll(far = false): Generator<Sound> {
  yield* engines(['truck']);
  yield* made(FIRST);
  yield* engines(['lorry', 'jeep', 'car', 'bike']);
  yield* made(REST);
  if (far) yield* made(JOURNEY);
}

/** How many sounds there are, so that whoever waits for them knows when they have all arrived. */
export const SOUND_COUNT = FIRST.length + REST.length + (Object.keys(ENGINES) as EngineName[]).reduce((n, name) => n + LOADS[name].length * ENGINES[name].speeds.length, 0);
export const JOURNEY_COUNT = JOURNEY.length;
