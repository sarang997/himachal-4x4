import { sanitizeInput, TRUCK_STATE_SIZE, type Bumper, type ControlInput, type TruckState } from '@switchback/sim';
import type { TowState } from './towing.ts';

/** One tick of input for a given server tick. */
export interface InputFrame extends ControlInput {
  /** Puts the truck back at its last safe pose before the tick runs. */
  recover: boolean;
}

export const MAX_INPUT_FRAMES = 48;
const FRAME_BYTES = 4;
const INPUT_HEADER = 5;

function writeFrame(view: DataView, at: number, f: Readonly<InputFrame>): void {
  const c = sanitizeInput(f);
  view.setUint8(at, Math.round(c.throttle * 255));
  view.setUint8(at + 1, Math.round(c.brake * 255));
  view.setInt8(at + 2, Math.round(c.steer * 127));
  view.setUint8(at + 3, (c.handbrake ? 1 : 0) | (c.lowRange ? 2 : 0) | (f.recover ? 4 : 0));
}

function readFrame(view: DataView, at: number): InputFrame {
  const flags = view.getUint8(at + 3);
  return {
    throttle: view.getUint8(at) / 255,
    brake: view.getUint8(at + 1) / 255,
    steer: Math.max(-1, view.getInt8(at + 2) / 127),
    handbrake: (flags & 1) !== 0,
    lowRange: (flags & 2) !== 0,
    recover: (flags & 4) !== 0,
  };
}

const scratch = new DataView(new ArrayBuffer(FRAME_BYTES));

/** Rounds an input exactly as the network does, so both sides simulate the same numbers. */
export function quantize(f: Readonly<InputFrame>): InputFrame {
  writeFrame(scratch, 0, f);
  return readFrame(scratch, 0);
}

export function encodeInputs(firstTick: number, frames: readonly Readonly<InputFrame>[]): Uint8Array {
  const out = new Uint8Array(INPUT_HEADER + frames.length * FRAME_BYTES);
  const view = new DataView(out.buffer);
  view.setUint32(0, firstTick, true);
  view.setUint8(4, frames.length);
  frames.forEach((f, i) => writeFrame(view, INPUT_HEADER + i * FRAME_BYTES, f));
  return out;
}

/** Returns null for anything that is not a well-formed input message. */
export function decodeInputs(bytes: unknown): { firstTick: number; frames: InputFrame[] } | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < INPUT_HEADER) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint8(4);
  if (count === 0 || count > MAX_INPUT_FRAMES || bytes.length !== INPUT_HEADER + count * FRAME_BYTES) return null;
  return {
    firstTick: view.getUint32(0, true),
    frames: Array.from({ length: count }, (_, i) => readFrame(view, INPUT_HEADER + i * FRAME_BYTES)),
  };
}

export interface TruckSnapshot {
  slot: number;
  connected: boolean;
  /** Ticks between the newest input received and the snapshot. Negative means inputs arrive late. */
  margin: number;
  /** Tick of the last input that arrived in time. */
  lastInput: number;
  input: InputFrame;
  state: TruckState;
}

export interface BarrelSnapshot {
  index: number;
  /** Position, rotation, linear and angular velocity. */
  state: Float32Array;
}

export interface Snapshot {
  tick: number;
  trucks: TruckSnapshot[];
  barrels: BarrelSnapshot[];
  tow: TowState | null;
}

export const BARREL_STATE_SIZE = 13;
const SNAPSHOT_HEADER = 6;
const TRUCK_HEADER = 7;
const TRUCK_BYTES = TRUCK_HEADER + FRAME_BYTES + TRUCK_STATE_SIZE * 4;
const BARREL_BYTES = 1 + BARREL_STATE_SIZE * 4;
/** Slots and bumpers, then cable length and tension. A lone byte says that there is no tow. */
const TOW_BYTES = 12;

export function encodeSnapshot(s: Readonly<Snapshot>): Uint8Array {
  const out = new Uint8Array(SNAPSHOT_HEADER + s.trucks.length * TRUCK_BYTES + s.barrels.length * BARREL_BYTES + (s.tow ? TOW_BYTES : 1));
  const view = new DataView(out.buffer);
  view.setUint32(0, s.tick, true);
  view.setUint8(4, s.trucks.length);
  view.setUint8(5, s.barrels.length);
  let at = SNAPSHOT_HEADER;
  for (const t of s.trucks) {
    view.setUint8(at, t.slot | (t.connected ? 0x80 : 0));
    view.setInt16(at + 1, Math.max(-32768, Math.min(32767, t.margin)), true);
    view.setUint32(at + 3, t.lastInput, true);
    writeFrame(view, at + TRUCK_HEADER, t.input);
    at += TRUCK_HEADER + FRAME_BYTES;
    for (let i = 0; i < TRUCK_STATE_SIZE; i++, at += 4) view.setFloat32(at, t.state[i]!, true);
  }
  for (const b of s.barrels) {
    view.setUint8(at++, b.index);
    for (let i = 0; i < BARREL_STATE_SIZE; i++, at += 4) view.setFloat32(at, b.state[i]!, true);
  }
  if (s.tow) {
    view.setUint8(at, s.tow.attached ? 2 : 1);
    view.setUint8(at + 1, s.tow.towed);
    view.setUint8(at + 2, s.tow.puller);
    view.setUint8(at + 3, s.tow.ends[0] | (s.tow.ends[1] << 1));
    view.setFloat32(at + 4, s.tow.length, true);
    view.setFloat32(at + 8, s.tow.tension, true);
  }
  return out;
}

export function decodeSnapshot(bytes: unknown): Snapshot | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < SNAPSHOT_HEADER) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trucks = view.getUint8(4);
  const barrels = view.getUint8(5);
  const towAt = SNAPSHOT_HEADER + trucks * TRUCK_BYTES + barrels * BARREL_BYTES;
  if (bytes.length <= towAt) return null;
  const towKind = view.getUint8(towAt);
  if (towKind > 2 || bytes.length !== towAt + (towKind === 0 ? 1 : TOW_BYTES)) return null;
  let at = SNAPSHOT_HEADER;
  const floats = (n: number): Float32Array => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++, at += 4) a[i] = view.getFloat32(at, true);
    return a;
  };
  return {
    tick: view.getUint32(0, true),
    trucks: Array.from({ length: trucks }, () => {
      const head = view.getUint8(at);
      const margin = view.getInt16(at + 1, true);
      const lastInput = view.getUint32(at + 3, true);
      const input = readFrame(view, at + TRUCK_HEADER);
      at += TRUCK_HEADER + FRAME_BYTES;
      return { slot: head & 0x7f, connected: (head & 0x80) !== 0, margin, lastInput, input, state: floats(TRUCK_STATE_SIZE) };
    }),
    barrels: Array.from({ length: barrels }, () => {
      const index = view.getUint8(at++);
      return { index, state: floats(BARREL_STATE_SIZE) };
    }),
    tow: towKind === 0 ? null : {
      attached: towKind === 2, towed: view.getUint8(towAt + 1), puller: view.getUint8(towAt + 2),
      ends: [(view.getUint8(towAt + 3) & 1) as Bumper, ((view.getUint8(towAt + 3) >> 1) & 1) as Bumper],
      length: view.getFloat32(towAt + 4, true), tension: view.getFloat32(towAt + 8, true),
    },
  };
}
