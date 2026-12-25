import type { Vec3 } from '@switchback/world';
import type { Library } from './library.ts';

/** Metres per second. */
const SPEED_OF_SOUND = 340;
/** Seconds that a level or a pitch takes to get most of the way to a new value. Short enough to feel immediate, long enough not to click. */
const EASE = 0.035;

/** Moves a control smoothly. */
export function ease(param: AudioParam, value: number, now: number, time = EASE): void {
  param.setTargetAtTime(value, now, time);
}

/** Nature is quiet next to an engine, so it gets a little help. */
const NATURE = 1.9;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/**
 * The signal path. The player's own truck, everything else on the ground and nature each have a bus. All three feed the
 * echo of the valley or of the tunnel, and a limiter keeps a crash from clipping.
 */
export class Mixer {
  readonly context: AudioContext;
  readonly library: Library;
  readonly own: GainNode;
  readonly world: GainNode;
  readonly nature: GainNode;
  readonly interface: GainNode;
  /** Send to these to be heard in the echo. */
  readonly echo: GainNode;
  readonly ears: Vec3 = { x: 0, y: 0, z: 0 };
  /** Added to every place before it reaches the browser, so that sounds stand still when the world is given a new middle. */
  readonly base = { x: 0, z: 0 };
  private readonly drift: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly volume: GainNode;
  private readonly outside: readonly BiquadFilterNode[];
  private readonly valley: GainNode;
  private readonly tunnel: GainNode;
  private readonly ownEcho: GainNode;
  private inside = -1;

  constructor(context: AudioContext, library: Library) {
    this.context = context;
    this.library = library;
    const gain = (value: number, ...to: AudioNode[]): GainNode => {
      const node = new GainNode(context, { gain: value });
      for (const t of to) node.connect(t);
      return node;
    };
    this.volume = gain(0, context.destination);
    const limiter = new DynamicsCompressorNode(context, { threshold: -9, knee: 9, ratio: 9, attack: 0.003, release: 0.16 });
    limiter.connect(this.volume);
    const master = gain(1.12, limiter);

    const room = (name: string): GainNode => {
      const convolver = new ConvolverNode(context, { disableNormalization: true, buffer: atRate(library.get(name), context.sampleRate) });
      const back = gain(0, master);
      convolver.connect(back);
      this.echo.connect(convolver);
      return back;
    };
    // One channel is enough to excite a room, and half the work.
    this.echo = new GainNode(context, { gain: 1, channelCount: 1, channelCountMode: 'explicit' });
    this.valley = room('valleyEcho');
    this.tunnel = room('tunnelEcho');

    this.outside = [0, 1].map(() => {
      const filter = new BiquadFilterNode(context, { type: 'lowpass', frequency: 20000, Q: 0.3 });
      filter.connect(master);
      return filter;
    });
    this.ownEcho = gain(0.16, this.echo);
    this.own = gain(1, master, this.ownEcho);
    this.world = gain(1, this.outside[0]!);
    this.nature = gain(NATURE, this.outside[1]!);
    this.interface = gain(0.6, this.volume);
  }

  get now(): number {
    return this.context.currentTime;
  }

  setVolume(value: number, time = 0.08): void {
    // Loudness is heard by ratio, so the slider follows a curve.
    ease(this.volume.gain, value ** 1.7, this.now, time);
  }

  /** `inside` runs from 0 in the open to 1 deep in the tunnel. */
  setPlace(inside: number): void {
    if (Math.abs(inside - this.inside) < 0.004) return;
    this.inside = inside;
    const { now } = this;
    ease(this.valley.gain, 0.42 * (1 - inside), now, 0.12);
    ease(this.tunnel.gain, 0.95 * inside, now, 0.12);
    ease(this.ownEcho.gain, 0.16 + 0.5 * inside, now, 0.12);
    ease(this.outside[0]!.frequency, 20000 * 0.16 ** inside, now, 0.12);
    ease(this.outside[1]!.frequency, 20000 * 0.03 ** inside, now, 0.12);
    ease(this.nature.gain, NATURE * (1 - 0.75 * inside), now, 0.12);
  }

  /**
   * How much higher or lower something moving sounds from here. Both ends count: a car that keeps pace with the player
   * sounds as it is, and one coming the other way shifts twice as far as one passing a parked truck.
   */
  doppler(p: Vec3, vx: number, vy: number, vz: number): number {
    const { ears, drift } = this;
    const [x, y, z] = [p.x - ears.x, p.y - ears.y, p.z - ears.z];
    const away = (x * (vx - drift.x) + y * (vy - drift.y) + z * (vz - drift.z)) / Math.max(1, Math.hypot(x, y, z));
    return SPEED_OF_SOUND / (SPEED_OF_SOUND + Math.max(-60, Math.min(60, away)));
  }

  /** `drift` is the speed of the truck that the listener rides along with. Swinging the camera round it makes no wind. */
  listen(position: Vec3, forward: Vec3, drift: Vec3): void {
    Object.assign(this.drift, drift);
    const { now, context: { listener }, ears } = this;
    // A cut to another place must not sweep past everything in between.
    const time = Math.hypot(position.x - ears.x, position.y - ears.y, position.z - ears.z) > 12 ? 0 : 0.02;
    Object.assign(ears, { x: position.x, y: position.y, z: position.z });
    const { base } = this;
    // Firefox has no parameters here, only the older calls.
    if (!('positionX' in listener)) {
      (listener as AudioListener).setPosition(position.x + base.x, position.y, position.z + base.z);
      (listener as AudioListener).setOrientation(forward.x, forward.y, forward.z, 0, 1, 0);
      return;
    }
    const set = (param: AudioParam, value: number): void => { if (time) ease(param, value, now, time); else param.setValueAtTime(value, now); };
    set(listener.positionX, position.x + base.x);
    set(listener.positionY, position.y);
    set(listener.positionZ, position.z + base.z);
    set(listener.forwardX, forward.x);
    set(listener.forwardY, forward.y);
    set(listener.forwardZ, forward.z);
  }

  /** Everything has been moved by this much, though nothing went anywhere. */
  shift(dx: number, dz: number): void {
    this.base.x -= dx;
    this.base.z -= dz;
    this.ears.x += dx;
    this.ears.z += dz;
  }

  /** Starts a loop at a random place, so that two of the same never line up. */
  loop(name: string, out: AudioNode, options: { gain?: number; rate?: number } = {}): Loop {
    return new Loop(this, name, out, options.gain ?? 0, options.rate ?? 1);
  }

  /** Plays a sound once. */
  once(name: string, out: AudioNode, options: { gain?: number; rate?: number; delay?: number; ended?: () => void } = {}): void {
    const { gain = 1, rate = 1, delay = 0, ended } = options;
    const source = new AudioBufferSourceNode(this.context, { buffer: this.library.get(name), playbackRate: rate });
    const level = new GainNode(this.context, { gain });
    source.connect(level).connect(out);
    source.addEventListener('ended', () => {
      level.disconnect();
      ended?.();
    }, { once: true });
    source.start(this.now + delay);
  }

  /** Plays a sound once at a place, with its own echo. */
  onceAt(name: string, bus: AudioNode, position: Vec3, near: number, options: { gain?: number; rate?: number; delay?: number; wet?: number; dull?: number } = {}): void {
    const spot = new Spot(this, bus, near, options.wet ?? 0.5);
    spot.move(position, options.dull ?? 0, true);
    this.once(name, spot.input, { ...options, ended: () => spot.dispose() });
  }
}

/** An echo has to be at the same rate as the device that plays it. */
function atRate(buffer: AudioBuffer, rate: number): AudioBuffer {
  if (buffer.sampleRate === rate) return buffer;
  const step = buffer.sampleRate / rate;
  const out = new AudioBuffer({ length: Math.floor((buffer.length - 1) / step), numberOfChannels: buffer.numberOfChannels, sampleRate: rate });
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const [from, to] = [buffer.getChannelData(c), out.getChannelData(c)];
    for (let i = 0; i < to.length; i++) {
      const at = i * step;
      const k = Math.floor(at);
      // More samples would add up to a louder echo.
      to[i] = (from[k]! + (from[k + 1]! - from[k]!) * (at - k)) * step;
    }
  }
  return out;
}

/** A loop with a level and a speed of its own. */
export class Loop {
  private readonly source: AudioBufferSourceNode;
  private readonly level: GainNode;
  private readonly mixer: Mixer;
  private wanted = -1;
  private pace = -1;

  constructor(mixer: Mixer, name: string, out: AudioNode, gain: number, rate: number) {
    this.mixer = mixer;
    const buffer = mixer.library.get(name);
    this.source = new AudioBufferSourceNode(mixer.context, { buffer, loop: true, playbackRate: rate });
    this.level = new GainNode(mixer.context, { gain });
    this.source.connect(this.level).connect(out);
    this.source.start(mixer.now, Math.random() * buffer.duration);
  }

  /** Changes too small to hear are skipped, which spares the audio thread a long list of them. */
  set(gain: number, rate: number, time = EASE): void {
    const { now } = this.mixer;
    if (Math.abs(gain - this.wanted) > 0.002 + this.wanted * 0.01 || (gain === 0 && this.wanted !== 0)) {
      this.wanted = gain;
      ease(this.level.gain, gain, now, time);
    }
    if (gain > 0 && Math.abs(rate - this.pace) > 0.003) {
      this.pace = rate;
      ease(this.source.playbackRate, rate, now, time);
    }
  }

  /** Turns it up at a set time and off again after a while, for a horn. */
  pulse(gain: number, at: number, seconds: number): void {
    this.level.gain.setTargetAtTime(gain, at, 0.006);
    this.level.gain.setTargetAtTime(0, at + seconds, 0.012);
  }

  stop(fade = 0.1): void {
    const { now } = this.mixer;
    ease(this.level.gain, 0, now, fade / 3);
    this.source.stop(now + fade * 1.5);
    this.source.addEventListener('ended', () => this.level.disconnect(), { once: true });
  }
}

/** A place that sound comes from. Distance takes the edge off it, hills muffle it, and the valley answers. */
export class Spot {
  readonly input: GainNode;
  private readonly mixer: Mixer;
  private readonly air: BiquadFilterNode;
  private readonly panner: PannerNode;
  private readonly wet: GainNode;
  private readonly near: number;
  private readonly wetness: number;

  /** `near` is the distance in metres within which it is no louder than on its own. */
  constructor(mixer: Mixer, bus: AudioNode, near: number, wetness = 0.4) {
    const { context } = mixer;
    this.mixer = mixer;
    this.near = near;
    this.wetness = wetness;
    this.input = new GainNode(context);
    this.air = new BiquadFilterNode(context, { type: 'lowpass', frequency: 18000, Q: 0.2 });
    this.panner = new PannerNode(context, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: near, rolloffFactor: 1, maxDistance: 2000 });
    this.wet = new GainNode(context, { gain: 0 });
    this.input.connect(this.air).connect(this.panner).connect(bus);
    this.air.connect(this.wet).connect(mixer.echo);
  }

  /** `hidden` runs from 0 in plain sight to 1 behind a hill. Returns the distance in metres. */
  move(p: Vec3, hidden = 0, jump = false): number {
    const { now, ears, base } = this.mixer;
    const distance = Math.hypot(p.x - ears.x, p.y - ears.y, p.z - ears.z);
    const set = (param: AudioParam, value: number): void => { if (jump) param.setValueAtTime(value, now); else ease(param, value, now, 0.025); };
    set(this.panner.positionX, p.x + base.x);
    set(this.panner.positionY, p.y);
    set(this.panner.positionZ, p.z + base.z);
    // Air soaks up high notes. Going round a hill costs far more of them.
    set(this.air.frequency, Math.max(260, (19000 / (1 + distance / 55)) * 0.07 ** clamp01(hidden)));
    // The echo fades with distance too, but much more slowly than the sound itself.
    set(this.wet.gain, this.wetness * (this.near / Math.max(this.near, distance)) ** 0.75 * (1 - 0.4 * hidden));
    return distance;
  }

  dispose(): void {
    for (const node of [this.input, this.air, this.panner, this.wet]) node.disconnect();
  }
}
