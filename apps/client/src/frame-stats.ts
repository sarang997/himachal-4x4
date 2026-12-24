const WINDOW = 240;

/** Rolling frame-interval statistics. */
export class FrameStats {
  private readonly samples = new Float64Array(WINDOW);
  private count = 0;
  /** Frames longer than 50 ms since start or the last resume. */
  stalls = 0;

  add(ms: number): void {
    this.samples[this.count++ % WINDOW] = ms;
    if (ms > 50) this.stalls++;
  }

  summary(): { mean: number; p95: number } {
    const n = Math.min(this.count, WINDOW);
    if (n === 0) return { mean: 0, p95: 0 };
    const sorted = this.samples.slice(0, n).sort();
    let sum = 0;
    for (const v of sorted) sum += v;
    return { mean: sum / n, p95: sorted[Math.ceil(n * 0.95) - 1]! };
  }
}
