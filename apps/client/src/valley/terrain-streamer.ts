import { CHUNK_SIZE, type Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import type { TileBuilder } from './builder.ts';
import { buildChunkIndex, COARSEST, SPACING, type EdgeRatios, type Level } from './chunk-mesh.ts';

/** Metres from a tile at which each finer level is wanted, and how much further before it is dropped. */
const RANGE = [64, 210] as const;
const SLACK = 26;
/** Seconds ahead of the truck that tiles are prepared for. */
const PREFETCH_SECONDS = 4;
const MAX_REQUESTS = 2;
/** A detailed tile stays loaded for this long after it was last wanted. */
const LINGER_SECONDS = 6;

interface Tile {
  readonly cx: number;
  readonly cz: number;
  readonly mesh: THREE.Mesh;
  readonly positions: Map<Level, THREE.BufferAttribute>;
  /** Geometry for each level and combination of neighbours that has been shown. */
  readonly shapes: Map<string, THREE.BufferGeometry>;
  readonly bounds: THREE.Sphere;
  readonly lastWanted: [number, number, number];
  shown: Level;
  wanted: Level;
  loading: Level | null;
}

export interface TerrainReport {
  /** Tiles drawn at 1, 2 and 4 m. */
  readonly shown: readonly [number, number, number];
  /** Level of the tile that the player is on. */
  readonly underfoot: Level;
  /** Vertex buffers held, over all tiles and levels. */
  readonly loaded: number;
  readonly pending: number;
  readonly swaps: number;
}

/**
 * Draws the ground as 128 m tiles that sharpen near the truck. Collision never depends on what is drawn:
 * the physics world holds the whole map from the start. A tile keeps its previous shape until the next is ready.
 */
export class TerrainStreamer {
  readonly group = new THREE.Group();
  private readonly tiles: Tile[] = [];
  private readonly side: number;
  private readonly half: number;
  private readonly builder: TileBuilder;
  private readonly indices = new Map<string, THREE.BufferAttribute>();
  private readonly ready: { tile: Tile; level: Level; positions: Float32Array }[] = [];
  private requests = 0;
  private swaps = 0;
  private underfoot: Level = COARSEST;
  private disposed = false;

  constructor(mapSize: number, builder: TileBuilder, material: THREE.Material) {
    this.side = mapSize / CHUNK_SIZE;
    this.half = mapSize / 2;
    this.builder = builder;
    for (let cz = 0; cz < this.side; cz++) {
      for (let cx = 0; cx < this.side; cx++) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.visible = false;
        this.group.add(mesh);
        this.tiles.push({
          cx, cz, mesh, positions: new Map(), shapes: new Map(), bounds: new THREE.Sphere(), lastWanted: [-1e9, -1e9, -1e9], shown: COARSEST, wanted: COARSEST, loading: null,
        });
      }
    }
  }

  /** Loads the whole map coarsely, then everything close to `focus` in full. */
  async prepare(focus: Vec3): Promise<void> {
    await Promise.all(this.tiles.map(async (tile) => this.add(tile, COARSEST, await this.builder.build(tile.cx, tile.cz, COARSEST))));
    await Promise.all(this.tiles.map(async (tile) => {
      const level = wantedLevel(this.distance(tile, focus.x, focus.z), COARSEST);
      if (level !== COARSEST) this.add(tile, level, await this.builder.build(tile.cx, tile.cz, level));
      tile.wanted = tile.shown = level;
    }));
    this.stitch();
  }

  /** `beyond` is the far end of a tunnel that the truck may be about to come out of, as (x, z). */
  update(focus: Vec3, velocity: Vec3, now: number, beyond: { readonly x: number; readonly y: number } | null = null): void {
    const [px, pz] = [focus.x + velocity.x * PREFETCH_SECONDS, focus.z + velocity.z * PREFETCH_SECONDS];
    let next: Tile | null = null;
    let nextLevel: Level = COARSEST;
    let least = Infinity;
    for (const tile of this.tiles) {
      const here = this.distance(tile, focus.x, focus.z);
      const ahead = Math.min(this.distance(tile, px, pz), beyond ? this.distance(tile, beyond.x, beyond.y) : Infinity);
      tile.wanted = wantedLevel(here, tile.wanted);
      const soon = Math.min(tile.wanted, wantedLevel(ahead, COARSEST)) as Level;
      tile.lastWanted[tile.wanted] = tile.lastWanted[soon] = now;
      if (tile.loading !== null) continue;
      // Show the right detail as soon as possible, and only then prepare for what is coming.
      const missing = !tile.positions.has(tile.wanted) ? tile.wanted : !tile.positions.has(soon) ? soon : null;
      if (missing === null) continue;
      const priority = missing === tile.wanted ? here : 1000 + ahead;
      if (priority < least) {
        least = priority;
        next = tile;
        nextLevel = missing;
      }
    }
    if (next && this.requests < MAX_REQUESTS) void this.request(next, nextLevel);

    // One upload a frame keeps frames even.
    const arrived = this.ready.shift();
    if (arrived) {
      arrived.tile.loading = null;
      this.add(arrived.tile, arrived.level, arrived.positions);
    }

    let changed = false;
    for (const tile of this.tiles) {
      if (this.distance(tile, focus.x, focus.z) === 0) this.underfoot = tile.shown;
      if (tile.shown !== tile.wanted && tile.positions.has(tile.wanted)) {
        tile.shown = tile.wanted;
        this.swaps++;
        changed = true;
      }
      for (const level of [0, 1] as const) {
        if (level !== tile.shown && tile.positions.has(level) && now - tile.lastWanted[level] > LINGER_SECONDS) this.drop(tile, level);
      }
    }
    if (changed) this.stitch();
  }

  report(): TerrainReport {
    const shown: [number, number, number] = [0, 0, 0];
    let loaded = 0;
    for (const tile of this.tiles) {
      shown[tile.shown]++;
      loaded += tile.positions.size;
    }
    return { shown, underfoot: this.underfoot, loaded, pending: this.requests, swaps: this.swaps };
  }

  /** Vertices drawn for one tile, for tests. */
  inspect(cx: number, cz: number): { level: Level; ratios: EdgeRatios; positions: Float32Array; index: Uint16Array } {
    const tile = this.tile(cx, cz)!;
    const { geometry } = tile.mesh;
    return {
      level: tile.shown, ratios: this.ratios(tile), positions: geometry.getAttribute('position').array as Float32Array, index: geometry.index!.array as Uint16Array,
    };
  }

  dispose(): void {
    this.disposed = true;
    for (const tile of this.tiles) for (const shape of tile.shapes.values()) shape.dispose();
  }

  private tile(cx: number, cz: number): Tile | undefined {
    return cx < 0 || cz < 0 || cx >= this.side || cz >= this.side ? undefined : this.tiles[cz * this.side + cx];
  }

  /** Metres from a point to the nearest part of a tile. */
  private distance(tile: Tile, x: number, z: number): number {
    const [x0, z0] = [tile.cx * CHUNK_SIZE - this.half, tile.cz * CHUNK_SIZE - this.half];
    return Math.hypot(Math.max(0, x0 - x, x - x0 - CHUNK_SIZE), Math.max(0, z0 - z, z - z0 - CHUNK_SIZE));
  }

  private async request(tile: Tile, level: Level): Promise<void> {
    tile.loading = level;
    this.requests++;
    const positions = await this.builder.build(tile.cx, tile.cz, level);
    this.requests--;
    if (!this.disposed) this.ready.push({ tile, level, positions });
  }

  private add(tile: Tile, level: Level, positions: Float32Array): void {
    const attribute = new THREE.BufferAttribute(positions, 3);
    tile.positions.set(level, attribute);
    if (level !== COARSEST) return;
    const box = new THREE.Box3().setFromBufferAttribute(attribute);
    // Finer levels can rise a little above the coarse one.
    box.min.y -= 8;
    box.max.y += 8;
    box.getBoundingSphere(tile.bounds);
  }

  private drop(tile: Tile, level: Level): void {
    tile.positions.delete(level);
    for (const [key, shape] of tile.shapes) {
      if (!key.startsWith(`${level}:`)) continue;
      shape.dispose();
      tile.shapes.delete(key);
    }
  }

  private ratios(tile: Tile): EdgeRatios {
    const ratio = (dx: number, dz: number): number => {
      const other = this.tile(tile.cx + dx, tile.cz + dz);
      return other ? Math.max(1, SPACING[other.shown] / SPACING[tile.shown]) : 1;
    };
    return [ratio(-1, 0), ratio(1, 0), ratio(0, -1), ratio(0, 1)];
  }

  /** Gives every tile the triangles that fit its neighbours. All changes land in the same frame. */
  private stitch(): void {
    for (const tile of this.tiles) {
      const ratios = this.ratios(tile);
      const key = `${tile.shown}:${ratios.join()}`;
      let shape = tile.shapes.get(key);
      if (!shape) {
        // Older combinations of the same level are unlikely to come back.
        for (const [old, geometry] of tile.shapes) {
          if (!old.startsWith(`${tile.shown}:`)) continue;
          geometry.dispose();
          tile.shapes.delete(old);
        }
        let index = this.indices.get(key);
        if (!index) {
          index = new THREE.BufferAttribute(buildChunkIndex(tile.shown, ratios), 1);
          this.indices.set(key, index);
        }
        shape = new THREE.BufferGeometry();
        shape.setAttribute('position', tile.positions.get(tile.shown)!);
        shape.setIndex(index);
        shape.boundingSphere = tile.bounds;
        tile.shapes.set(key, shape);
      }
      tile.mesh.geometry = shape;
      tile.mesh.visible = true;
    }
  }
}

function wantedLevel(distance: number, current: Level): Level {
  if (distance < RANGE[0] + (current === 0 ? SLACK : 0)) return 0;
  if (distance < RANGE[1] + (current <= 1 ? SLACK : 0)) return 1;
  return COARSEST;
}
