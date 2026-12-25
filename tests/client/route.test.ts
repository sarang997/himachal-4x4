import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeWorld, Land, ROAD_STEP, RoadNet, type PlaceData } from '@switchback/world';
import { startingPlace } from '../../apps/client/src/journey/start.ts';
import { placeNames, type Name } from '../../apps/client/src/ui/map/names.ts';
import { advice, findWay, Guide, sideOf, type Fix } from '../../apps/client/src/ui/map/way.ts';

const land = new Land(decodeWorld(gunzipSync(readFileSync(new URL('../../apps/client/public/worlds/himachal.world', import.meta.url)))));
const net = new RoadNet(land);
const place = (name: string): PlaceData => land.data.places.find((p) => p.name === name)!;
const way = (start: string, to: string) => findWay(net, place(start), place(to))!;
const fix = (road: number, sample: number, up: boolean): Fix => ({ on: { road, s: sample * ROAD_STEP, aside: 0, distance: 0 }, up });

describe('names on the map', () => {
  it('never lets two names or dots lie on each other', () => {
    const names: Name[] = Array.from({ length: 160 }, (_, i) => ({ x: (i * 73) % 700, y: (i * 151) % 500, width: 40 + (i % 7) * 12, height: 16, dot: 4 }));
    const boxes = placeNames(names);
    const shown = boxes.flatMap((b, i) => (b ? [{ b, i }] : []));
    expect(shown.length).toBeGreaterThan(40);
    for (const { b, i } of shown) {
      for (const { b: c, i: j } of shown) {
        if (i === j) continue;
        expect(b.x0 < c.x1 && c.x0 < b.x1 && b.y0 < c.y1 && c.y0 < b.y1).toBe(false);
        const { x, y } = names[j]!;
        expect(x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1).toBe(false);
      }
    }
  });

  it('gives room to the more important name', () => {
    const at = { x: 50, y: 50, width: 60, height: 16, dot: 4 };
    const [first, second] = placeNames([at, { ...at, x: 52 }]);
    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });
});

describe('ways', () => {
  it('takes about as long to Manali as a robot needs', () => {
    const { km, seconds, metres } = way('Delhi', 'Manali').left();
    expect(km).toBeGreaterThan(500);
    expect(metres).toBeCloseTo((15350 - 14) * ROAD_STEP, -2);
    expect(Math.abs(seconds / 60 - 44.6)).toBeLessThan(1);
  });

  it('names the side of a turn', () => {
    expect(sideOf(1.4, true)).toBe('Left');
    expect(sideOf(-1.4, true)).toBe('Right');
    expect(sideOf(0.1, false)).toBe('Straight on');
    expect(sideOf(-0.4, true)).toBe('Keep right');
    expect(sideOf(2.8, true)).toBe('Sharp left');
  });

  it('turns to the side on which the side road really lies', () => {
    // Every side road that leaves another in the middle, reached from both directions.
    let checked = 0;
    land.roads.forEach((road, number) => {
      if (!road.start) return;
      const [main, at] = road.start;
      const line = land.roads[main]!;
      const goal = land.data.places.find((p) => p.road === number && p.sample > 60);
      if (!goal || at < 80 || at > line.count - 80) return;
      for (const way of [1, -1] as const) {
        const found = findWay(net, { road: main, sample: at - way * 70 }, goal);
        if (!found || found.legs.length < 2 || found.legs[1]!.road !== number) continue;
        const [bx, bz] = [road.x[10]! - road.x[0]!, road.z[10]! - road.z[0]!];
        const k = Math.min(line.count - 1, Math.max(0, at + way * 10));
        const [gx, gz] = [line.x[k]! - line.x[at]!, line.z[k]! - line.z[at]!];
        const left = bx * gz - bz * gx > 0;
        if (Math.abs(bx * gz - bz * gx) < 40) continue;
        checked++;
        expect(`${road.id} ${way} ${found.turns[0]!.side}`).toMatch(left ? /left$/i : /right$/i);
      }
    });
    expect(checked).toBeGreaterThan(20);
  });

  it('turns off where the roads are closest, even if they do not touch', () => {
    const [main, side] = [land.roads[0]!, land.roads[2]!];
    let nearest = 0;
    const far = (i: number): number => Math.hypot(main.x[i]! - side.x[0]!, main.z[i]! - side.z[0]!);
    for (let i = 1; i < main.count; i++) if (far(i) < far(nearest)) nearest = i;
    const [north, south] = [way('Ambala', 'Shimla'), way('Chandigarh', 'Shimla')];
    expect(Math.abs(north.turns[0]!.at - (nearest - place('Ambala').sample) * ROAD_STEP)).toBeLessThan(30);
    expect(Math.abs(south.turns[0]!.at - (place('Chandigarh').sample - nearest) * ROAD_STEP)).toBeLessThan(30);
    expect(north.locate(0, nearest * ROAD_STEP, north.turns[0]!.at)!.leg).toBe(0);
    expect(north.locate(2, 10 * ROAD_STEP, north.turns[0]!.at)!.leg).toBe(1);
  });

  it('counts down to the turn and to the end', () => {
    const guide = new Guide(net);
    guide.choose(place('Shimla'));
    const start = place('Zirakpur');
    guide.follow(fix(start.road, start.sample - 200, true), 0.25);
    const first = { turn: guide.turn!.metres, left: guide.left!.metres, km: guide.left!.km };
    guide.follow(fix(start.road, start.sample - 100, true), 0.25);
    expect(first.turn - guide.turn!.metres).toBeCloseTo(400, 0);
    expect(first.left - guide.left!.metres).toBeCloseTo(400, 0);
    expect(guide.left!.km).toBeLessThan(first.km);
    expect(advice(guide)).toMatch(/^(Left|Right|Keep left|Keep right|Sharp left|Sharp right) to \w+ in [\d,]+ m$/);
  });

  it('says so when the truck faces the wrong way, and stops saying it after a turn', () => {
    const guide = new Guide(net);
    guide.choose(place('Manali'));
    guide.follow(fix(0, 13000, false), 0.25);
    expect(advice(guide)).toBe('Turn round, Manali is behind you');
    guide.follow(fix(0, 13000, true), 0.25);
    expect(guide.wrong).toBe(false);
  });

  it('finds another way after a missed turn, and announces the end', () => {
    const guide = new Guide(net);
    guide.choose(place('Kasol'));
    const { start } = land.roads[3]!;
    const junction = start![1];
    guide.follow(fix(0, junction - 60, true), 0.25);
    const { metres } = guide.left!;
    let events = 0;
    for (let i = 0; i < 20; i++) if (guide.follow(fix(0, junction + 40 + i, true), 0.25) === 'new way') events++;
    expect(events).toBe(1);
    expect(guide.wrong).toBe(true);
    expect(guide.left!.metres).toBeLessThan(metres + 400);
    expect(guide.follow(fix(3, 300, true), 0.25)).toBeNull();
    expect(advice(guide)).toBe('Follow the road to Kasol');
    expect(guide.follow(fix(3, 1086, true), 0.25)).toBe('arrived');
    expect(guide.destination).toBeNull();
  });
});

describe('starting places', () => {
  it('leave room before a road that ends where another goes on', () => {
    for (const name of ['Manali', 'Kaza']) {
      const pad = startingPlace(land, name);
      const { road } = place(name);
      const on = net.nearest(pad.x, pad.z, 20)!;
      expect(on.road).toBe(road);
      expect(land.roads[road]!.count - on.s / ROAD_STEP).toBeGreaterThan(55);
    }
  });
});
