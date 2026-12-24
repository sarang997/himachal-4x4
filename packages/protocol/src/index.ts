export * from './actions.ts';
export * from './room.ts';
export * from './version.ts';

export const TICK_RATE = 60;

export interface HealthReport {
  readonly status: 'ok' | 'degraded';
  readonly protocol: number;
  readonly mapId: string;
  readonly mapVersion: number;
  readonly tick: number;
  readonly uptimeSeconds: number;
  /** Ticks currently owed to wall-clock time. */
  readonly backlogTicks: number;
  /** Ticks abandoned because the server could not catch up. */
  readonly droppedTicks: number;
  readonly stepMs: { readonly p50: number; readonly p95: number; readonly p99: number };
  readonly rooms: number;
  readonly drivers: number;
  /** Snapshots withheld because a driver's connection was backed up. */
  readonly skippedSnapshots: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Validates an untrusted health payload. Returns null when any field is missing or malformed. */
export function parseHealthReport(value: unknown): HealthReport | null {
  if (!isRecord(value) || !isRecord(value.stepMs)) return null;
  const { status, protocol, mapId, mapVersion, tick, uptimeSeconds, backlogTicks, droppedTicks, stepMs, rooms, drivers, skippedSnapshots } = value;
  if (status !== 'ok' && status !== 'degraded') return null;
  if (typeof mapId !== 'string' || mapId.length > 64) return null;
  if (!isCount(protocol) || !isCount(mapVersion) || !isCount(tick) || !isCount(uptimeSeconds)) return null;
  if (!isCount(backlogTicks) || !isCount(droppedTicks)) return null;
  if (!isCount(rooms) || !isCount(drivers) || !isCount(skippedSnapshots)) return null;
  const { p50, p95, p99 } = stepMs;
  if (!isCount(p50) || !isCount(p95) || !isCount(p99)) return null;
  return { status, protocol, mapId, mapVersion, tick, uptimeSeconds, backlogTicks, droppedTicks, stepMs: { p50, p95, p99 }, rooms, drivers, skippedSnapshots };
}
