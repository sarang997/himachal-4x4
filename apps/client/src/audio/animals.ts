import { between, finish, random, ring } from './dsp.ts';
import { speak, type Say, type Throat } from './voices.ts';
import { sing } from './wildlife.ts';

/** The animals of the road to Himachal: flocks, herds, dogs, monkeys, and the birds that the valley does not have. */

const quiet = (seconds: number, rate: number): Float32Array => new Float32Array(Math.round(seconds * rate));

/** Sheep bleat with a tremble of about nine beats a second, and each has a pitch of its own. Every fourth is a lamb. */
export function sheep(rate: number, take: number): Float32Array {
  const r = random(700 + take);
  const lamb = take % 4 === 3;
  const f = lamb ? between(r, 400, 450) : [178, 224, 262][take % 4]! * between(r, 0.97, 1.03);
  const k = lamb ? 1.28 : between(r, 0.94, 1.05);
  const span = lamb ? 0.62 : between(r, 0.8, 1.15);
  const out = quiet(span + 0.05, rate);
  speak(out, rate, r, 0, [[0, f * 0.88, 0, 0], [0.05, f * 0.96, 0.5, 0.1], [0.13, f * 1.05, 1, 1], [span * 0.6, f, 0.85, 1], [span * 0.88, f * 0.93, 0.5, 0.8], [span, f * 0.86, 0, 0.5]], 1, {
    open: [[700 * k, 4.5, 1], [1620 * k, 6, 0.85], [2700 * k, 7, 0.5], [3700 * k, 7, 0.22]], shut: [[290 * k, 3, 0.9], [1150 * k, 5, 0.2]],
    tremble: [between(r, 8.2, 10.5), 0.72, 0.035], grit: 0.22, breath: 0.22,
  });
  return finish(out, 0.6, rate, 0.04);
}

/** Goats bleat higher and faster, and more like somebody laughing. */
export function goat(rate: number, take: number): Float32Array {
  const r = random(720 + take);
  const f = [285, 340, 405][take % 3]!;
  const span = between(r, 0.55, 0.9);
  const out = quiet(span + 0.05, rate);
  speak(out, rate, r, 0, [[0, f * 0.8, 0, 0.3], [0.04, f, 1, 1], [span * 0.45, f * 1.06, 0.9, 1], [span * 0.8, f * 0.92, 0.5, 1], [span, f * 0.78, 0, 0.7]], 1, {
    open: [[860, 4.5, 1], [1950, 6, 0.95], [3050, 7, 0.6], [4100, 7, 0.25]], shut: [[340, 3, 0.8], [1400, 5, 0.25]],
    tremble: [between(r, 15, 19), 0.8, 0.05], grit: 0.4, breath: 0.35,
  });
  return finish(out, 0.6, rate, 0.04);
}

/** A cow lowing: it starts behind closed lips, opens and sinks again. */
export function cow(rate: number, take: number): Float32Array {
  const r = random(740 + take);
  const [f, span] = [[96, 2.1], [118, 1.6]][take % 2]!;
  const out = quiet(span! + 0.1, rate);
  speak(out, rate, r, 0, [[0, f! * 0.9, 0, 0], [0.14, f!, 0.45, 0], [span! * 0.3, f! * 1.16, 0.75, 0.25], [span! * 0.48, f! * 1.48, 1, 1], [span! * 0.78, f! * 1.36, 0.85, 1], [span!, f! * 0.98, 0, 0.35]], 1, {
    open: [[430, 3.5, 1], [930, 4.5, 0.75], [2150, 5, 0.3], [3000, 5, 0.12]], shut: [[210, 2, 1], [760, 4, 0.22], [1700, 4, 0.06]],
    tremble: [5.2, 0.1, 0.008], grit: 0.16, breath: 0.12,
  });
  return finish(out, 0.65, rate, 0.08);
}

/** Yaks do not low. They grunt, two or three times, deep in the chest. */
export function yak(rate: number, take: number): Float32Array {
  const r = random(760 + take);
  const out = quiet(1.25 + take * 0.45, rate);
  for (let n = 0; n < 2 + take; n++) {
    const f = between(r, 62, 78);
    speak(out, rate, r, n * between(r, 0.48, 0.56), [[0, f * 0.85, 0], [0.045, f * 1.15, 1], [0.17, f, 0.8], [0.36, f * 0.68, 0]], between(r, 0.7, 1), {
      open: [[215, 2.2, 1], [560, 3.5, 0.85], [1180, 4, 0.5], [2300, 4, 0.22]], grit: 0.6, breath: 0.75,
    });
  }
  return finish(out, 0.65, rate, 0.05);
}

/** A mule braying: a wheeze on the breath in, a rasp on the breath out, over and over until it runs down. */
export function mule(rate: number): Float32Array {
  const r = random(780);
  const out = quiet(3.5, rate);
  let at = 0;
  for (let n = 0; n < 4; n++) {
    const g = [0.7, 1, 0.9, 0.55][n]!;
    speak(out, rate, r, at, [[0, 560, 0], [0.06, 690, 0.75], [0.24, 760, 0.8], [0.34, 640, 0]], g, { open: [[1050, 4, 0.8], [2050, 5, 1], [3300, 5, 0.6]], grit: 0.25, breath: 1.3 });
    at += 0.37;
    speak(out, rate, r, at, [[0, 300, 0], [0.05, 285, 1], [0.28, 235, 0.9], [0.44, 180, 0]], g, { open: [[590, 3.5, 1], [1240, 4.5, 0.85], [2500, 5, 0.5], [3500, 5, 0.2]], grit: 0.55, breath: 0.4 });
    at += 0.47;
  }
  return finish(out, 0.65, rate, 0.05);
}

function bark(rate: number, seed: number, count: number, pitch: number, throat: Throat, span: number, gap: readonly [number, number]): Float32Array {
  const r = random(seed);
  const out = quiet(count * gap[1] + span + 0.15, rate);
  let at = 0;
  for (let n = 0; n < count; n++) {
    const f = pitch * between(r, 0.94, 1.08);
    speak(out, rate, r, at, [[0, f * 0.62, 0], [span * 0.13, f, 1], [span * 0.42, f * 0.94, 0.9], [span * 0.75, f * 0.66, 0.3], [span, f * 0.5, 0]], between(r, 0.7, 1), throat);
    at += between(r, gap[0], gap[1]);
  }
  return finish(out, 0.7, rate, 0.04);
}

/** A street dog: quick, sharp and rather high. */
export const streetDog = (rate: number, take: number): Float32Array => bark(rate, 800 + take, 3 + take, [560, 640][take % 2]!, { open: [[920, 3, 1], [1750, 4, 0.9], [3050, 4, 0.55]], grit: 0.3, breath: 0.55 }, 0.17, [0.24, 0.44]);
/** The heavy dog of a shepherd or a monastery: slower, and out of a chest twice the size. */
export const shepherdDog = (rate: number, take: number): Float32Array => bark(rate, 820 + take, 2 + take, [232, 262][take % 2]!, { open: [[510, 2.6, 1], [1080, 3.5, 0.85], [2250, 4, 0.4]], grit: 0.45, breath: 0.6 }, 0.27, [0.46, 0.78]);

/** Macaques: a clear coo to keep in touch, or a burst of harsh chatter. */
export function monkey(rate: number, take: number): Float32Array {
  const r = random(840 + take);
  const out = quiet(take === 0 ? 1.15 : 1.05, rate);
  if (take === 0) for (const at of [0, 0.56]) speak(out, rate, r, at, [[0, 470, 0], [0.05, 540, 0.8], [0.2, between(r, 640, 720), 1], [0.42, 510, 0]], 1, { open: [[880, 2.5, 1], [2050, 4, 0.5], [3400, 4, 0.2]], grit: 0.08, breath: 0.1 });
  else for (let n = 0, at = 0; n < 7; n++, at += between(r, 0.09, 0.15)) speak(out, rate, r, at, [[0, 700, 0], [0.012, between(r, 780, 980), 1], [0.05, 720, 0.7], [0.075, 560, 0]], between(r, 0.6, 1), { open: [[1300, 2.5, 1], [2600, 3.5, 1], [4300, 4, 0.6]], grit: 0.7, breath: 1.2 });
  return finish(out, 0.6, rate, 0.03);
}

/** A cock crowing: three short notes, then one that is held and falls away. */
export function rooster(rate: number, take: number): Float32Array {
  const r = random(860 + take);
  const k = [1, 1.13][take % 2]!;
  const out = quiet(2.25, rate);
  const throat: Throat = { open: [[960, 2.5, 1], [1850, 3.5, 1], [3000, 4, 0.75]], grit: 0.12, breath: 0.14 };
  const notes: readonly (readonly [number, readonly Say[]])[] = [
    [0, [[0, 430, 0], [0.03, 560, 0.7], [0.11, 600, 0.8], [0.16, 520, 0]]], [0.2, [[0, 560, 0], [0.025, 640, 0.75], [0.09, 640, 0.75], [0.13, 560, 0]]],
    [0.36, [[0, 640, 0], [0.05, 800, 0.95], [0.2, 850, 1], [0.3, 760, 0.35]]], [0.65, [[0, 760, 0.35], [0.07, 900, 1], [0.45, 850, 0.9], [0.95, 640, 0.55], [1.3, 430, 0]]],
  ];
  for (const [at, line] of notes) speak(out, rate, r, at * between(r, 0.98, 1.04), line.map(([t, f, a]) => [t, f * k, a] as const), 1, throat);
  return finish(out, 0.6, rate, 0.05);
}

/** The koel of the plains: the same rising call again and again, each time higher and more urgent. */
export function koel(rate: number): Float32Array {
  const r = random(880);
  const out = quiet(6.6, rate);
  for (let n = 0; n < 8; n++) {
    const f = 640 * 1.075 ** n;
    sing(out, rate, r, n * 0.8, [[0, f * 0.92, 0], [0.05, f, 0.5], [0.16, f * 1.08, 0.6], [0.32, f * 1.62, 1], [0.46, f * 1.5, 0.75], [0.56, f * 1.22, 0]], 0.35 + 0.65 * (n / 7), { harmonics: [1, 0.22, 0.08], rough: [44, 0.06] });
  }
  return finish(out, 0.55, rate, 0.05);
}

/** Ring-necked parakeets screeching as they fly over. */
export function parakeet(rate: number, take: number): Float32Array {
  const r = random(890 + take);
  const count = 3 + take * 2;
  const out = quiet(count * 0.3 + 0.3, rate);
  for (let n = 0, at = 0; n < count; n++, at += between(r, 0.2, 0.31)) {
    const f = between(r, 1500, 1720);
    sing(out, rate, r, at, [[0, f * 0.86, 0], [0.02, f * 1.12, 1], [0.08, f * 1.2, 0.9], [0.15, f * 0.9, 0]], between(r, 0.6, 1), { harmonics: [0.45, 1, 0.8, 0.45, 0.2], shake: [96, 0.04], rough: [104, 0.5], breath: 0.3 });
  }
  return finish(out, 0.5, rate, 0.04);
}

/** Choughs over the cliffs of Spiti: a wild, falling cry with a buzz in it. */
export function chough(rate: number, take: number): Float32Array {
  const r = random(900 + take);
  const count = 2 + take;
  const out = quiet(count * 0.52 + 0.5, rate);
  for (let n = 0, at = 0; n < count; n++, at += between(r, 0.36, 0.52)) {
    const f = between(r, 2750, 3200);
    sing(out, rate, r, at, [[0, f * 0.9, 0], [0.025, f, 1], [0.12, f * 0.86, 0.9], [0.3, f * 0.6, 0.5], [0.4, f * 0.52, 0]], between(r, 0.65, 1), { harmonics: [1, 0.55, 0.25], shake: [58, 0.02], rough: [66, 0.42], breath: 0.12 });
  }
  return finish(out, 0.5, rate, 0.04);
}

/** A little owl of the woods at night: soft, round notes on one pitch. */
export function owl(rate: number): Float32Array {
  const r = random(910);
  const out = quiet(4.2, rate);
  for (let n = 0; n < 4; n++) sing(out, rate, r, n * 1.02, [[0, 760, 0], [0.05, 830, 0.9], [0.16, 810, 1], [0.3, 730, 0]], n === 0 ? 0.6 : 1, { harmonics: [1, 0.1, 0.03] });
  return finish(out, 0.45, rate, 0.05);
}

/** Sparrows quarrelling in a hedge or under a roof, as a loop. */
export function sparrows(rate: number): Float32Array {
  const r = random(920);
  const out = quiet(6.3, rate);
  for (let bird = 0; bird < 7; bird++) {
    const f = between(r, 3000, 4300);
    const g = 0.2 + 0.8 * r() ** 2;
    for (let at = r() * 0.8; at < 6.1; at += r() < 0.3 ? between(r, 0.5, 1.4) : between(r, 0.14, 0.34)) {
      const k = between(r, 0.93, 1.07);
      sing(out, rate, r, at, [[0, f * k * 0.9, 0], [0.012, f * k * 1.18, 1], [0.045, f * k, 0.7], [0.085, f * k * 0.82, 0]], g * between(r, 0.5, 1), { harmonics: [1, 0.35, 0.1], shake: [70, 0.02] });
    }
  }
  return finish(out, 0.4, rate, 0.02);
}

/** Tree crickets of a warm night trill without a pause, each on its own note, with ticking bush-crickets above them. */
export function nightInsects(rate: number): Float32Array {
  const r = random(930);
  const out = quiet(7.3, rate);
  const n = out.length;
  for (let who = 0; who < 5; who++) {
    const cycles = Math.round(between(r, 2650, 3850) * 7.3);
    const pulses = Math.round(between(r, 38, 57) * 7.3);
    const swells = 1 + Math.floor(r() * 4);
    const [phase, loud] = [r() * 6.28, 0.3 + 0.7 * r()];
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * i) / n;
      const pulse = 0.5 + 0.5 * Math.sin(pulses * t);
      out[i]! += Math.sin(cycles * t) * pulse * pulse * loud * (0.62 + 0.38 * Math.sin(swells * t + phase));
    }
  }
  for (let who = 0; who < 3; who++) {
    const [f, count, start] = [between(r, 6900, 8300), Math.round(between(r, 1.1, 1.9) * 7.3), r() * 7];
    for (let c = 0; c < count; c++) for (let p = 0; p < 4; p++) ring(out, rate, start + (c * 7.3) / count + p * 0.026, f, 0.0032, 0.75, { attack: 0.0015 });
  }
  return level05(out);
}

/** Field crickets of the plains: short chirps of three or four beats near 4.7 kHz, two or three times a second. */
export function fieldCrickets(rate: number): Float32Array {
  const r = random(940);
  const out = quiet(6.7, rate);
  for (let who = 0; who < 7; who++) {
    const f = between(r, 4350, 5100);
    const chirps = Math.round(between(r, 2.1, 3) * 6.7);
    const [start, loud, beats] = [r() * 6.7, 0.2 + 0.8 * r() ** 2, 3 + (who % 2)];
    for (let c = 0; c < chirps; c++) {
      if (r() < 0.06) continue;
      for (let p = 0; p < beats; p++) ring(out, rate, start + ((c + (r() - 0.5) * 0.08) * 6.7) / chirps + p * 0.037, f * (1 - p * 0.004), 0.0062, loud * (0.7 + 0.1 * p), { attack: 0.006 });
    }
  }
  return level05(out);
}

function level05(out: Float32Array): Float32Array {
  let sum = 0;
  for (const v of out) sum += v * v;
  const k = 0.06 / Math.sqrt(sum / out.length);
  for (let i = 0; i < out.length; i++) out[i]! *= k;
  return out;
}
