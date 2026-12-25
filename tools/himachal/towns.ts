/** Chooses which real towns, villages and sights the game keeps, and finds the road that serves each. */
import type { PlaceData } from '../../packages/world/src/himachal/pack.ts';
import { toGame } from './geo.ts';
import { Built, CLASSES, type Road } from './network.ts';
import { places } from './osm.ts';
import { ROUTES } from './routes.ts';
import { TRAILS } from './trails.ts';

type Kind = PlaceData['kind'];

const CITIES = ['Delhi', 'Panipat', 'Karnal', 'Ambala', 'Chandigarh', 'Panchkula', 'Zirakpur', 'Shimla'];
/** Stops of the routes that only steer the search and are not places of their own. */
const NOT_PLACES = ['Kashmere Gate', 'Mukarba Chowk', 'Bilaspur bypass', 'Reckong Peo road', 'Pipli'];
const TOWNS = ['Rupnagar', 'Kharar', 'Sundernagar', 'Mandi', 'Kullu', 'Manali', 'Bhuntar', 'Kaza', 'Keylong', 'Kalka', 'Solan', 'Theog', 'Rampur', 'Palampur', 'Baijnath', 'Dharamshala', 'McLeod Ganj', 'Joginder Nagar', 'Reckong Peo', 'Kiratpur Sahib', 'Murthal', 'Narkanda', 'Banjar', 'Manikaran', 'Kasol'];
const PASSES = ['Rohtang La', 'Kunzum La', 'Baralacha La', 'Jalori Pass'];
/** Names that the game spells differently from the map. */
const SAME: Record<string, string> = { 'Sundar Nagar': 'Sundernagar', Ropar: 'Rupnagar', 'McLeodganj': 'McLeod Ganj', 'Key': 'Key Monastery' };

/** Metres kept clear between places, by kind. */
const APART: Record<Kind, number> = { city: 1500, town: 900, village: 620, sight: 250, pass: 250 };

export function choosePlaces(roads: readonly Road[]): PlaceData[] {
  const nearest = (x: number, z: number): { road: number; sample: number; distance: number } => {
    let best = { road: 0, sample: 0, distance: Infinity };
    roads.forEach((r, road) => {
      for (let i = 0; i < r.x.length; i += 2) {
        if (r.built[i] === Built.Tunnel) continue;
        const d = (r.x[i]! - x) ** 2 + (r.z[i]! - z) ** 2;
        if (d < best.distance) best = { road, sample: i, distance: d };
      }
    });
    return { ...best, distance: Math.sqrt(best.distance) };
  };
  const chosen: PlaceData[] = [];
  const fits = (kind: Kind, x: number, z: number): boolean => chosen.every((p) => Math.hypot(p.x - x, p.z - z) > Math.min(APART[p.kind], APART[kind]) * (p.kind === 'sight' || p.kind === 'pass' ? 0.5 : 1));
  const add = (name: string, kind: Kind, x: number, z: number, reach: number): void => {
    if (chosen.some((p) => p.name === name)) return;
    const { road, sample, distance } = nearest(x, z);
    if (distance > reach) return;
    // Everything stands where its road passes, because the roads of the game are fewer than the real ones.
    chosen.push({ name, kind, x: Math.round(roads[road]!.x[sample]!), z: Math.round(roads[road]!.z[sample]!), road, sample });
  };
  for (const route of ROUTES) {
    for (const [name, lat, lon] of route.via) {
      if (NOT_PLACES.includes(name)) continue;
      const p = toGame(lat, lon);
      add(name === 'Key' ? 'Key Monastery' : name, CITIES.includes(name) ? 'city' : PASSES.includes(name) ? 'pass' : TOWNS.includes(name) ? 'town' : name === 'Key' ? 'sight' : 'village', p.x, p.z, 2500);
    }
  }
  roads.forEach((road, r) => {
    const trail = TRAILS.find((t) => t.id === road.id);
    if (!trail) return;
    const n = road.x.length - 1;
    chosen.push({ name: trail.via[trail.via.length - 1]![0], kind: 'sight', x: Math.round(road.x[n]!), z: Math.round(road.z[n]!), road: r, sample: n });
  });
  const rank: Record<string, number> = { city: 3, town: 2, village: 1 };
  const rest = places().filter((p) => rank[p.kind] && /^[A-Za-z][A-Za-z .'()-]{2,22}$/.test(p.name))
    .map((p) => ({ ...p, ...toGame(p.lat, p.lon), name: SAME[p.name] ?? p.name }))
    .map((p) => ({ ...p, near: nearest(p.x, p.z) }))
    .filter((p) => p.near.distance < (p.kind === 'village' ? 220 : 420) && CLASSES[roads[p.near.road]!.kind[p.near.sample]!] !== 'track')
    .sort((a, b) => rank[b.kind]! - rank[a.kind]! || b.population - a.population || a.near.distance - b.near.distance);
  for (const p of rest) {
    const road = roads[p.near.road]!;
    const [x, z] = [road.x[p.near.sample]!, road.z[p.near.sample]!];
    const kind: Kind = p.kind === 'village' ? 'village' : 'town';
    if (fits(kind, x, z)) add(p.name, kind, p.x, p.z, 420);
  }
  return chosen;
}
