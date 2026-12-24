import { PROTOCOL_VERSION } from './version.ts';

export const ROOM_NAME = 'drive';
export const MAX_DRIVERS = 4;
export const RECONNECT_SECONDS = 15;
export const MAX_CALLSIGN = 16;

/** Message types. Inputs and snapshots are binary, and the rest are plain objects. */
export const MESSAGE = { input: 'i', snapshot: 's', welcome: 'w', roster: 'r', action: 'a', expedition: 'e', tow: 't' } as const;

/** Everything both sides must agree on before sharing a simulation. */
export interface Fingerprint {
  readonly protocol: number;
  readonly mapId: string;
  readonly mapVersion: number;
  readonly seed: number;
  readonly tuning: string;
  /** Checksum of the ground that each side generated for itself. */
  readonly terrain: string;
}

export interface JoinOptions extends Fingerprint {
  /** Random key carried in the invite. Room ids alone do not grant entry. */
  readonly key: string;
  readonly callsign: string;
}

export interface Welcome {
  readonly slot: number;
  readonly tick: number;
  /** Id of the last action taken from this seat. The next one must be higher. */
  readonly lastAction: number;
}

export interface RosterEntry {
  readonly slot: number;
  readonly callsign: string;
  readonly connected: boolean;
}

export const RefusalCode = { Incompatible: 4300, BadInvite: 4301, Full: 4302, Busy: 4303 } as const;

export const createFingerprint = (map: { id: string; version: number; seed: number }, tuning: string, terrain: string): Fingerprint => ({
  protocol: PROTOCOL_VERSION, mapId: map.id, mapVersion: map.version, seed: map.seed, tuning, terrain,
});

export function isCompatible(mine: Fingerprint, theirs: unknown): boolean {
  if (typeof theirs !== 'object' || theirs === null) return false;
  const t = theirs as Record<string, unknown>;
  return (Object.keys(mine) as (keyof Fingerprint)[]).every((k) => t[k] === mine[k]);
}

const KEY = /^[A-Za-z0-9_-]{16,64}$/;
export const isInviteKey = (value: unknown): value is string => typeof value === 'string' && KEY.test(value);

/** Tidies an untrusted callsign. Returns an empty string when nothing usable is left. */
export function cleanCallsign(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.slice(0, 200).normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, MAX_CALLSIGN).trim();
}

/** `#join=ROOM.KEY`. The hash never leaves the browser, so invites stay out of server logs. */
export const formatInvite = (roomId: string, key: string): string => `#join=${roomId}.${key}`;

export function parseInvite(hash: string): { roomId: string; key: string } | null {
  const match = /^#join=([A-Za-z0-9_-]{4,40})\.([A-Za-z0-9_-]+)$/.exec(hash);
  return match && isInviteKey(match[2]) ? { roomId: match[1]!, key: match[2] } : null;
}
