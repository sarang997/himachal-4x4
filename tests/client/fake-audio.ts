import { bakeAll } from '../../apps/client/src/audio/bank.ts';
import type { Library } from '../../apps/client/src/audio/library.ts';
import { rms } from '../../apps/client/src/audio/dsp.ts';

/** Stand-ins for the parts of Web Audio that the game uses, so that what it plays can be read off without a browser. */

class Param {
  value: number;
  constructor(value = 0) { this.value = value; }
  setTargetAtTime(value: number): void { this.value = value; }
  setValueAtTime(value: number): void { this.value = value; }
}

type Options = Record<string, unknown>;
const live = new Set<Source>();

class Node {
  readonly outs: Node[] = [];
  readonly context: unknown;
  constructor(context: unknown) { this.context = context; }
  connect(to: Node): Node { this.outs.push(to); return to; }
  disconnect(to?: Node): void { if (to) this.outs.splice(this.outs.indexOf(to), 1); else this.outs.length = 0; }
  /** How much of what arrives here goes on. */
  passes(): number { return 1; }
}
class Gain extends Node {
  readonly gain: Param;
  constructor(context: unknown, o: Options = {}) { super(context); this.gain = new Param((o['gain'] as number | undefined) ?? 1); }
  override passes(): number { return this.gain.value; }
}
class Filter extends Node {
  readonly frequency: Param;
  constructor(context: unknown, o: Options = {}) { super(context); this.frequency = new Param(o['frequency'] as number); }
}
class Panner extends Node {
  readonly positionX = new Param();
  readonly positionY = new Param();
  readonly positionZ = new Param();
  readonly refDistance: number;
  constructor(context: unknown, o: Options = {}) { super(context); this.refDistance = o['refDistance'] as number; }
  override passes(): number {
    const { listener: l } = this.context as Speakers;
    const far = Math.hypot(this.positionX.value - l.positionX.value, this.positionY.value - l.positionY.value, this.positionZ.value - l.positionZ.value);
    return this.refDistance / Math.max(this.refDistance, far);
  }
}
class Other extends Node {}
class Source extends Node {
  readonly buffer: { readonly name: string; readonly duration: number; readonly loud: number };
  readonly loop: boolean;
  readonly playbackRate: Param;
  from = 0;
  until = Infinity;
  private ended: (() => void) | null = null;
  constructor(context: unknown, o: Options = {}) {
    super(context);
    this.buffer = o['buffer'] as Source['buffer'];
    this.loop = o['loop'] === true;
    this.playbackRate = new Param((o['playbackRate'] as number | undefined) ?? 1);
  }
  addEventListener(_: string, ended: () => void): void { this.ended = ended; }
  start(at: number): void {
    this.from = at;
    if (!this.loop) this.until = at + this.buffer.duration / this.playbackRate.value;
    live.add(this);
  }
  stop(at: number): void { this.until = at; }
  finish(): void { live.delete(this); this.ended?.(); }
}

export class Speakers {
  currentTime = 0;
  readonly sampleRate = 48000;
  readonly destination = new Node(this);
  readonly listener = { positionX: new Param(), positionY: new Param(), positionZ: new Param(), forwardX: new Param(), forwardY: new Param(), forwardZ: new Param() };

  /** Lets time pass, and ends whatever has run out. */
  pass(seconds: number): void {
    this.currentTime += seconds;
    for (const s of [...live]) if (s.until <= this.currentTime) s.finish();
  }

  /** Everything that sounds now, with its loudness on the way to the limiter in decibels below full scale, echoes left out. */
  playing(): { name: string; loop: boolean; rate: number; from: number; level: number }[] {
    const reach = (node: Node, gain: number, depth: number): number => {
      if (node instanceof Other) return gain * gain;
      let sum = 0;
      if (depth < 12) for (const out of node.outs) sum += reach(out, gain * node.passes(), depth + 1);
      return sum;
    };
    return [...live].map((s) => {
      const power = reach(s, s.buffer.loud, 0);
      return { name: s.buffer.name, loop: s.loop, rate: s.playbackRate.value, from: s.from, level: power > 0 ? 10 * Math.log10(power) : -Infinity };
    }).sort((a, b) => b.level - a.level);
  }

  silence(): void { live.clear(); }
}

class Buffer {
  readonly length: number;
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  constructor(o: { length: number; numberOfChannels: number; sampleRate: number }) { this.length = o.length; this.numberOfChannels = o.numberOfChannels; this.sampleRate = o.sampleRate; }
  getChannelData(): Float32Array { return new Float32Array(this.length); }
}

/** Puts the stand-ins where the game looks for the real ones. The echoes end in a dead end, so only direct sound is counted. */
export function install(): void {
  Object.assign(globalThis, { GainNode: Gain, BiquadFilterNode: Filter, PannerNode: Panner, StereoPannerNode: Filter, AudioBufferSourceNode: Source, ConvolverNode: Node, DynamicsCompressorNode: Other, AudioBuffer: Buffer, window: globalThis });
}

/** Every sound with its length and loudness, but without its samples. */
export function shelf(): Library {
  const all = new Map<string, unknown>();
  for (const { name, rate, channels } of bakeAll(true)) all.set(name, { name, duration: channels[0]!.length / rate, loud: rms(channels[0]!), length: 64, numberOfChannels: channels.length, sampleRate: 48000, getChannelData: () => new Float32Array(64) });
  return { get: (name: string) => { const s = all.get(name); if (!s) throw new Error(`There is no sound called ${name}`); return s; }, rpm: () => 1000 } as unknown as Library;
}
