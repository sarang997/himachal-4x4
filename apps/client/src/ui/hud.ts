import type { ExpeditionState } from '@switchback/netcode';
import type { Truck } from '@switchback/sim';
import type { GameMap } from '@switchback/world';
import { formatTime, plural } from './expedition-panel.ts';

const STUCK_SECONDS = 2.5;
const REDLINE = 4400;

/** Speed, gear, revs and range, the next gate, and a recovery hint. */
export class Hud {
  private readonly map: GameMap;
  private readonly speed: HTMLElement;
  private readonly gear: HTMLElement;
  private readonly range: HTMLElement;
  private readonly revs: HTMLElement;
  private readonly gate: HTMLElement;
  private readonly recovery: HTMLElement;
  private readonly bar: HTMLElement;
  private trouble = 0;

  constructor(root: HTMLElement, map: GameMap) {
    this.map = map;
    root.insertAdjacentHTML('beforeend', `
      <p class="gate" data-hud="gate"></p>
      <section class="cluster" aria-label="Instruments">
        <div class="speed"><output data-hud="speed">0</output><span>km/h</span></div>
        <div class="revs" aria-hidden="true"><span data-hud="revs"></span></div>
        <div class="drivetrain"><b data-hud="gear">D1</b><i data-hud="range">High range</i></div>
      </section>
      <div class="hints"><div class="recovery" data-hud="recovery" hidden><p>Hold <kbd>R</kbd> to recover</p><div><span></span></div></div></div>`);
    const get = (name: string): HTMLElement => root.querySelector<HTMLElement>(`[data-hud="${name}"]`)!;
    this.speed = get('speed');
    this.gear = get('gear');
    this.range = get('range');
    this.revs = get('revs');
    this.gate = get('gate');
    this.recovery = get('recovery');
    this.bar = this.recovery.querySelector('span')!;
  }

  /** `trip` says where on a journey the truck is, if it is on one. */
  update(truck: Truck, run: Run, lowRequested: boolean, recoverProgress: number, dt: number, trip = ''): void {
    const v = truck.body.linvel();
    const kmh = Math.round(Math.hypot(v.x, v.z) * 3.6);
    set(this.speed, String(kmh));
    set(this.gear, truck.currentGear === 1 ? `D${truck.gearIndex}` : 'R');
    this.revs.style.transform = `scaleX(${Math.min(1, truck.rpm / REDLINE).toFixed(3)})`;

    // The transfer case only changes at low speed, so say what it is waiting for.
    const waiting = lowRequested !== truck.isLowRange;
    set(this.range, waiting ? `Slow down for ${lowRequested ? 'low' : 'high'} range` : truck.isLowRange ? 'Low range' : 'High range');
    this.range.classList.toggle('low', truck.isLowRange && !waiting);
    this.range.classList.toggle('waiting', waiting);

    const line = [this.runLine(run), this.nextGate(truck), trip].filter(Boolean).join('   ');
    set(this.gate, line);
    this.gate.hidden = line === '';

    const tipped = truck.uprightness < 0.35;
    const spinning = kmh < 2 && truck.wheels.some((w) => w.contact && Math.abs(w.slideSpeed) > 2);
    this.trouble = tipped || spinning ? this.trouble + dt : 0;
    this.recovery.hidden = recoverProgress === 0 && this.trouble < STUCK_SECONDS;
    this.bar.style.transform = `scaleX(${recoverProgress})`;
  }

  private nextGate(truck: Truck): string {
    const { checkpoints } = this.map;
    const { checkpoint, laps } = truck.progress;
    const next = checkpoints[checkpoint];
    if (!next) return this.map.roaming ? '' : 'Top of the trail';
    const p = truck.body.translation();
    const metres = Math.round(Math.hypot(p.x - next.x, p.z - next.z) / 5) * 5;
    if (next.name) return `${next.name} in ${metres} m`;
    return `${laps > 0 ? `Lap ${laps + 1}, gate` : 'Gate'} ${checkpoint + 1} of ${checkpoints.length} in ${metres} m`;
  }

  /** Elapsed time and recoveries, for drivers in the run and for those helping them. */
  private runLine({ state, slot, tick }: Run): string {
    if (state.phase !== 'running') return '';
    const own = state.roster.find((d) => d.slot === slot);
    const time = formatTime(own?.finish ?? tick - state.start);
    const recoveries = state.roster.reduce((n, d) => n + d.recoveries, 0);
    return recoveries === 0 ? time : `${time}   ${plural(recoveries, 'recovery', 'recoveries')}`;
  }
}

/** What the instruments need to know about the timed run. */
export interface Run {
  readonly state: ExpeditionState;
  readonly slot: number;
  readonly tick: number;
}

function set(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
