import type { JourneyDrive } from '@switchback/netcode';
import { ROAD_STEP, type PlaceData } from '@switchback/world';
import { advice, distance, lasting, REACH, type Guide } from './map/way.ts';

/** Seconds between readings. */
const EVERY = 0.4;

const clock = (hour: number): string => {
  const minutes = Math.floor(hour * 60) % (24 * 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
};

/** Says where on the journey the truck is: the next place in real kilometres, the real altitude, the hour and how warm it is. */
export class TripLine {
  private readonly drive: JourneyDrive;
  /** Places along every road, in the order of its samples. */
  private readonly along: readonly PlaceData[][];
  /** Shows the way to a destination, if one was chosen on the map. */
  guide: Guide | null = null;
  private text = '';
  private due = -1;

  constructor(drive: JourneyDrive) {
    this.drive = drive;
    const { data, roads } = drive.net.land;
    this.along = roads.map((_, road) => data.places.filter((p) => p.road === road).sort((a, b) => a.sample - b.sample));
  }

  read(now: number): string {
    if (now >= this.due || now < this.due - EVERY) {
      this.due = now + EVERY;
      const { weather } = this.drive;
      const altitude = Math.round(weather.altitude / 10) * 10;
      const rest = [`${altitude.toLocaleString('en')} m`, clock(weather.hour), `${Math.round(weather.now.warmth)} °C`];
      const { guide } = this;
      const left = guide?.left;
      if (guide?.destination) this.text = `${advice(guide)}\n${[left ? `${guide.destination.name} ${distance(left.km)}, ${lasting(left.seconds)}` : '', ...rest].filter(Boolean).join('   ')}`;
      else this.text = [this.place(), ...rest].filter(Boolean).join('   ');
    }
    return this.text;
  }

  /** The place that the truck is in, or the next one on this road. */
  private place(): string {
    const { net, roaming, truck } = this.drive;
    const p = truck.body.translation();
    const here = roaming.toWorld(p);
    const on = net.nearest(here.x, here.z, 60, p.y);
    if (!on) return '';
    const places = this.along[on.road]!;
    const at = on.s / ROAD_STEP;
    // A town belongs to one road, but other roads start in the middle of it.
    const inside = places.find((q) => Math.abs(q.sample - at) * ROAD_STEP < REACH[q.kind]) ?? net.land.data.places.find((q) => Math.hypot(q.x - here.x, q.z - here.z) < REACH[q.kind]);
    if (inside) return inside.name;
    const line = net.land.roads[on.road]!;
    const i = Math.min(line.count - 1, Math.round(at));
    const q = truck.body.rotation();
    const ahead = 2 * (q.x * q.z + q.w * q.y) * line.hx[i]! + (1 - 2 * (q.x * q.x + q.y * q.y)) * line.hz[i]! >= 0;
    const next = ahead ? places.find((r) => r.sample > at) : places.findLast((r) => r.sample < at);
    const say = (name: string, km: number): string => `${name} ${Math.max(1, Math.round(km))} km`;
    if (next) return say(next.name, Math.abs(line.km[next.sample]! - line.km[i]!));
    // Past the last place on this road, whatever lies nearest to the junction at its end.
    const join = ahead ? line.end : line.start;
    if (!join) return '';
    const { km } = net.land.roads[join[0]]!;
    const from = Math.abs(line.km[ahead ? line.count - 1 : 0]! - line.km[i]!);
    const far = (r: PlaceData): number => Math.abs(km[r.sample]! - km[join[1]]!);
    const nearest = this.along[join[0]]!.reduce<PlaceData | null>((best, r) => (best && far(best) <= far(r) ? best : r), null);
    return nearest ? say(nearest.name, from + far(nearest)) : '';
  }
}
