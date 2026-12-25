import type { RockProp, TreeProp, Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { createBirds } from '../render/birds.ts';
import { createPropMaterial, type PropAsset } from '../render/props.ts';
import type { Scenery } from '../render/scenery.ts';
import type { ValleyAssets } from './builder.ts';
import { createCreek } from './creek.ts';
import { createForest } from './forest.ts';
import { Grass } from './grass.ts';
import { createDetailTexture, createFarMaterial, createGroundMaterial } from './ground-material.ts';
import type { FarLand } from './ground-maps.ts';
import { createLandmarks } from './landmarks.ts';
import { createRocks } from './rocks.ts';
import { RoadsideView } from './roadside.ts';
import type { Scatter } from './scatter.ts';
import { Sunlight } from './sunlight.ts';
import { createDeck } from './tarmac.ts';
import { TerrainStreamer, type TerrainReport } from './terrain-streamer.ts';

/** Metres from a tunnel mouth at which the land around the other one is made ready. */
const TUNNEL_NEAR = 130;

/** The expedition valley: streamed ground, forest, creek, camp and lookout. */
export class ValleyScenery implements Scenery {
  readonly group = new THREE.Group();
  readonly haze = 1 / 1500;
  readonly needsBackdrop = false;
  readonly terrain: TerrainStreamer;
  private readonly sunlight: Sunlight;
  private readonly scatters: Scatter[];
  private readonly grass: Grass;
  private readonly roadside: RoadsideView;
  private readonly mouths: readonly THREE.Vector2[];

  constructor({ map, maps, detail, far, tiles }: ValleyAssets, reflections: THREE.Texture, props: PropAsset) {
    const { highway, roadside } = map.data;
    const { road, portals, crossing } = highway;
    this.sunlight = new Sunlight(maps, highway);
    this.mouths = portals.map((i) => new THREE.Vector2(road.x[i], road.z[i]));
    const closeUp = createDetailTexture(detail);
    this.terrain = new TerrainStreamer(map.size, tiles, createGroundMaterial(this.sunlight, closeUp, new THREE.Vector2(road.x[crossing], road.z[crossing])));
    const standing = createPropMaterial(props.atlas, reflections, false);
    this.sunlight.shade(standing, false);
    this.roadside = new RoadsideView(highway, roadside, props, standing);
    const trees = map.props.filter((p): p is TreeProp => p.kind === 'tree');
    const rocks = map.props.filter((p): p is RockProp => p.kind === 'rock');
    this.scatters = [createForest(trees, this.sunlight), createRocks(rocks, this.sunlight, closeUp)];
    this.grass = new Grass(map, this.sunlight);
    this.group.add(
      this.terrain.group, createFarMesh(far, createFarMaterial(closeUp)), ...this.scatters.map((s) => s.group), this.grass.mesh,
      createCreek(map, this.sunlight, closeUp, reflections), createLandmarks(map, this.sunlight),
      this.roadside.group, createDeck(highway, closeUp, this.sunlight), createBirds(),
    );
  }

  prepare(focus: Vec3): Promise<void> {
    return this.terrain.prepare(focus);
  }

  reveal(): void {
    this.roadside.reveal();
  }

  update(focus: Vec3, velocity: Vec3, camera: THREE.Camera, now: number): void {
    this.sunlight.focus.value.set(focus.x, focus.z);
    const mouth = this.mouths.findIndex((m) => Math.hypot(m.x - focus.x, m.y - focus.z) < TUNNEL_NEAR);
    this.terrain.update(focus, velocity, now, mouth < 0 ? null : this.mouths[1 - mouth]!);
    this.roadside.update(camera.position);
    for (const scatter of this.scatters) scatter.update(camera.position);
    this.grass.update(camera);
  }

  light(material: THREE.Material): void {
    if (material instanceof THREE.NodeMaterial) this.sunlight.shade(material, true);
  }

  report(): TerrainReport {
    return this.terrain.report();
  }
}

function createFarMesh(far: FarLand, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(far.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(far.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(far.colours, 3));
  geometry.setIndex(new THREE.BufferAttribute(far.index, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
