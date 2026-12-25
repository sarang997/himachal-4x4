import { between, Filter, filterLoop, finish, level, mix, noise, pinkLoop, random, ratio, ring, soften, wander as wandering, type Random } from './dsp.ts';
import { speak, type Formant, type Say } from './voices.ts';
import { sing } from './wildlife.ts';

/** Weather, water, rock and people along the way from Delhi to Spiti. */

const quiet = (seconds: number, rate: number): Float32Array => new Float32Array(Math.round(seconds * rate));

/** Slow wandering, worked out once at a few hundred places and joined up with straight lines, which is many times quicker. */
function wander(turns: number, r: Random): (t: number) => number {
  const wave = wandering(turns, r);
  const steps = Math.max(128, turns * 24);
  const table = Float32Array.from({ length: steps + 2 }, (_, i) => wave(i / steps));
  return (t) => {
    const at = t * steps;
    const k = Math.floor(at);
    return table[k]! + (table[k + 1]! - table[k]!) * (at - k);
  };
}

/** A burst of filtered noise. It swells for `rise` seconds and dies away with `fall`. */
function gust(out: Float32Array, rate: number, r: Random, at: number, frequency: number, q: number, rise: number, fall: number, gain: number): void {
  const filter = new Filter('band', frequency, q, rate);
  const start = Math.round(at * rate);
  const count = Math.min(out.length - start, Math.round((rise + fall * 4.6) * rate));
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    out[start + i]! += filter.run(r() * 2 - 1) * gain * (t < rise ? (t / rise) ** 2 : Math.exp(-(t - rise) / fall));
  }
}

/** Something hard and solid being hit. Bigger things ring lower and longer. */
function rock(out: Float32Array, rate: number, r: Random, at: number, f: number, gain: number): void {
  const long = Math.min(1.6, (400 / f) ** 0.5);
  for (const [k, d, g] of [[1, 0.026, 1], [1.72, 0.02, 0.8], [2.83, 0.013, 0.6], [4.6, 0.008, 0.45], [7.4, 0.005, 0.3]] as const) ring(out, rate, at, f * k * between(r, 0.95, 1.05), d * long * between(r, 0.8, 1.2), gain * g * between(r, 0.6, 1.1), { phase: r() * 6.28, attack: 0.0002, wrap: false });
  gust(out, rate, r, at, Math.min(5200, f * 5), 0.5, 0.0004, 0.008 * long, gain * 1.6);
}

// --- Weather ---

/** Rain on earth, leaves and tarmac: a hiss made of thousands of drops, with bigger ones that can be told apart. */
export function rainGround(rate: number): Float32Array {
  const r = random(1000);
  const out = quiet(5.3, rate);
  const seconds = out.length / rate;
  const bed = filterLoop(noise(out.length, r), rate, ['band', 5200, 0.4]);
  const body = filterLoop(pinkLoop(out.length, r), rate, ['band', 1500, 0.4]);
  const swell = wander(4, r);
  for (let i = 0; i < out.length; i++) out[i] = (bed[i]! * 0.2 + body[i]! * 0.16) * (1 + 0.1 * swell(i / out.length));
  for (let n = 0; n < 9000; n++) ring(out, rate, r() * seconds, ratio(r, 1700, 9000), ratio(r, 0.0004, 0.0016), 0.05 + 0.5 * r() ** 6, { phase: r() * 6.28 });
  // Drops that land in a puddle shut a bubble in, and that is what plinks.
  for (let n = 0; n < 420; n++) ring(out, rate, r() * seconds, ratio(r, 1300, 5200), ratio(r, 0.002, 0.006), 0.22 * r() ** 2, { bend: between(r, 4, 26), attack: 0.0008 });
  return level(out, 0.12);
}

/** Rain on the roof of the truck. Every drop strikes a thin panel, which answers with a dull knock of its own. */
export function rainRoof(rate: number): Float32Array {
  const r = random(1010);
  const out = quiet(4.7, rate);
  const seconds = out.length / rate;
  const panels = Array.from({ length: 7 }, () => ({ f: ratio(r, 190, 640), ring: between(r, 0.007, 0.015) }));
  for (let n = 0; n < 1500; n++) {
    const at = r() * seconds;
    const g = 0.08 + r() ** 4;
    const panel = panels[Math.floor(r() * panels.length)]!;
    for (const [k, a] of [[1, 1], [1.58, 0.7], [2.44, 0.55], [3.9, 0.35]] as const) ring(out, rate, at, panel.f * k * between(r, 0.96, 1.04), (panel.ring / k ** 0.6) * between(r, 0.8, 1.2), g * a * r(), { phase: r() * 6.28, attack: 0.0003 });
    ring(out, rate, at, ratio(r, 1900, 5400), 0.0009, g * 0.8, { phase: r() * 6.28 });
  }
  mix(out, filterLoop(noise(out.length, r), rate, ['band', 2400, 0.4]), 0.1);
  return level(filterLoop(out, rate, ['high', 130, 0.7]), 0.12);
}

/** Tyres lifting water off a wet road: a bright, tearing hiss. */
export function wetRoad(rate: number): Float32Array {
  const r = random(1020);
  const out = filterLoop(noise(Math.round(3.4 * rate), r), rate, ['band', 4300, 0.45]);
  const tear = filterLoop(noise(out.length, r), rate, ['band', 1900, 0.6]);
  const [swell, fine] = [wander(8, r), wander(90, r)];
  for (let i = 0; i < out.length; i++) out[i] = (out[i]! + tear[i]! * 0.55) * (1 + 0.14 * swell(i / out.length) + 0.16 * fine(i / out.length));
  for (let n = 0; n < 2600; n++) ring(out, rate, r() * 3.4, ratio(r, 2200, 8200), 0.0007, 0.6 * r() ** 4, { phase: r() * 6.28 });
  return level(out, 0.13);
}

/** A gale over a pass. It roars low down, and howls where it is squeezed between the rocks. */
export function gale(rate: number): Float32Array {
  const r = random(1030);
  const length = Math.round(10.7 * rate);
  const out = filterLoop(pinkLoop(length, r), rate, ['band', 150, 0.45]);
  const gusts = wander(5, r);
  for (let i = 0; i < length; i++) out[i]! *= 1 + 0.35 * gusts(i / length);
  for (const [f, turns, g] of [[265, 5, 1.5], [345, 7, 1.5], [450, 6, 1.35], [590, 8, 1], [770, 9, 0.6]] as const) {
    const howl = filterLoop(noise(length, r), rate, ['band', f, 9]);
    const up = wander(turns, r);
    for (let i = 0; i < length; i++) out[i]! += howl[i]! * g * Math.max(0, 0.25 + 0.6 * up(i / length)) ** 1.6;
  }
  mix(out, filterLoop(noise(length, r), rate, ['band', 2300, 0.5]), 0.035);
  return level(out, 0.12);
}

/** Thunder. `near` runs from 0, a long way off, where only the rolling is left, to 1, where it starts with a crack that tears the air. */
export function thunder(rate: number, near: number, take: number): Float32Array {
  const r = random(1040 + take + Math.round(near * 10) * 8);
  const out = quiet(near > 0.5 ? 7.6 : 9.4, rate);
  const length = out.length / rate;
  if (near > 0.5) {
    // The nearest pieces of the channel are heard first, one on top of another.
    for (let n = 0; n < 26; n++) {
      const at = n === 0 ? 0.004 : 0.5 * r() ** 1.7;
      const g = 1.6 * Math.exp(-at / 0.2) * between(r, 0.4, 1);
      gust(out, rate, r, at, ratio(r, 500, 3400), 0.5, 0.001, between(r, 0.008, 0.035), g);
      gust(out, rate, r, at, ratio(r, 110, 300), 0.7, 0.003, between(r, 0.04, 0.1), g * 1.4);
    }
    gust(out, rate, r, 0.01, 62, 0.8, 0.02, 0.5, 3);
  }
  // Then the rest of it arrives from further and further up, and from the hills around.
  const rolls = near > 0.5 ? 26 : 22;
  for (let n = 0; n < rolls; n++) {
    const at = (near > 0.5 ? 0.15 : 0) + (length - 3) * (n / rolls) ** 1.25 * between(r, 0.85, 1.15);
    const fade = near > 0.5 ? Math.exp(-at / 2.3) : Math.min(1, 0.12 + at / 1.5) * Math.exp(-Math.max(0, at - 1.5) / 2.7);
    const g = fade * (0.35 + r());
    gust(out, rate, r, Math.max(0, at), between(r, 48, 92), 0.8, between(r, 0.05, 0.22), between(r, 0.2, 0.55), g * 2.6);
    gust(out, rate, r, Math.max(0, at), between(r, 130, near > 0.5 ? 340 : 230), 0.7, between(r, 0.03, 0.14), between(r, 0.12, 0.34), g * (near > 0.5 ? 1.05 : 0.55));
  }
  // Miles of air let only the low notes through.
  if (near <= 0.5) filterLoop(out, rate, ['low', 260, 0.6]);
  for (let i = 0; i < out.length; i++) out[i] = soften(out[i]! * 0.5);
  return finish(out, 0.95, rate, 1.2);
}

// --- Water ---

/** A big river in a gorge: a steady roar with boulders under it, and hardly a single bubble to be made out. */
export function bigRiver(rate: number): Float32Array {
  const r = random(1080);
  const length = Math.round(7.9 * rate);
  const out = new Float32Array(length);
  for (const [f, q, g, turns] of [[130, 0.6, 0.9, 6], [380, 0.45, 1, 7], [1100, 0.45, 0.75, 9], [3300, 0.4, 0.4, 11]] as const) {
    const band = filterLoop(pinkLoop(length, r), rate, ['band', f, q]);
    const surge = wander(turns, r);
    for (let i = 0; i < length; i++) out[i]! += band[i]! * g * (1 + 0.16 * surge(i / length));
  }
  for (let n = 0; n < 900; n++) {
    const f = ratio(r, 160, 1100);
    ring(out, rate, r() * 7.9, f, 1.6 / f ** 0.75, 0.2 * r() ** 3, { bend: between(r, 1, 6), attack: 0.002 });
  }
  return level(out, 0.13);
}

/** A stone, or somebody's foot, going into water. */
export function splash(rate: number, take: number): Float32Array {
  const r = random(1090 + take);
  const out = quiet(1.25, rate);
  gust(out, rate, r, 0, 420, 0.6, 0.004, 0.045, 2);
  gust(out, rate, r, 0.015, 2300, 0.4, 0.02, 0.12, 1.5);
  gust(out, rate, r, 0.07, 4600, 0.45, 0.05, 0.2, 0.6);
  // The hollow behind it closes with a gulp, and drops rain down after.
  ring(out, rate, 0.075, between(r, 210, 300), 0.045, 0.9, { bend: 7, attack: 0.008, wrap: false });
  for (let n = 0; n < 130; n++) {
    const at = 0.08 + 0.9 * r() ** 1.5;
    ring(out, rate, at, ratio(r, 700, 4200), between(r, 0.002, 0.008), 0.3 * r() ** 2 * (1.1 - at), { bend: between(r, 3, 14), attack: 0.0008, wrap: false });
  }
  return finish(out, 0.7, rate, 0.12);
}

// --- Rock ---

/** A slope letting go: a rumble that is felt first, boulders knocking against each other, and gravel running on after them. */
export function rockfall(rate: number, take: number): Float32Array {
  const r = random(1100 + take);
  const out = quiet(5.2, rate);
  const shape = (t: number): number => Math.min(1, t / 0.7) * Math.exp(-Math.max(0, t - 1.6) / 0.95);
  const [deep, mid] = [new Filter('band', 68, 0.7, rate), new Filter('band', 240, 0.5, rate)];
  let churn = 1;
  for (let i = 0; i < out.length; i++) {
    if (r() < 14 / rate) churn = 0.5 + r();
    out[i] = (deep.run(r() * 2 - 1) * 2.8 + mid.run(r() * 2 - 1) * 0.8 * churn) * shape(i / rate);
  }
  for (let n = 0; n < 74; n++) {
    const at = 0.25 + 3.6 * r() ** 1.25;
    rock(out, rate, r, at, ratio(r, 105, 900), 0.85 * shape(at) * (0.2 + r() ** 2));
  }
  for (let n = 0; n < 700; n++) {
    const at = 0.5 + 3.9 * r();
    ring(out, rate, at, ratio(r, 1200, 6200), 0.0012, 0.13 * r() ** 2 * Math.min(1, at / 1.5) * Math.exp(-Math.max(0, at - 2) / 1.1), { phase: r() * 6.28, wrap: false });
  }
  for (let i = 0; i < out.length; i++) out[i] = soften(out[i]! * 0.7);
  return finish(out, 0.95, rate, 0.4);
}

/** One rock hitting the road, bouncing a few times and breaking up. */
export function rockHit(rate: number, take: number): Float32Array {
  const r = random(1120 + take);
  const out = quiet(1.35, rate);
  ring(out, rate, 0, between(r, 58, 76), 0.05, 1.2, { bend: -6, wrap: false });
  let [at, gap, g] = [0, between(r, 0.2, 0.3), 1];
  for (let n = 0; n < 5; n++) {
    rock(out, rate, r, at, between(r, 150, 250) * (1 + n * 0.2), g);
    for (let k = 0; k < 7; k++) rock(out, rate, r, at + 0.004 + 0.07 * r(), ratio(r, 700, 2600), g * 0.14 * r());
    at += gap;
    gap *= between(r, 0.55, 0.72);
    g *= 0.5;
  }
  return finish(out, 0.9, rate, 0.12);
}

/** Hooves on tarmac. `take` 0 and 1 are one big animal walking, 2 and 3 a flock pattering by. */
export function hooves(rate: number, take: number): Float32Array {
  const r = random(1140 + take);
  const flock = take > 1;
  const out = quiet(flock ? 1.5 : 1.35, rate);
  const step = (at: number, g: number, f: number): void => {
    // The hollow of the hoof gives the clop, its hard rim the clip.
    ring(out, rate, at, f, 0.0085, g, { attack: 0.0004, wrap: false });
    ring(out, rate, at, f * 1.83, 0.005, g * 0.6, { phase: 1, wrap: false });
    ring(out, rate, at + 0.0006, f * 3.4, 0.0022, g * 0.42, { phase: 2, wrap: false });
    ring(out, rate, at, 120, 0.016, g * 0.4, { attack: 0.001, wrap: false });
    gust(out, rate, r, at, 3100, 0.6, 0.0004, 0.003, g * 0.7);
  };
  if (flock) for (let n = 0; n < 34; n++) step(between(r, 0, 1.32), between(r, 0.15, 0.6) * Math.sin((Math.PI * (n + 1)) / 36) ** 0.4, ratio(r, 1150, 2100));
  else for (const [n, at] of [0, 0.29, 0.6, 0.88].entries()) step(at + r() * 0.03, between(r, 0.7, 1), (n % 2 ? 760 : 640) * between(r, 0.95, 1.06));
  return finish(out, 0.6, rate, 0.05);
}

// --- Bells, horns and cloth ---

/** Brass bells on the collar of a mule, shaken with every step. */
export function muleBell(rate: number, take: number): Float32Array {
  const r = random(1160 + take);
  const out = quiet(2.3, rate);
  const bells = Array.from({ length: 5 }, () => ratio(r, 1750, 3300));
  for (let stride = 0; stride < 4; stride++) {
    for (const f of bells) {
      const at = stride * 0.47 + r() * 0.12;
      const g = between(r, 0.2, 0.8);
      for (const [k, d, a] of [[1, 0.13, 1], [2.63, 0.05, 0.5], [1.004, 0.12, 0.5], [4.9, 0.02, 0.25]] as const) ring(out, rate, at, f * k, d, g * a, { phase: r(), wrap: false });
    }
  }
  return finish(out, 0.45, rate, 0.2);
}

/** Bells of a whole flock, all over the hillside, as a loop. */
export function flockBells(rate: number): Float32Array {
  const r = random(1170);
  const out = quiet(7.1, rate);
  for (let who = 0; who < 9; who++) {
    const f = ratio(r, 620, 2300);
    const loud = 0.15 + 0.85 * r() ** 2;
    for (let at = r() * 1.6; at < 7.1; at += r() < 0.35 ? between(r, 0.7, 1.8) : between(r, 0.13, 0.42)) {
      const g = loud * between(r, 0.3, 1);
      for (const [k, d, a] of [[1, 0.085, 1], [1.52, 0.07, 0.6], [2.47, 0.04, 0.45], [3.7, 0.02, 0.25]] as const) ring(out, rate, at, f * k, d, g * a, { phase: r() });
    }
  }
  return level(out, 0.05);
}

/** The long horns of a monastery: two of them, so low that they are felt, breathing in turns so that the note never quite stops. */
export function longHorns(rate: number): Float32Array {
  const r = random(1180);
  const out = quiet(10.2, rate);
  const bore: readonly Formant[] = [[118, 2.2, 1], [240, 3, 0.95], [470, 3, 0.6], [900, 3, 0.26], [1700, 3, 0.08]];
  const blow = (at: number, f: number, span: number, g: number): void => speak(out, rate, r, at, [[0, f * 0.9, 0], [0.5, f * 0.985, 0.55], [1.1, f, 0.85], [span * 0.65, f * 1.004, 1], [span * 0.88, f * 0.995, 0.65], [span, f * 0.93, 0]], g, { open: bore, tremble: [4.6, 0.1, 0.004], grit: 0.05, breath: 0.12 });
  blow(0, 58.3, 5.6, 1);
  blow(1.2, 59.1, 5.2, 0.85);
  blow(4.9, 58.4, 5.2, 0.9);
  return finish(out, 0.75, rate, 0.4);
}

/** Prayers in a monastery: a big drum, a hand bell shaken over it, and cymbals. */
export function puja(rate: number): Float32Array {
  const r = random(1190);
  const out = quiet(7.4, rate);
  for (let n = 0; n < 5; n++) {
    const at = n * 1.16;
    ring(out, rate, at, 74, 0.21, 1, { bend: -1.4, attack: 0.003, wrap: false });
    ring(out, rate, at, 131, 0.09, 0.5, { attack: 0.002, wrap: false });
    gust(out, rate, r, at, 700, 0.7, 0.001, 0.012, 0.7);
  }
  for (let n = 0, at = 0.3; at < 5.4; n++, at += between(r, 0.1, 0.17)) {
    const g = 0.17 * (0.5 + 0.5 * Math.sin(n * 0.33) ** 2);
    for (const [k, d, a] of [[1, 0.24, 1], [1.006, 0.22, 0.7], [2.71, 0.1, 0.5], [5.1, 0.04, 0.3]] as const) ring(out, rate, at, 1710 * k, d, g * a, { phase: r(), wrap: false });
  }
  for (const at of [1.16, 3.48, 4.64]) for (const f of [2900, 4300, 6100, 8000]) gust(out, rate, r, at, f, 5, 0.004, between(r, 0.28, 0.5), 0.75);
  return finish(out, 0.6, rate, 0.4);
}

/** The small bell that people ring as they enter a temple by the road. */
export function shrineBell(rate: number): Float32Array {
  const r = random(1200);
  const out = quiet(3.6, rate);
  for (const [at, g] of [[0, 1], [0.43, 0.75], [0.95, 0.55]] as const) {
    for (const [k, d, a] of [[0.5, 0.6, 0.35], [1, 0.62, 1], [1.005, 0.58, 0.7], [1.2, 0.34, 0.6], [1.52, 0.24, 0.3], [2.03, 0.26, 0.6], [2.74, 0.15, 0.4], [4.1, 0.08, 0.3], [5.6, 0.045, 0.2]] as const) ring(out, rate, at, 887 * k, d, g * a * between(r, 0.85, 1.1), { phase: r(), wrap: false });
  }
  return finish(out, 0.6, rate, 0.4);
}

/** Strings of thin prayer flags. Each beats at a pace of its own, faster in the gusts. */
export function prayerFlags(rate: number): Float32Array {
  const r = random(1210);
  const length = Math.round(5.3 * rate);
  const out = new Float32Array(length);
  for (let flag = 0; flag < 5; flag++) {
    const cloth = filterLoop(noise(length, r), rate, ['band', ratio(r, 1100, 3000), 0.7]);
    const beats = Math.round(between(r, 7, 15) * 5.3);
    const [gusts, slip, loud] = [wander(6, r), wander(11, r), between(r, 0.4, 1)];
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const turn = beats * t + slip(t) * 1.4;
      const snap = Math.exp(-7 * (turn - Math.floor(turn))) * (1 - Math.exp(-90 * (turn - Math.floor(turn))));
      out[i]! += cloth[i]! * loud * (0.05 + snap * Math.max(0, 0.6 + 0.55 * gusts(t)));
    }
  }
  return level(out, 0.08);
}

// --- People ---

const VOWELS: readonly (readonly Formant[])[] = [
  [[720, 7, 1], [1180, 8, 0.75], [2550, 9, 0.35]], [[510, 7, 1], [880, 8, 0.7], [2450, 9, 0.22]], [[480, 7, 1], [1850, 9, 0.5], [2600, 9, 0.35]], [[310, 6, 1], [2250, 10, 0.32], [3000, 10, 0.25]], [[330, 6, 1], [800, 8, 0.4], [2300, 9, 0.12]],
];

/** One person talking: syllables that run together, then a pause for breath. It goes round the end of the loop. */
function chatter(out: Float32Array, rate: number, r: Random, pitch: number, gain: number): void {
  const seconds = out.length / rate;
  for (let at = r() * 1.5, left = 4; at < seconds - 0.3;) {
    const span = between(r, 0.11, 0.24);
    const f = pitch * between(r, 0.86, 1.2);
    const line: readonly Say[] = [[0, f * 0.96, 0], [span * 0.25, f, 1], [span * 0.7, f * between(r, 0.9, 1.08), 0.8], [span, f * 0.92, 0]];
    speak(out, rate, r, at, line, gain * between(r, 0.5, 1), { open: VOWELS[Math.floor(r() * VOWELS.length)]!, grit: 0.08, breath: 0.12 }, true);
    at += span * between(r, 0.9, 1.15);
    if (--left > 0) continue;
    left = 3 + Math.floor(r() * 9);
    at += between(r, 0.25, 1.3);
  }
}

/** A town from inside it, a street or two away: voices without words, and work going on. */
export function townMurmur(rate: number): Float32Array {
  const r = random(1230);
  const out = quiet(9.1, rate);
  for (let n = 0; n < 7; n++) chatter(out, rate, r, n % 3 === 0 ? between(r, 190, 250) : between(r, 105, 155), 0.25 + 0.75 * r());
  // Walls and distance take the edge off.
  filterLoop(out, rate, ['low', 1500, 0.6]);
  level(out, 0.05);
  const hum = filterLoop(pinkLoop(out.length, r), rate, ['band', 170, 0.45]);
  const swell = wander(4, r);
  for (let i = 0; i < out.length; i++) out[i]! += hum[i]! * 0.2 * (1 + 0.3 * swell(i / out.length));
  for (const start of [1.7, 6.2]) for (let n = 0; n < 6; n++) for (const [k, d, a] of [[1, 0.03, 1], [2.3, 0.02, 0.6], [4.1, 0.01, 0.3]] as const) ring(out, rate, start + n * 0.34 + r() * 0.03, 640 * k, d, 0.05 * a);
  return level(out, 0.08);
}

/** A bazaar from close by: more people, somebody calling out what he sells, steel pots and scooter bells. */
export function bazaar(rate: number): Float32Array {
  const r = random(1250);
  const out = quiet(8.3, rate);
  for (let n = 0; n < 8; n++) chatter(out, rate, r, n % 3 === 0 ? between(r, 200, 265) : between(r, 110, 165), 0.25 + 0.75 * r() ** 2);
  for (const [at, f] of [[1.1, 215], [2.4, 228], [5.6, 210]] as const) speak(out, rate, r, at, [[0, f * 0.9, 0], [0.06, f * 1.1, 1], [0.35, f * 1.25, 1], [0.7, f, 0.8], [0.95, f * 0.8, 0]], 1.7, { open: VOWELS[0]!, shut: VOWELS[1]!, tremble: [5.5, 0.12, 0.012], grit: 0.12, breath: 0.1 });
  level(out, 0.06);
  for (let n = 0; n < 26; n++) {
    const [at, f, g] = [r() * 8.3, ratio(r, 1150, 3400), 0.13 * r() ** 2];
    for (const [k, d, a] of [[1, 0.06, 1], [2.71, 0.04, 0.6], [5.1, 0.02, 0.3]] as const) ring(out, rate, at, f * k, d, g * a, { phase: r() });
  }
  return level(out, 0.085);
}

/** Somebody driving animals along: short, hard cries from the chest. */
export function shout(rate: number, take: number): Float32Array {
  const r = random(1270 + take);
  const out = quiet(1.5, rate);
  const f = [176, 205, 158][take % 3]!;
  const cry = (at: number, line: readonly Say[], open: readonly Formant[], shut: readonly Formant[], g = 1): void => {
    gust(out, rate, r, Math.max(0, at - 0.03), 1500, 0.6, 0.02, 0.018, 0.16 * g);
    speak(out, rate, r, at, line.map(([t, k, a, m]) => [t, k * f, a, m] as const), g, { open, shut, grit: 0.16, breath: 0.16 });
  };
  const [a, o, e, i, u] = VOWELS as readonly [readonly Formant[], readonly Formant[], readonly Formant[], readonly Formant[], readonly Formant[]];
  if (take % 3 === 0) {
    cry(0, [[0, 0.9, 0, 0], [0.04, 1.2, 1, 0.3], [0.2, 1.3, 1, 1], [0.3, 1, 0, 1]], a, o);
    cry(0.42, [[0, 1, 0, 0], [0.04, 1.35, 1, 0], [0.42, 1.42, 1, 0.2], [0.66, 1, 0, 0]], a, o);
  } else if (take % 3 === 1) {
    for (const n of [0, 1, 2]) cry(n * 0.33, [[0, 1, 0, 1], [0.03, 1.3, 1, 1], [0.13, 1.2, 0.8, 0], [0.2, 0.95, 0, 0]], e, u, 1 - n * 0.12);
  } else cry(0, [[0, 1, 0, 0], [0.08, 1.25, 1, 0], [0.45, 1.5, 1, 0.6], [0.85, 1.55, 0.9, 1], [1.2, 1.1, 0, 1]], i, o);
  return finish(out, 0.65, rate, 0.06);
}

/** A shepherd whistling through his fingers to his dog. */
export function whistle(rate: number, take: number): Float32Array {
  const r = random(1290 + take);
  const out = quiet(1.9, rate);
  const voice = { harmonics: [1, 0.07, 0.02], shake: [7, 0.004], breath: 0.16 } as const;
  if (take === 0) {
    sing(out, rate, r, 0, [[0, 1500, 0], [0.03, 1750, 1], [0.24, 2900, 1], [0.3, 2850, 0]], 1, voice);
    sing(out, rate, r, 0.38, [[0, 2900, 0], [0.03, 3000, 1], [0.5, 2050, 0.95], [0.85, 1700, 0.6], [1, 1600, 0]], 1, voice);
  } else for (const at of [0, 0.32, 0.64]) sing(out, rate, r, at, [[0, 1900, 0], [0.02, 2050, 1], [0.12, 2700, 1], [0.22, 2350, 0.8], [0.27, 2200, 0]], 1, voice);
  return finish(out, 0.5, rate, 0.05);
}

// --- Machines and fire ---

/** A metro train on its viaduct: steel on steel, motors singing, and two axles at a time over every joint. */
export function metro(rate: number): Float32Array {
  const r = random(1310);
  const length = Math.round(4.2 * rate);
  const out = filterLoop(pinkLoop(length, r), rate, ['band', 620, 0.4]);
  const roll = filterLoop(noise(length, r), rate, ['band', 2300, 0.5]);
  const deck = filterLoop(pinkLoop(length, r), rate, ['band', 85, 0.7]);
  const swell = wander(9, r);
  for (let i = 0; i < length; i++) out[i] = (out[i]! + roll[i]! * 0.12 + deck[i]! * 0.9) * (1 + 0.12 * swell(i / length));
  for (const [f, g] of [[327, 0.1], [654, 0.075], [981, 0.05], [1308, 0.022], [1175, 0.03]] as const) {
    const cycles = Math.round((f * length) / rate);
    const sway = wander(5, r);
    for (let i = 0; i < length; i++) out[i]! += g * Math.sin((2 * Math.PI * cycles * i) / length + sway(i / length) * 1.6);
  }
  for (let n = 0; n < 6; n++) {
    for (const [d, g] of [[0, 1], [0.115, 0.85]] as const) {
      const at = n * 0.7 + d;
      ring(out, rate, at, 96, 0.03, 0.85 * g, { attack: 0.002 });
      for (const f of [410, 830, 1720]) ring(out, rate, at, f * between(r, 0.97, 1.03), 0.012, 0.34 * g, { phase: r() * 6.28, attack: 0.0006 });
    }
  }
  return level(out, 0.13);
}

/** Wood burning: a low flutter, and sap that spits and cracks in runs. */
export function fire(rate: number): Float32Array {
  const r = random(1330);
  const length = Math.round(5.9 * rate);
  const out = filterLoop(pinkLoop(length, r), rate, ['band', 150, 0.6]);
  const hiss = filterLoop(noise(length, r), rate, ['band', 3400, 0.4]);
  const [lick, heat] = [wander(38, r), wander(5, r)];
  for (let i = 0; i < length; i++) out[i] = out[i]! * 0.55 * (1 + 0.45 * lick(i / length)) + hiss[i]! * 0.03 * (1 + 0.4 * heat(i / length));
  for (let n = 0; n < 34; n++) {
    let at = r() * 5.9;
    for (let k = 0; k < 1 + r() * 9; k++, at += r() ** 2 * 0.09) {
      const g = 0.1 + 0.9 * r() ** 4;
      ring(out, rate, at, ratio(r, 1100, 6400), ratio(r, 0.0004, 0.0016), g, { phase: r() * 6.28 });
      if (g > 0.4) ring(out, rate, at, ratio(r, 320, 800), 0.004, g * 0.6, { phase: r() * 6.28 });
    }
  }
  return level(out, 0.08);
}
