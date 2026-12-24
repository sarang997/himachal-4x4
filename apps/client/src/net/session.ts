import { Client, CloseCode, type Room } from '@colyseus/sdk';
import {
  createFingerprint, formatInvite, MESSAGE, parseInvite, RECONNECT_SECONDS, RefusalCode, ROOM_NAME, type ActionBody, type JoinOptions, type RosterEntry, type Welcome,
} from '@switchback/protocol';
import { OnlineDrive, type ExpeditionState, type TowNotice } from '@switchback/netcode';
import { tuningHash } from '@switchback/sim';
import { terrainChecksum, type GameMap } from '@switchback/world';

export type JoinFailure = 'full' | 'ended' | 'invite' | 'version' | 'busy' | 'offline';

export class JoinError extends Error {
  readonly reason: JoinFailure;

  constructor(reason: JoinFailure) {
    super(reason);
    this.reason = reason;
  }
}

export interface SessionEvents {
  onRoster(roster: readonly RosterEntry[]): void;
  onDrop(): void;
  onResume(): void;
  /** The room is gone for good, other than by `leave()`. */
  onEnd(): void;
}

const START_TIMEOUT_MS = 8000;
const PING_MS = 1000;
const RESUME_KEY = 'switchback.resume';

/** The dev server forwards this prefix to the game server. Production serves both from one origin. */
const endpoint = (): string => location.origin + (import.meta.env.DEV ? '/net' : '');

function failure(error: unknown): JoinError {
  if (error instanceof JoinError) return error;
  const { code, message = '' } = (error ?? {}) as { code?: number; message?: string };
  if (code === RefusalCode.Incompatible) return new JoinError('version');
  if (code === RefusalCode.BadInvite) return new JoinError('invite');
  if (code === RefusalCode.Busy) return new JoinError('busy');
  if (code === RefusalCode.Full || /is locked|already full/.test(message)) return new JoinError('full');
  // An expired seat reservation is a slow connection, not an empty drive, so it falls through to a retry.
  if (/not found|disposed/.test(message)) return new JoinError('ended');
  return new JoinError('offline');
}

function createKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_');
}

/** A seat in a shared drive. */
export class Session {
  readonly drive: OnlineDrive;
  /** The `#join=` fragment that lets others in. */
  readonly invite: string;
  roundTrip = 0;
  private readonly room: Room;
  private readonly timer: ReturnType<typeof setInterval>;

  static async create(map: GameMap, callsign: string, events: SessionEvents): Promise<Session> {
    const key = createKey();
    return Session.open(map, events, key, (client) => client.create(ROOM_NAME, options(map, key, callsign)));
  }

  static async join(map: GameMap, hash: string, callsign: string, events: SessionEvents): Promise<Session> {
    const invite = parseInvite(hash);
    if (!invite) throw new JoinError('invite');
    return Session.open(map, events, invite.key, (client) => client.joinById(invite.roomId, options(map, invite.key, callsign)));
  }

  /** Takes back the seat held for this tab after a reload. Returns null when there is none. */
  static async resume(map: GameMap, hash: string, events: SessionEvents): Promise<Session | null> {
    const invite = parseInvite(hash);
    const saved = JSON.parse(sessionStorage.getItem(RESUME_KEY) ?? 'null') as { hash: string; token: string } | null;
    sessionStorage.removeItem(RESUME_KEY);
    if (!invite || saved?.hash !== hash) return null;
    try {
      return await Session.open(map, events, invite.key, (client) => client.reconnect(saved.token));
    } catch {
      return null;
    }
  }

  private static async open(map: GameMap, events: SessionEvents, key: string, connect: (client: Client) => Promise<Room>): Promise<Session> {
    let room: Room;
    try {
      room = await connect(new Client(endpoint()));
    } catch (error) {
      throw failure(error);
    }
    // Keep trying for as long as the server holds the seat. Old inputs are worthless by then.
    Object.assign(room.reconnection, {
      minUptime: 0, delay: 200, minDelay: 200, maxDelay: 1200, maxRetries: Math.ceil(RECONNECT_SECONDS / 1.2) + 2, maxEnqueuedMessages: 0,
    });
    let drive: OnlineDrive | null = null;
    let started = false;
    let lastAction = 0;
    const act = (body: ActionBody): void => {
      if (room.connection.isOpen) room.send(MESSAGE.action, { ...body, id: ++lastAction });
    };
    return new Promise((resolve, reject) => {
      const giveUp = setTimeout(() => {
        void room.leave();
        reject(new JoinError('offline'));
      }, START_TIMEOUT_MS);
      const early = (): void => {
        clearTimeout(giveUp);
        reject(new JoinError('offline'));
      };
      room.onLeave.once(early);
      let roster: readonly RosterEntry[] = [];
      room.onMessage(MESSAGE.roster, (list: readonly RosterEntry[]) => {
        roster = list;
        if (started) events.onRoster(list);
      });
      room.onMessage(MESSAGE.welcome, (welcome: Welcome) => {
        lastAction = Math.max(lastAction, welcome.lastAction);
        // A second welcome follows a reconnection, when everything in flight is void.
        if (drive) drive.reset();
        else drive = new OnlineDrive(map, welcome.slot, (bytes) => { if (room.connection.isOpen) room.sendBytes(MESSAGE.input, bytes); }, act);
      });
      room.onMessage(MESSAGE.expedition, (state: ExpeditionState) => { if (drive) drive.expedition = state; });
      room.onMessage(MESSAGE.tow, (notice: TowNotice) => { drive?.notices.push(notice); });
      room.onMessage(MESSAGE.snapshot, (bytes: Uint8Array) => {
        if (!drive) return;
        drive.receive(bytes);
        if (started) return;
        started = true;
        clearTimeout(giveUp);
        room.onLeave.remove(early);
        // The first snapshot seats the truck, so the drive is ready to draw.
        drive.advance(0, () => { throw new Error('No tick is due yet'); });
        const session = new Session(room, drive, formatInvite(room.roomId, key), events);
        resolve(session);
        // Once the caller has taken the session up.
        setTimeout(() => events.onRoster(roster));
      });
    });
  }

  private constructor(room: Room, drive: OnlineDrive, invite: string, events: SessionEvents) {
    this.room = room;
    this.drive = drive;
    this.invite = invite;
    this.remember();
    room.onDrop(() => events.onDrop());
    room.onReconnect(() => {
      this.remember();
      events.onResume();
    });
    room.onLeave((code) => {
      clearInterval(this.timer);
      sessionStorage.removeItem(RESUME_KEY);
      if (code !== CloseCode.CONSENTED) events.onEnd();
    });
    this.timer = setInterval(() => room.ping((ms) => { this.roundTrip = ms; }), PING_MS);
  }

  /** Bytes waiting in this browser to be sent. */
  get queuedBytes(): number {
    const { transport } = this.room.connection as unknown as { transport?: { ws?: { bufferedAmount?: number } } };
    return transport?.ws?.bufferedAmount ?? 0;
  }

  leave(): void {
    void this.room.leave();
  }

  private remember(): void {
    sessionStorage.setItem(RESUME_KEY, JSON.stringify({ hash: this.invite, token: this.room.reconnectionToken }));
  }
}

const options = (map: GameMap, key: string, callsign: string): JoinOptions => ({ ...createFingerprint(map, tuningHash(), terrainChecksum(map)), key, callsign });
