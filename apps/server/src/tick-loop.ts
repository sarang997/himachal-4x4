import { performance } from 'node:perf_hooks';

const SAMPLE_COUNT = 1200;

export interface TickStats {
  tick: number;
  backlogTicks: number;
  droppedTicks: number;
  stepMs: { p50: number; p95: number; p99: number };
}

/** Nearest-rank percentile of an ascending array. */
export function percentile(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
}

/** Drives a fixed-rate simulation from wall-clock time and reports how far behind it falls. */
export class TickLoop {
  private readonly rate: number;
  private readonly step: () => void;
  private readonly now: () => number;
  private readonly maxBurst: number;
  private readonly samples = new Float64Array(SAMPLE_COUNT);
  private sampled = 0;
  private origin = 0;
  private timer: NodeJS.Timeout | null = null;
  private tick = 0;
  private dropped = 0;

  constructor(rate: number, step: () => void, options: { now?: () => number; maxBurst?: number } = {}) {
    this.rate = rate;
    this.step = step;
    this.now = options.now ?? (() => performance.now());
    this.maxBurst = options.maxBurst ?? 15;
    this.origin = this.now();
  }

  start(): void {
    if (this.timer) return;
    this.origin = this.now() - ((this.tick + this.dropped) * 1000) / this.rate;
    // Schedule from absolute time so that timer jitter never accumulates.
    const run = (): void => {
      this.pump();
      const next = this.origin + ((this.tick + this.dropped + 1) * 1000) / this.rate;
      this.timer = setTimeout(run, Math.max(0, next - this.now()));
    };
    this.timer = setTimeout(run, 0);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Runs the ticks owed to wall-clock time, abandoning any beyond the burst limit. */
  pump(): void {
    let owed = this.backlog();
    if (owed > this.maxBurst) {
      this.dropped += owed - this.maxBurst;
      owed = this.maxBurst;
    }
    for (let i = 0; i < owed; i++) {
      const before = this.now();
      this.step();
      this.samples[this.sampled++ % SAMPLE_COUNT] = this.now() - before;
      this.tick++;
    }
  }

  stats(): TickStats {
    const sorted = this.samples.slice(0, Math.min(this.sampled, SAMPLE_COUNT)).sort();
    return {
      tick: this.tick,
      backlogTicks: this.backlog(),
      droppedTicks: this.dropped,
      stepMs: { p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), p99: percentile(sorted, 0.99) },
    };
  }

  private backlog(): number {
    const due = Math.floor(((this.now() - this.origin) * this.rate) / 1000 + 1e-6);
    return Math.max(0, due - this.tick - this.dropped);
  }
}
