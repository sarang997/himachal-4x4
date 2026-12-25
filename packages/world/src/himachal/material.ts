import { valueNoise } from '../noise.ts';
import { Surface, type SurfaceId } from '../surfaces.ts';
import { Cover, FAR, type Land, type Survey } from './land.ts';
import { Built, RoadKind, ROAD_STEP } from './pack.ts';

/** What a wheel feels at one sample of a survey, in dry weather and without snow. */
export function surfaceOf(land: Land, s: Survey, k: number): SurfaceId {
  const [x, z] = [s.x0 + (k % s.side) * s.step, s.z0 + Math.floor(k / s.side) * s.step];
  const gap = s.gap[k]!;
  if (gap < FAR) {
    const road = land.roads[s.road[k]!]!;
    const a = Math.min(road.count - 1, Math.round(s.along[k]! / ROAD_STEP));
    const kind = road.kind[a]!;
    if (gap < 0) {
      if (kind <= RoadKind.Hill) return Surface.Tarmac;
      // Springs keep some hollows of a track soft.
      if (kind === RoadKind.Track && road.built[a] === Built.Open && valueNoise(x * 0.03, z * 0.03, 411) > 0.79) return Surface.Mud;
      return Surface.Gravel;
    }
    // Crash barriers stand on stony verges, and people have beaten the lay-bys flat.
    const beaten = Math.max(0, road.lay[a]! * Math.sign(s.aside[k]!));
    if (gap < (kind <= RoadKind.FourLane ? 1.6 : 1.9) + beaten) return Surface.Gravel;
    if (road.drift[a]! > 0.5 && gap < 9) return Surface.Snow;
  }
  if (s.shore[k]! < 0 || (s.water[k]! > s.height[k]! + 0.03)) return Surface.Water;
  if (s.bank[k]! < 0) return valueNoise(x * 0.05, z * 0.05, 412) > 0.62 ? Surface.Sand : Surface.Gravel;
  if (s.slope[k]! > 0.95) return Surface.Rock;
  const cover = land.useAt(x, z, s.height[k]!, s.slope[k]!);
  if (cover === Cover.Crops) return Surface.Soil;
  if (cover === Cover.Built) return Surface.Soil;
  if (cover === Cover.Bare || cover === Cover.Snow) return s.slope[k]! > 0.6 ? Surface.Rock : Surface.Gravel;
  if (cover === Cover.Wetland) return Surface.Mud;
  return Surface.Grass;
}
