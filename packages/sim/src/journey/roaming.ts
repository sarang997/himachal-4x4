import type RAPIER from '@dimforge/rapier3d-compat';
import { makeGroundTile, Plant, PLANT_STRIDE, Surface, TILE, trunkOf, type BoxProp, type GameMap, type GroundTile, type Land, type OpenTunnels, type SpawnPad, type SurfaceId } from '@switchback/world';
import type { SimWorld } from '../world.ts';

/** Tiles along one side of the window that physics can see. */
const ACROSS = 6;
export const WINDOW = ACROSS * TILE;
/** Metres from the middle at which the window follows the truck. */
const SLACK = TILE / 2 + 44;
const CELLS = WINDOW;
const STRIDE = CELLS + 1;

interface Placed {
  readonly tile: GroundTile;
  readonly colliders: { readonly collider: RAPIER.Collider; readonly x: number; readonly y: number; readonly z: number; readonly solid: boolean }[];
}

/** A map whose heights, surfaces and solids are replaced as the window moves. */
export interface RoamingMap extends GameMap {
  readonly roaming: true;
}

const key = (tx: number, tz: number): number => (tz + 4096) * 8192 + tx + 4096;
const named = (open: OpenTunnels): string => open.map((t) => `${t.road}:${t.from}`).join();
/** Times that a tunnel is asked for, a fifth of a second apart, before its ground is made on the spot. Mouths open 144 m ahead. */
const PATIENCE = 15;
/** Metres across a boulder that is worth steering around. Wheels roll over smaller ones. */
const SMALL_ROCK = 0.42;

/** Trunks and boulders of a tile that a truck can hit, measured from (mx, mz). */
function obstaclesOf(plants: Float32Array, mx: number, mz: number): { kind: 'tree' | 'rock'; position: { x: number; y: number; z: number }; radius: number }[] {
  const out: { kind: 'tree' | 'rock'; position: { x: number; y: number; z: number }; radius: number }[] = [];
  for (let k = 0; k < plants.length; k += PLANT_STRIDE) {
    const [x, y, z, height, half, kind] = [plants[k]!, plants[k + 1]!, plants[k + 2]!, plants[k + 3]!, plants[k + 4]!, plants[k + 5]!];
    const position = { x: x - mx, y, z: z - mz };
    if (kind === Plant.Boulder) {
      if (height > SMALL_ROCK) out.push({ kind: 'rock', position, radius: (height + half) / 2 });
      continue;
    }
    const radius = trunkOf(kind, height);
    if (radius > 0) out.push({ kind: 'tree', position, radius });
  }
  return out;
}

/**
 * Lets the physics world follow a truck across a world far too large to load. Physics only ever sees a window of a few
 * hundred metres in coordinates of its own, which also keeps positions exact however far away Delhi is.
 */
export class Roaming {
  readonly land: Land;
  readonly map: RoamingMap;
  /** Where the middle of the window is in the world. Always on the corner of a tile. */
  readonly origin = { x: 0, z: 0 };
  /** Goes up whenever the window moves. */
  moves = 0;
  /** Hears about every move, so that anything with a position can go along. */
  readonly followers: ((dx: number, dz: number) => void)[] = [];
  /** Changes what a surface feels like, for rain and snow. */
  weather: ((surface: SurfaceId, x: number, z: number, y: number) => SurfaceId) | null = null;
  /** Makes tiles somewhere else ahead of time, if there is such a place. Missing tiles are always made here. */
  supplier: ((tx: number, tz: number, open: OpenTunnels) => Promise<GroundTile>) | null = null;
  /** Hears about tiles that join the window or leave it. */
  onPlaced: ((tile: GroundTile, here: boolean) => void) | null = null;
  private readonly asked = new Set<number>();
  private readonly heights = new Float32Array(STRIDE * STRIDE);
  private readonly surfaces = new Uint8Array(CELLS * CELLS);
  private readonly water = new Float32Array(CELLS * CELLS);
  private readonly made = new Map<number, GroundTile>();
  private readonly placed = new Map<number, Placed>();
  private sim: SimWorld | null = null;
  private open: OpenTunnels = [];
  /** Tiles that are being made for other tunnels to be open, and how often anyone has asked for them. */
  private coming: { readonly open: OpenTunnels; readonly tiles: Map<number, GroundTile>; readonly most: number; waited: number } | null = null;

  constructor(land: Land, start: SpawnPad) {
    this.land = land;
    this.origin.x = Math.round(start.x / TILE) * TILE;
    this.origin.z = Math.round(start.z / TILE) * TILE;
    const at = (x: number, z: number): number => Math.min(CELLS - 1, Math.max(0, Math.floor(z + WINDOW / 2))) * CELLS + Math.min(CELLS - 1, Math.max(0, Math.floor(x + WINDOW / 2)));
    this.map = {
      id: 'himachal', version: land.data.version, seed: 0, roaming: true, size: WINDOW, cellSize: 1, cells: CELLS, heights: this.heights, props: [], barrels: [], checkpoints: [], trails: [],
      spawns: [{ x: start.x - this.origin.x, z: start.z - this.origin.z, yaw: start.yaw }],
      surfaceAt: (x, z) => {
        const k = at(x, z);
        const surface = this.surfaces[k]! as SurfaceId;
        return this.weather ? this.weather(surface, x + this.origin.x, z + this.origin.z, this.heights[Math.floor(k / CELLS) * STRIDE + (k % CELLS)]!) : surface;
      },
      waterLevelAt: (x, z) => {
        const k = at(x, z);
        return this.surfaces[k] === Surface.Tarmac ? -Infinity : this.water[k]!;
      },
    };
    this.gather();
  }

  /** Hands the window over to a physics world that was made with `map`. */
  attach(sim: SimWorld): void {
    this.sim = sim;
    this.place();
    // Queries only see colliders once the broad phase has been built.
    sim.physics.step();
  }

  /** Tunnels whose inside is open at the moment. */
  get opened(): OpenTunnels {
    return this.open;
  }

  /** Every tile in the window, for those who start listening late. */
  get tiles(): GroundTile[] {
    return [...this.placed.values()].map((p) => p.tile);
  }

  /** World coordinates of a place in the window. */
  toWorld(p: { readonly x: number; readonly z: number }): { x: number; z: number } {
    return { x: p.x + this.origin.x, z: p.z + this.origin.z };
  }

  toLocal(p: { readonly x: number; readonly z: number }): { x: number; z: number } {
    return { x: p.x - this.origin.x, z: p.z - this.origin.z };
  }

  /** Keeps a place in the window well inside it. Call this before physics moves anything. */
  follow(x: number, z: number): void {
    if (Math.abs(x) < SLACK && Math.abs(z) < SLACK) return this.prepare(x, z);
    this.move(Math.round(x / TILE) * TILE, Math.round(z / TILE) * TILE);
  }

  /** Puts the middle of the window at a new place, however far away. Trucks must be placed again afterwards. */
  jump(x: number, z: number): void {
    const [tx, tz] = [Math.round(x / TILE) * TILE, Math.round(z / TILE) * TILE];
    if (tx !== this.origin.x || tz !== this.origin.z) this.move(tx - this.origin.x, tz - this.origin.z);
  }

  /**
   * Opens the inside of tunnels, or closes them again. Call it over and over: where others make the ground, it goes on as it
   * is until they are done, unless they take too long or it has to be `now`.
   */
  setOpen(open: OpenTunnels, now = false): void {
    if (named(open) === named(this.open)) return void (this.coming = null);
    if (this.supplier && this.sim && !now) {
      if (named(this.coming?.open ?? this.open) !== named(open)) this.coming = this.fetch(open);
      const { coming } = this;
      if (coming && coming.tiles.size < coming.most && ++coming.waited < PATIENCE) return;
    }
    const tiles = this.coming && named(this.coming.open) === named(open) ? this.coming.tiles : null;
    this.coming = null;
    const changed = this.around(open);
    this.open = open;
    for (const k of changed.keys()) {
      this.made.delete(k);
      const tile = tiles?.get(k);
      if (tile) this.made.set(k, tile);
    }
    this.gather();
    if (this.sim) this.place();
  }

  /** Asks for the tiles in reach that look different once other tunnels are open. */
  private fetch(open: OpenTunnels): NonNullable<Roaming['coming']> {
    const tiles = new Map<number, GroundTile>();
    let most = 0;
    for (const [k, [tx, tz]] of this.around(open)) {
      if (Math.abs((tx + 0.5) * TILE - this.origin.x) > WINDOW / 2 + TILE || Math.abs((tz + 0.5) * TILE - this.origin.z) > WINDOW / 2 + TILE) continue;
      most++;
      void this.supplier!(tx, tz, open).then((tile) => tiles.set(k, tile));
    }
    return { open, tiles, most, waited: 0 };
  }

  /** Tiles that hold any part of a tunnel that is open either now or in `open`, but not in both. */
  private around(open: OpenTunnels): Map<number, readonly [number, number]> {
    const other = (a: OpenTunnels, b: OpenTunnels): OpenTunnels => a.filter((t) => !b.some((u) => u.road === t.road && u.from === t.from));
    const tiles = new Map<number, readonly [number, number]>();
    for (const { road, from, to } of [...other(open, this.open), ...other(this.open, open)]) {
      const line = this.land.roads[road]!;
      for (let i = Math.max(0, from - 2); i <= Math.min(line.count - 1, to + 2); i++) {
        for (const [ox, oz] of [[-8, -8], [8, -8], [-8, 8], [8, 8]] as const) {
          const [tx, tz] = [Math.floor((line.x[i]! + ox) / TILE), Math.floor((line.z[i]! + oz) / TILE)];
          tiles.set(key(tx, tz), [tx, tz]);
        }
      }
    }
    return tiles;
  }

  private tile(tx: number, tz: number): GroundTile {
    const k = key(tx, tz);
    let tile = this.made.get(k);
    if (!tile) this.made.set(k, tile = makeGroundTile(this.land, tx, tz, this.open));
    return tile;
  }

  /** Makes at most one tile that will be needed soon, and gives physics at most one that is there already. */
  private prepare(x: number, z: number): void {
    const [ox, oz] = [this.origin.x / TILE, this.origin.z / TILE];
    this.placeEarly(ox, oz);
    let best: [number, number] | null = null;
    let least = Infinity;
    for (let b = -ACROSS / 2 - 1; b <= ACROSS / 2; b++) {
      for (let a = -ACROSS / 2 - 1; a <= ACROSS / 2; a++) {
        if (this.made.has(key(ox + a, oz + b))) continue;
        const d = Math.hypot((a + 0.5) * TILE - x, (b + 0.5) * TILE - z);
        if (d < least) {
          least = d;
          best = [ox + a, oz + b];
        }
      }
    }
    if (!best) return;
    const [tx, tz] = best;
    if (!this.supplier) return void this.tile(tx, tz);
    // Ask for everything around the window that is missing, and keep what arrives.
    const k = key(tx, tz);
    if (this.asked.has(k)) return this.askMore(ox, oz);
    this.ask(tx, tz);
  }

  /** Solids of a tile take a while to build, so those just outside the window are built one by one before it moves there. */
  private placeEarly(ox: number, oz: number): void {
    if (!this.sim) return;
    for (let b = -ACROSS / 2 - 1; b <= ACROSS / 2; b++) {
      for (let a = -ACROSS / 2 - 1; a <= ACROSS / 2; a++) {
        const k = key(ox + a, oz + b);
        const tile = this.made.get(k);
        if (tile && !this.placed.has(k)) return this.moveTo(this.build(k, tile));
      }
    }
  }

  private askMore(ox: number, oz: number): void {
    if (this.asked.size > 5) return;
    for (let b = -ACROSS / 2 - 1; b <= ACROSS / 2; b++) {
      for (let a = -ACROSS / 2 - 1; a <= ACROSS / 2; a++) {
        const k = key(ox + a, oz + b);
        if (!this.made.has(k) && !this.asked.has(k)) return this.ask(ox + a, oz + b);
      }
    }
  }

  private ask(tx: number, tz: number): void {
    const k = key(tx, tz);
    const { open } = this;
    this.asked.add(k);
    void this.supplier!(tx, tz, open).then((tile) => {
      this.asked.delete(k);
      // Tunnels may have been opened in the meantime, or the tile made here because it could not wait.
      if (open === this.open && !this.made.has(k)) this.made.set(k, tile);
    });
  }

  private move(dx: number, dz: number): void {
    this.origin.x += dx;
    this.origin.z += dz;
    this.moves++;
    this.gather();
    if (this.sim) this.place();
    for (const follower of this.followers) follower(-dx, -dz);
  }

  /** Copies the tiles of the window into the arrays that everything else reads. */
  private gather(): void {
    const [ox, oz] = [this.origin.x / TILE - ACROSS / 2, this.origin.z / TILE - ACROSS / 2];
    for (let b = 0; b < ACROSS; b++) {
      for (let a = 0; a < ACROSS; a++) {
        const tile = this.tile(ox + a, oz + b);
        for (let j = 0; j <= TILE; j++) this.heights.set(tile.heights.subarray(j * (TILE + 1), (j + 1) * (TILE + 1)), (b * TILE + j) * STRIDE + a * TILE);
        for (let j = 0; j < TILE; j++) {
          const to = (b * TILE + j) * CELLS + a * TILE;
          this.surfaces.set(tile.surfaces.subarray(j * TILE, (j + 1) * TILE), to);
          this.water.set(tile.water.subarray(j * TILE, (j + 1) * TILE), to);
        }
      }
    }
    for (const [k, tile] of this.made) {
      if (Math.abs(tile.tx - ox - ACROSS / 2) > ACROSS || Math.abs(tile.tz - oz - ACROSS / 2) > ACROSS) this.made.delete(k);
    }
  }

  /** Gives the physics world the ground and solids of the window, and takes away what has been left behind. */
  private place(): void {
    const sim = this.sim!;
    const [ox, oz] = [this.origin.x / TILE - ACROSS / 2, this.origin.z / TILE - ACROSS / 2];
    for (const [k, { tile, colliders }] of this.placed) {
      const inside = tile.tx >= ox - 1 && tile.tz >= oz - 1 && tile.tx <= ox + ACROSS && tile.tz <= oz + ACROSS;
      if (inside && this.made.get(k) === tile) continue;
      for (const { collider, solid } of colliders) {
        if (solid) sim.removeSolid(collider);
        else sim.physics.removeCollider(collider, false);
      }
      this.placed.delete(k);
      this.onPlaced?.(tile, false);
    }
    const boxes: BoxProp[] = [];
    for (let b = 0; b < ACROSS; b++) {
      for (let a = 0; a < ACROSS; a++) {
        const k = key(ox + a, oz + b);
        const tile = this.made.get(k)!;
        if (!this.placed.has(k)) this.build(k, tile);
        for (const box of tile.things.boxes) boxes.push({ ...box, position: { x: box.position.x - this.origin.x, y: box.position.y, z: box.position.z - this.origin.z } });
      }
    }
    for (const placed of this.placed.values()) this.moveTo(placed);
    sim.ground.mark(boxes);
  }

  /** Makes the ground and solids of one tile. */
  private build(k: number, tile: GroundTile): Placed {
    const sim = this.sim!;
    const placed: Placed = { tile, colliders: [] };
    this.placed.set(k, placed);
    const { plants, boxes: solid } = tile.things;
    const [mx, mz] = [(tile.tx + 0.5) * TILE, (tile.tz + 0.5) * TILE];
    placed.colliders.push({ collider: sim.addGround(tile.heights, TILE, TILE, 0, 0), x: mx, y: 0, z: mz, solid: false });
    // Shapes are kept close to the middle of their own tile, where their positions are exact.
    const near = <T extends { position: { x: number; y: number; z: number } }>(t: T): T => ({ ...t, position: { x: t.position.x - mx, y: t.position.y, z: t.position.z - mz } });
    const obstacles = obstaclesOf(plants, mx, mz);
    if (obstacles.length > 0) placed.colliders.push({ collider: sim.addObstacles(obstacles), x: mx, y: 0, z: mz, solid: false });
    this.onPlaced?.(tile, true);
    for (const box of solid) placed.colliders.push({ collider: sim.addSolid(near(box)), x: box.position.x, y: box.position.y, z: box.position.z, solid: true });
    return placed;
  }

  private moveTo({ colliders }: Placed): void {
    for (const { collider, x, y, z } of colliders) collider.setTranslation({ x: x - this.origin.x, y, z: z - this.origin.z });
  }
}
