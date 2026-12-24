import { SoloDrive } from '@switchback/netcode';
import { parseInvite, type RosterEntry } from '@switchback/protocol';
import type { Game } from './game.ts';
import { JoinError, Session, type SessionEvents } from './net/session.ts';
import { TRUCK_COLOURS } from './render/palette.ts';
import type { NetReport } from './ui/diagnostics.ts';
import { Lobby } from './ui/lobby.ts';
import { describeNotice } from './ui/tow-prompt.ts';

const RECENT = 200;

const p95 = (values: readonly number[]): number => {
  const s = values.slice(-RECENT).sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(s.length * 0.95) - 1)] ?? 0;
};

/** Moves the game between solo practice and shared drives. */
export class Multiplayer {
  private readonly game: Game;
  private readonly lobby: Lobby;
  private session: Session | null = null;
  private roster: readonly RosterEntry[] = [];

  constructor(game: Game, ui: HTMLElement) {
    this.game = game;
    const invited = location.hash.startsWith('#join=');
    this.lobby = new Lobby(ui, invited, TRUCK_COLOURS, {
      create: (callsign) => void this.enter(() => Session.create(game.map, callsign, this.events)),
      join: (callsign) => void this.enter(() => Session.join(game.map, location.hash, callsign, this.events)),
      leave: () => this.leave(),
    });
    game.onDriveOff = () => this.lobby.dismiss();
    game.onDrawn = () => { if (this.session) this.lobby.setProgress(this.session.drive.expedition, game.map.checkpoints.length); };
    game.onNotice = (notice) => this.lobby.say(describeNotice(notice, game.drive.slot, game.names));
    game.onHint = (text) => this.lobby.say(text);
    if (invited && !parseInvite(location.hash)) this.lobby.refused('invite');
    // Following a different invite in the same tab starts over with that one.
    window.addEventListener('hashchange', () => {
      if (location.hash.startsWith('#join=') && location.hash !== this.session?.invite) location.reload();
    });
  }

  /** Returns to the seat held for this tab, if it was reloaded during a drive. */
  async resume(): Promise<void> {
    const session = await Session.resume(this.game.map, location.hash, this.events);
    if (session) this.begin(session);
  }

  private readonly events: SessionEvents = {
    onRoster: (roster) => this.setRoster(roster),
    onDrop: () => this.lobby.reconnecting(),
    onResume: () => {
      this.lobby.connected();
      this.lobby.say('Back in the drive');
    },
    onEnd: () => this.goSolo('The connection was lost, so you are back in solo practice'),
  };

  private async enter(open: () => Promise<Session>): Promise<void> {
    if (this.session) return;
    try {
      this.begin(await open());
    } catch (error) {
      if (!(error instanceof JoinError)) console.error(error);
      this.lobby.refused(error instanceof JoinError ? error.reason : 'offline');
    }
  }

  private begin(session: Session): void {
    this.session = session;
    this.roster = [];
    // The fragment never reaches a server, and lets a reload find its way back.
    history.replaceState(null, '', session.invite);
    this.game.netReport = () => report(session);
    this.game.setDrive(session.drive);
    this.lobby.enter(session.invite);
  }

  private leave(): void {
    const { session } = this;
    this.goSolo('You left the drive');
    session?.leave();
  }

  private goSolo(message: string): void {
    if (!this.session) return;
    this.session = null;
    this.game.netReport = null;
    this.game.names = new Map();
    this.game.setDrive(new SoloDrive(this.game.map, this.game.map.spawns[1]));
    history.replaceState(null, '', location.pathname + location.search);
    this.lobby.exit(message);
  }

  private setRoster(roster: readonly RosterEntry[]): void {
    const { session } = this;
    if (!session) return;
    const known = new Set(this.roster.map((r) => r.slot));
    const now = new Set(roster.map((r) => r.slot));
    if (known.size > 0) {
      for (const r of roster) if (!known.has(r.slot)) this.lobby.say(`${r.callsign} joined`);
      for (const r of this.roster) if (!now.has(r.slot)) this.lobby.say(`${r.callsign} left`);
    }
    this.roster = roster;
    this.game.names = new Map(roster.map((r) => [r.slot, r.callsign]));
    this.lobby.setRoster(roster, session.drive.slot);
  }
}

function report(session: Session): NetReport {
  const { stats, staleness } = session.drive;
  return {
    roundTrip: session.roundTrip, snapshotAge: staleness, queuedBytes: session.queuedBytes, correction: p95(stats.corrections),
    eventCorrection: p95(stats.eventCorrections), late: stats.late, snapshots: stats.snapshots, margin: stats.margin,
  };
}
