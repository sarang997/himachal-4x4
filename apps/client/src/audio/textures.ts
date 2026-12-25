import { between, filterLoop, level, mix, noise, normal, pinkLoop, random, ratio, ring, wander, type Random } from './dsp.ts';

/** Loops for everything that rolls, rubs, flows or blows. */

const samples = (seconds: number, rate: number): Float32Array => new Float32Array(Math.round(seconds * rate));

/** Stones knocking together. Big ones are rare, loud and low. */
function stones(out: Float32Array, rate: number, r: Random, perSecond: number, size: number, softness = 1): void {
  const seconds = out.length / rate;
  for (let n = perSecond * seconds; n > 0; n--) {
    const s = r() ** 5;
    const f = ratio(r, 2100, 8800) / (1 + s * 2.6 * size);
    ring(out, rate, r() * seconds, f, softness * (0.0006 + s * 0.0035) * between(r, 0.7, 1.4), (0.05 + s) * between(r, 0.4, 1), { phase: r() * 6.28, attack: 0.00012 * softness });
  }
}

/** Slow driving on gravel, where single stones can be heard. */
export function gravelCrunch(rate: number): Float32Array {
  const r = random(11);
  const out = samples(3.2, rate);
  stones(out, rate, r, 420, 1.3);
  const bed = filterLoop(pinkLoop(out.length, r), rate, ['band', 1900, 0.45]);
  const swell = wander(14, r);
  for (let i = 0; i < out.length; i++) out[i] = out[i]! * (0.8 + 0.5 * swell(i / out.length)) + bed[i]! * 0.055;
  return level(filterLoop(out, rate, ['high', 190, 0.7]), 0.13);
}

/** Fast driving on gravel, where they blur into a roar. */
export function gravelRoar(rate: number): Float32Array {
  const r = random(12);
  const out = samples(2.9, rate);
  stones(out, rate, r, 3600, 0.9);
  const low = filterLoop(pinkLoop(out.length, r), rate, ['band', 210, 0.6]);
  const body = filterLoop(pinkLoop(out.length, r), rate, ['band', 1700, 0.4]);
  const swell = wander(9, r);
  for (let i = 0; i < out.length; i++) out[i] = out[i]! * 0.5 + (low[i]! * 0.5 + body[i]! * 0.34) * (1 + 0.22 * swell(i / out.length));
  return level(out, 0.15);
}

/** Stones thrown up into the wheel arches and against the floor. */
export function stonePings(rate: number): Float32Array {
  const r = random(13);
  const out = samples(3.7, rate);
  const seconds = out.length / rate;
  for (let n = 0; n < 62; n++) {
    const at = r() * seconds;
    const g = 0.15 + r() ** 3;
    const f = ratio(r, 420, 1500);
    for (const [k, q, d] of [[1, 1, 0.012], [2.32, 0.6, 0.008], [4.1, 0.45, 0.005], [6.7, 0.3, 0.003]] as const) ring(out, rate, at, f * k, d * between(r, 0.7, 1.5), g * q, { phase: r() * 6.28 });
  }
  return level(out, 0.07);
}

/** Air and rubber on tarmac. */
export function tarmacRoar(rate: number): Float32Array {
  const r = random(14);
  const out = pinkLoop(Math.round(3.1 * rate), r);
  const grit = filterLoop(noise(out.length, r), rate, ['band', 2900, 0.5]);
  const rumble = filterLoop(pinkLoop(out.length, r), rate, ['band', 95, 0.8]);
  filterLoop(out, rate, ['band', 780, 0.55]);
  const swell = wander(7, r);
  for (let i = 0; i < out.length; i++) out[i] = (out[i]! + grit[i]! * 0.05 + rumble[i]! * 0.75) * (1 + 0.1 * swell(i / out.length));
  return level(out, 0.14);
}

/** Speed in m/s at which the hum of the tread plays at its natural rate. */
export const TREAD_SPEED = 12;
/** The hum of chunky tyres over four turns of the wheel. Blocks of uneven length keep it from turning into one pure note. */
export function treadHum(rate: number): Float32Array {
  const r = random(15);
  const out = samples((2 * Math.PI * 0.42 * 4) / TREAD_SPEED, rate);
  const turn = out.length / rate / 4;
  const lengths = Array.from({ length: 27 }, (_, i) => [1, 1.16, 0.88, 1.08][(i * 7) % 4]! * between(r, 0.97, 1.03));
  const total = lengths.reduce((a, b) => a + b, 0);
  for (let wheel = 0; wheel < 4; wheel++) {
    const start = r() * turn;
    const g = between(r, 0.8, 1.1);
    for (let t = 0; t < 4; t++) {
      let place = 0;
      for (const l of lengths) {
        const at = start + (t + place / total) * turn;
        ring(out, rate, at, 205 * between(r, 0.97, 1.03), 0.0052, g, { attack: 0.0016 });
        ring(out, rate, at, 540 * between(r, 0.9, 1.1), 0.0022, g * 0.5, { attack: 0.0006 });
        ring(out, rate, at + 0.0007, 1250 * between(r, 0.85, 1.15), 0.001, g * 0.22, { phase: r() * 6.28 });
        place += l;
      }
    }
  }
  return level(filterLoop(out, rate, ['high', 60, 0.7]), 0.13);
}

/** Grass and dry earth brushing past. */
export function grassSwish(rate: number): Float32Array {
  const r = random(16);
  const out = samples(3.3, rate);
  const seconds = out.length / rate;
  const hiss = filterLoop(noise(out.length, r), rate, ['band', 3600, 0.5]);
  const thud = filterLoop(pinkLoop(out.length, r), rate, ['band', 140, 0.7]);
  const strokes = new Float32Array(out.length);
  for (let n = 0; n < 150; n++) {
    const at = Math.floor(r() * out.length);
    const span = Math.round(between(r, 0.02, 0.09) * rate);
    const g = 0.3 + r() ** 2;
    for (let i = 0; i < span; i++) strokes[(at + i) % out.length]! += g * Math.sin((Math.PI * i) / span) ** 2;
  }
  for (let i = 0; i < out.length; i++) out[i] = hiss[i]! * (0.1 + strokes[i]! * 0.55) + thud[i]! * 0.8;
  for (let n = 0; n < 40; n++) ring(out, rate, r() * seconds, ratio(r, 700, 2600), 0.0014, 0.12 * r(), { phase: r() * 6 });
  return level(out, 0.12);
}

/** A bubble rises in pitch as it closes. */
function bubble(out: Float32Array, rate: number, at: number, f: number, g: number, r: Random, wrap = true): void {
  ring(out, rate, at, f, (0.9 + 2.4 * r()) / f ** 0.72 / 1.4, g, { bend: between(r, 1.5, 9), attack: 0.0012, wrap });
}

/** Wheels working through mud: wet slaps, sucking and bubbles. */
export function mudSquelch(rate: number): Float32Array {
  const r = random(17);
  const out = samples(3.4, rate);
  const seconds = out.length / rate;
  const wet = filterLoop(noise(out.length, r), rate, ['band', 640, 0.8], ['low', 2600, 0.7]);
  const pull = new Float32Array(out.length);
  for (let n = 0; n < 34; n++) {
    const at = Math.floor(r() * out.length);
    const span = Math.round(between(r, 0.05, 0.2) * rate);
    const g = 0.25 + r();
    for (let i = 0; i < span; i++) pull[(at + i) % out.length]! += g * (i / span) ** 0.6 * (1 - i / span) * 3;
  }
  for (let i = 0; i < out.length; i++) out[i] = wet[i]! * (0.12 + pull[i]!);
  for (let n = 0; n < 260; n++) bubble(out, rate, r() * seconds, ratio(r, 170, 900), 0.28 * r() ** 2, r);
  return level(out, 0.13);
}

/** Wheels ploughing through water. */
export function waterSplash(rate: number): Float32Array {
  const r = random(18);
  const out = samples(3.6, rate);
  const seconds = out.length / rate;
  const spray = filterLoop(noise(out.length, r), rate, ['band', 2100, 0.35]);
  const surge = wander(16, r);
  const deep = filterLoop(pinkLoop(out.length, r), rate, ['band', 330, 0.6]);
  for (let i = 0; i < out.length; i++) {
    const s = 1 + 0.42 * surge(i / out.length);
    out[i] = spray[i]! * 0.5 * s * s + deep[i]! * 0.7 * s;
  }
  for (let n = 0; n < 1500; n++) bubble(out, rate, r() * seconds, ratio(r, 420, 3600), 0.16 * r() ** 3, r);
  return level(out, 0.14);
}

/** A mountain stream: thousands of bubbles over a quiet rush. */
export function creek(rate: number): Float32Array {
  const r = random(19);
  const out = samples(7.3, rate);
  const seconds = out.length / rate;
  const rush = filterLoop(pinkLoop(out.length, r), rate, ['band', 720, 0.35]);
  const hiss = filterLoop(noise(out.length, r), rate, ['band', 4200, 0.4]);
  const swell = wander(5, r);
  for (let i = 0; i < out.length; i++) out[i] = rush[i]! * 0.42 * (1 + 0.24 * swell(i / out.length)) + hiss[i]! * 0.035;
  // Water falls over the same few stones, so it keeps coming back to the same few pitches.
  const places = Array.from({ length: 13 }, () => ({ f: ratio(r, 360, 1900), when: r() * seconds, spread: between(r, 0.3, 1.6) }));
  for (let n = 0; n < 4600; n++) {
    const place = places[Math.floor(r() * places.length)]!;
    bubble(out, rate, (place.when + normal(r) * place.spread + seconds * 4) % seconds, place.f * 2 ** (normal(r) * 0.42), 0.24 * r() ** 3.5, r);
  }
  return level(out, 0.12);
}

/** Air over the bodywork at speed. */
export function windRush(rate: number): Float32Array {
  const r = random(20);
  const out = pinkLoop(Math.round(5.3 * rate), r);
  filterLoop(out, rate, ['low', 620, 0.6]);
  const edge = filterLoop(noise(out.length, r), rate, ['band', 1500, 0.9]);
  const gust = wander(8, r);
  for (let i = 0; i < out.length; i++) out[i] = (out[i]! + edge[i]! * 0.05) * (1 + 0.28 * gust(i / out.length));
  return level(out, 0.13);
}

/** Wind in the pines, a long way off and close by. */
export function pineWind(rate: number): Float32Array {
  const r = random(21);
  const length = Math.round(11.3 * rate);
  const out = new Float32Array(length);
  for (const [f, q, g, turns] of [[260, 0.7, 0.55, 3], [620, 0.8, 0.9, 4], [1250, 0.7, 0.8, 5], [2700, 0.6, 0.42, 7]] as const) {
    const band = filterLoop(pinkLoop(length, r), rate, ['band', f, q]);
    const swell = wander(turns, r);
    for (let i = 0; i < length; i++) out[i]! += band[i]! * g * Math.max(0.1, 0.55 + 0.42 * swell(i / length)) ** 1.5;
  }
  return level(out, 0.11);
}

/** Everything on the roof rack, shaken. */
export function rattle(rate: number): Float32Array {
  const r = random(22);
  const out = samples(2.7, rate);
  const seconds = out.length / rate;
  const things = [
    { f: [1370, 2210, 3480, 5120], d: 0.011, g: 0.5, n: 34 }, { f: [820, 1290, 2060], d: 0.007, g: 0.6, n: 26 }, { f: [230, 395, 610], d: 0.016, g: 0.9, n: 20 }, { f: [2750, 4300, 6900], d: 0.005, g: 0.3, n: 60 },
  ];
  for (const { f, d, g, n } of things) {
    for (let k = 0; k < n; k++) {
      const at = r() * seconds;
      const hit = g * (0.2 + r() ** 2);
      // Loose things bounce: a knock, then smaller ones closer together.
      let [gap, strength] = [between(r, 0.018, 0.05), hit];
      for (let b = 0, t = at; b < 4; b++, t += gap, gap *= 0.62, strength *= 0.5) for (const v of f) ring(out, rate, t, v * between(r, 0.985, 1.015), d * between(r, 0.7, 1.3), (strength * between(r, 0.4, 1)) / f.length, { phase: r() * 6.28 });
    }
  }
  return level(out, 0.09);
}

/** Rubber sliding on tarmac. It sticks and slips hundreds of times a second, and each tyre at its own pitch. */
export function squeal(rate: number): Float32Array {
  const r = random(23);
  const length = Math.round(1.9 * rate);
  const out = new Float32Array(length);
  for (const [base, g] of [[590, 1], [668, 0.75]] as const) {
    const cycles = Math.round((base * length) / rate);
    const drift = wander(9, r);
    const shiver = wander(52, r);
    const bite = wander(23, r);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const angle = 2 * Math.PI * cycles * t + drift(t) * 5.5 + shiver(t) * 0.65;
      const a = g * (0.72 + 0.28 * bite(t));
      out[i]! += a * (Math.sin(angle) + 0.62 * Math.sin(2 * angle + 0.6) + 0.42 * Math.sin(3 * angle + 1.9) + 0.2 * Math.sin(4 * angle) + 0.13 * Math.sin(5 * angle + 2.6));
    }
  }
  const scrub = filterLoop(noise(length, r), rate, ['band', 1500, 0.6]);
  return level(mix(out, scrub, 1.7), 0.12);
}

/** The winch: a small motor working hard through a lot of gears, with the rope creaking onto the drum. */
export function winch(rate: number): Float32Array {
  const r = random(24);
  const length = Math.round(2.4 * rate);
  const out = new Float32Array(length);
  const labour = wander(6, r);
  for (const [f, g, wobble] of [[96, 0.5, 0.5], [192, 0.42, 0.9], [768, 0.42, 2.6], [1536, 0.2, 5], [2304, 0.12, 7], [311, 0.2, 1]] as const) {
    const cycles = Math.round((f * length) / rate);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      out[i]! += g * Math.sin(2 * Math.PI * cycles * t + labour(t) * wobble) * (0.8 + 0.2 * Math.sin(2 * Math.PI * Math.round(cycles / 8) * t));
    }
  }
  mix(out, filterLoop(noise(length, r), rate, ['band', 1900, 0.5]), 0.32);
  for (let n = 0; n < 7; n++) ring(out, rate, r() * 2.4, ratio(r, 260, 520), 0.05, 0.5 * r(), { bend: between(r, -3, 3), attack: 0.02 });
  return level(out, 0.12);
}

/** Cloth snapping in the wind. */
export function flags(rate: number): Float32Array {
  const r = random(25);
  const length = Math.round(4.1 * rate);
  const cloth = filterLoop(noise(length, r), rate, ['band', 900, 0.5]);
  const beat = new Float32Array(length);
  for (let n = 0; n < 88; n++) {
    const at = Math.floor(r() * length);
    const span = Math.round(between(r, 0.012, 0.05) * rate);
    const g = 0.15 + r() ** 3;
    for (let i = 0; i < span; i++) beat[(at + i) % length]! += g * Math.exp((-4 * i) / span) * Math.min(1, i / 30);
  }
  for (let i = 0; i < length; i++) cloth[i]! *= 0.05 + beat[i]!;
  return level(cloth, 0.08);
}

/** Crickets in warm grass. Each one saws at its own pace. */
export function crickets(rate: number): Float32Array {
  const r = random(26);
  const length = Math.round(6.1 * rate);
  const seconds = length / rate;
  const out = new Float32Array(length);
  for (let who = 0; who < 7; who++) {
    const f = ratio(r, 3900, 5600);
    const chirps = Math.round(seconds * between(r, 1.6, 2.9));
    const loud = 0.25 + r() ** 2;
    const start = r() * seconds;
    for (let c = 0; c < chirps; c++) {
      if (r() < 0.14) continue;
      for (let p = 0; p < 3 + (who % 3); p++) ring(out, rate, start + ((c + normal(r) * 0.03) * seconds) / chirps + p * 0.019, f * between(r, 0.996, 1.004), 0.0042, loud, { attack: 0.004 });
    }
  }
  return level(out, 0.05);
}

/** Lunch at the dhaba: fat spitting on the griddle, steel plates and ladles. */
export function kitchen(rate: number): Float32Array {
  const r = random(27);
  const length = Math.round(8.7 * rate);
  const seconds = length / rate;
  const out = filterLoop(noise(length, r), rate, ['band', 5200, 0.5]);
  const heat = wander(5, r);
  for (let i = 0; i < length; i++) out[i]! *= 0.085 * (1 + 0.5 * heat(i / length));
  for (let n = 0; n < 900; n++) ring(out, rate, r() * seconds, ratio(r, 2600, 8800), 0.0006, 0.3 * r() ** 3, { phase: r() * 6 });
  for (let n = 0; n < 15; n++) {
    const [at, f, g] = [r() * seconds, ratio(r, 1250, 3100), 0.1 + 0.3 * r() ** 2];
    for (const [k, d, a] of [[1, 0.09, 1], [2.71, 0.06, 0.6], [5.15, 0.035, 0.35], [1.06, 0.08, 0.5]] as const) ring(out, rate, at, f * k, d, g * a, { phase: r() * 6 });
  }
  for (let n = 0; n < 12; n++) ring(out, rate, r() * seconds, ratio(r, 240, 460), 0.018, 0.3 * r(), { phase: 1 });
  return level(out, 0.07);
}
