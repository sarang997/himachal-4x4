import { parseHealthReport, PROTOCOL_VERSION, type HealthReport } from '@switchback/protocol';
import type { Drive } from '@switchback/netcode';
import { TUNING, X, type Truck } from '@switchback/sim';
import { SURFACES } from '@switchback/world';
import type { FrameStats } from '../frame-stats.ts';
import type { RendererHandle } from '../render/renderer.ts';
import type { TerrainReport } from '../valley/terrain-streamer.ts';

export interface NetReport {
  /** Milliseconds, measured by a ping each second. */
  roundTrip: number;
  /** Seconds since the newest snapshot arrived. */
  snapshotAge: number;
  /** Bytes waiting in the browser's socket. */
  queuedBytes: number;
  /** 95th percentile distance between prediction and server, in metres. */
  correction: number;
  eventCorrection: number;
  late: number;
  snapshots: number;
  margin: number;
}

const REFRESH_SECONDS = 0.2;
const HEALTH_SECONDS = 2;
const WHEEL_NAMES = ['Front left', 'Front right', 'Rear left', 'Rear right'];

/** F3 overlay. Hidden overlays cost nothing beyond a visibility check. */
export class Diagnostics {
  private readonly panel: HTMLElement;
  private readonly fields = new Map<string, HTMLElement>();
  private readonly wheelRows: HTMLElement[];
  private readonly gfx: RendererHandle;
  private sinceRefresh = REFRESH_SECONDS;
  private sinceHealth = HEALTH_SECONDS;
  private ticksAtRefresh = 0;
  private server = 'checking';

  constructor(root: HTMLElement, gfx: RendererHandle) {
    this.gfx = gfx;
    this.panel = document.createElement('section');
    this.panel.className = 'diagnostics';
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Diagnostics');
    const rows: [string, string][] = [
      ['backend', 'Backend'], ['resolution', 'Resolution'], ['frame', 'Frame interval'], ['stalls', 'Frames over 50 ms'],
      ['steps', 'Physics steps'], ['tick', 'Tick'], ['dropped', 'Dropped time'], ['draws', 'Draw calls'], ['terrain', 'Terrain'], ['server', 'Server'],
      ['trucks', 'Trucks'], ['view', 'View'], ['ping', 'Round trip'], ['age', 'Snapshot age'], ['queue', 'Queued to send'], ['correction', 'Correction p95'], ['late', 'Late inputs'],
    ];
    this.panel.innerHTML = `
      <table>${rows.map(([id, label]) => `<tr><th>${label}</th><td data-diag="${id}"></td></tr>`).join('')}</table>
      <table class="wheels"><thead><tr><th>Wheel</th><th>Contact</th><th>Travel</th><th>Load</th><th>Slip</th></tr></thead>
      <tbody>${WHEEL_NAMES.map((n) => `<tr><th>${n}</th><td></td><td><meter min="0" max="${TUNING.suspension.travel}"></meter><span></span></td><td></td><td></td></tr>`).join('')}</tbody></table>`;
    for (const el of this.panel.querySelectorAll<HTMLElement>('[data-diag]')) this.fields.set(el.dataset.diag!, el);
    this.wheelRows = [...this.panel.querySelectorAll<HTMLElement>('tbody tr')].filter((r) => r.closest('.wheels'));
    root.append(this.panel);
  }

  toggle(): void {
    this.panel.hidden = !this.panel.hidden;
    this.sinceRefresh = REFRESH_SECONDS;
    this.sinceHealth = HEALTH_SECONDS;
  }

  update(dt: number, frames: FrameStats, drive: Drive, truck: Truck, view: { yaw: number; distance: number }, terrain: TerrainReport | null, net: (() => NetReport) | null): void {
    if (this.panel.hidden) return;
    this.sinceRefresh += dt;
    this.sinceHealth += dt;
    if (this.sinceHealth >= HEALTH_SECONDS) {
      this.sinceHealth = 0;
      void this.pollServer();
    }
    if (this.sinceRefresh < REFRESH_SECONDS) return;

    const { clock } = drive;
    const { mean, p95 } = frames.summary();
    const { renderer, backend, forced } = this.gfx;
    const rate = (clock.tick - this.ticksAtRefresh) / this.sinceRefresh;
    this.set('backend', forced ? `${backend} (forced)` : backend);
    this.set('resolution', `${renderer.domElement.width} × ${renderer.domElement.height}`);
    this.set('frame', `${mean.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`);
    this.set('stalls', String(frames.stalls));
    this.set('steps', this.ticksAtRefresh === 0 ? 'measuring' : `${rate.toFixed(0)} per second`);
    this.set('tick', String(clock.tick));
    this.set('dropped', `${clock.droppedSeconds.toFixed(2)} s`);
    this.set('draws', `${renderer.info.render.drawCalls}, ${(renderer.info.render.triangles / 1000).toFixed(0)}k triangles`);
    this.set('server', this.server);
    const trucks = [...drive.actors.values()].sort((a, b) => a.slot - b.slot).map(({ slot, state }) => (
      `${slot + 1}: ${state[0]!.toFixed(1)}, ${state[2]!.toFixed(1)} gate ${state[X.checkpoint]! + 1}`));
    this.set('trucks', trucks.join('\n'));
    this.set('view', `${((view.yaw * 180) / Math.PI).toFixed(0)}° from ahead, ${view.distance.toFixed(1)} m back`);
    this.set('terrain', terrain ? `${terrain.shown.join(' / ')} tiles at 1 / 2 / 4 m, ${terrain.loaded} loaded, ${terrain.pending} pending` : 'whole map');
    const n = net?.();
    this.set('ping', n ? `${n.roundTrip.toFixed(0)} ms` : 'solo practice');
    this.set('age', n ? `${(n.snapshotAge * 1000).toFixed(0)} ms` : '');
    this.set('queue', n ? `${n.queuedBytes} bytes` : '');
    this.set('correction', n ? `${n.correction.toFixed(3)} m, ${n.eventCorrection.toFixed(3)} m near others` : '');
    this.set('late', n ? `${n.late} of ${n.snapshots} snapshots, margin ${n.margin} ticks` : '');

    truck.wheels.forEach((w, i) => {
      const [, contact, travel, load, slip] = this.wheelRows[i]!.children;
      const compression = TUNING.suspension.droopLength - w.suspensionLength;
      contact!.textContent = w.contact ? SURFACES[w.surface].name : 'airborne';
      travel!.querySelector('meter')!.value = compression;
      travel!.querySelector('span')!.textContent = `${(compression * 100).toFixed(0)} cm`;
      load!.textContent = `${(w.load / 1000).toFixed(1)} kN`;
      // 1 is the peak of the grip curve. Beyond it the tyre is sliding.
      slip!.textContent = w.slip.toFixed(2);
    });
    this.sinceRefresh = 0;
    this.ticksAtRefresh = clock.tick;
  }

  private set(id: string, text: string): void {
    this.fields.get(id)!.textContent = text;
  }

  private async pollServer(): Promise<void> {
    try {
      const response = await fetch('/health', { signal: AbortSignal.timeout(1500) });
      const report = parseHealthReport(await response.json());
      this.server = report ? describe(report) : 'unexpected reply';
    } catch {
      this.server = 'offline (solo practice still works)';
    }
  }
}

function describe(r: HealthReport): string {
  if (r.protocol !== PROTOCOL_VERSION) return `protocol ${r.protocol}, client needs ${PROTOCOL_VERSION}`;
  return `${r.status}, step p95 ${r.stepMs.p95.toFixed(2)} ms, backlog ${r.backlogTicks}, dropped ${r.droppedTicks}, ${r.drivers} drivers in ${r.rooms} rooms`;
}
