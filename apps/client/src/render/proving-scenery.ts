import { hash2, heightAt, PROVING_GROUND, type GameMap, type TreeProp } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from './palette.ts';
import type { Scenery } from './scenery.ts';
import { createSign } from './signs.ts';
import { createTerrain } from './terrain-mesh.ts';

/** The proving ground, drawn whole and simply. It needs no worker and no textures beyond its signs. */
export class ProvingScenery implements Scenery {
  readonly group = new THREE.Group();
  readonly haze = 1 / 420;
  readonly needsBackdrop = true;

  constructor(map: GameMap) {
    this.group.add(createTerrain(map), createStructures(map), createPines(map), createWater(), createSigns(map));
  }

  prepare(): Promise<void> {
    return Promise.resolve();
  }

  update(): void {}

  light(): void {}

  report(): null {
    return null;
  }
}

function createStructures(map: GameMap): THREE.Group {
  const group = new THREE.Group();
  const timber = new THREE.MeshStandardMaterial({ color: PALETTE.timber, roughness: 0.85 });
  const cut = new THREE.MeshStandardMaterial({ color: 0xd0a46c, roughness: 0.9 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.7 });
  for (const prop of map.props) {
    if (prop.kind === 'log') {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(prop.radius, prop.radius, prop.halfLength * 2, 18), [timber, cut, cut]);
      log.rotation.z = Math.PI / 2;
      log.position.set(prop.position.x, prop.position.y, prop.position.z);
      log.castShadow = log.receiveShadow = true;
      group.add(log);
    } else if (prop.kind === 'box') {
      const deck = new THREE.Group();
      const { x, y, z } = prop.half;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(x * 2, y * 2, z * 2), timber);
      slab.castShadow = slab.receiveShadow = true;
      deck.add(slab);
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.012, z * 2), trim);
        rail.position.set(side * (x - 0.05), y + 0.004, 0);
        deck.add(rail);
      }
      deck.position.set(prop.position.x, prop.position.y, prop.position.z);
      deck.rotation.x = prop.pitch;
      group.add(deck);
    }
  }
  return group;
}

/** Pines are instanced per region, so whole stands can be culled at once. */
function createPines(map: GameMap): THREE.Group {
  const group = new THREE.Group();
  const trunk = new THREE.CylinderGeometry(0.55, 1, 1, 7).translate(0, 0.5, 0);
  const foliage = createFoliage();
  const bark = new THREE.MeshStandardMaterial({ color: PALETTE.bark, roughness: 1 });
  const needles = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });

  const regions = new Map<string, TreeProp[]>();
  const regionSize = map.size / 5;
  for (const prop of map.props) {
    if (prop.kind !== 'tree') continue;
    const key = `${Math.floor(prop.position.x / regionSize)},${Math.floor(prop.position.z / regionSize)}`;
    const list = regions.get(key);
    if (list) list.push(prop);
    else regions.set(key, [prop]);
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  for (const trees of regions.values()) {
    const trunks = new THREE.InstancedMesh(trunk, bark, trees.length);
    const crowns = new THREE.InstancedMesh(foliage, needles, trees.length);
    trees.forEach((t, i) => {
      q.setFromAxisAngle(up, t.yaw);
      const base = new THREE.Vector3(t.position.x, t.position.y - 0.25, t.position.z);
      trunks.setMatrixAt(i, m.compose(base, q, new THREE.Vector3(t.radius, t.height * 0.6, t.radius)));
      const spread = t.height * (0.19 + hash2(i, 3, map.seed) * 0.05);
      crowns.setMatrixAt(i, m.compose(base, q, new THREE.Vector3(spread, t.height, spread)));
      const warm = hash2(i, 5, map.seed);
      crowns.setColorAt(i, tint.setRGB(0.85 + warm * 0.4, 0.9 + warm * 0.2, 0.85 + warm * 0.1));
    });
    for (const mesh of [trunks, crowns]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }
  return group;
}

/** Four drooping tiers, darker underneath. Unit height, unit radius at the widest tier. */
function createFoliage(): THREE.BufferGeometry {
  const tiers = [
    { y: 0.2, h: 0.36, r: 1 }, { y: 0.38, h: 0.32, r: 0.8 }, { y: 0.56, h: 0.28, r: 0.58 }, { y: 0.74, h: 0.27, r: 0.35 },
  ];
  const dark = new THREE.Color(PALETTE.pine).multiplyScalar(0.55);
  const light = new THREE.Color(PALETTE.pine).lerp(new THREE.Color(0x8f9a4a), 0.25);
  return mergeGeometries(tiers.map((tier, t) => {
    const cone = new THREE.ConeGeometry(tier.r, tier.h, 9, 1).toNonIndexed();
    cone.rotateY(t * 0.7).translate(0, tier.y + tier.h / 2, 0);
    const p = cone.getAttribute('position');
    const colours = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const radius = Math.hypot(p.getX(i), p.getZ(i));
      if (radius > tier.r * 0.5) {
        // Ragged skirt: the same rim point moves the same way in every triangle.
        const k = Math.round(Math.atan2(p.getZ(i), p.getX(i)) * 10);
        const s = 0.82 + hash2(k, t, 77) * 0.3;
        p.setXYZ(i, p.getX(i) * s, p.getY(i) - hash2(k, t, 78) * 0.05, p.getZ(i) * s);
      }
      c.copy(dark).lerp(light, Math.min(1, Math.max(0, (p.getY(i) - tier.y) / tier.h)) * 0.8 + t * 0.06);
      c.toArray(colours, i * 3);
    }
    cone.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    cone.deleteAttribute('uv');
    cone.computeVertexNormals();
    return cone;
  }));
}

function createWater(): THREE.Mesh {
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 238).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: PALETTE.water, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.78 }),
  );
  water.position.set(PROVING_GROUND.creekX, -0.42, 0);
  water.receiveShadow = true;
  return water;
}

function createSigns(map: GameMap): THREE.Group {
  const g = PROVING_GROUND;
  const signs: [string, number, number][] = [
    ['20°', g.climb20.x + 8.5, g.climb20.startZ - 3], ['30°', g.climb30.x + 9, g.climb30.startZ - 5],
    ['BUMPS', g.bumps.x + 3.4, g.bumps.startZ - 3], ['RAMPS', g.ramp.x + 4.2, g.ramp.z - 3],
    ['MUD', g.mud.minX - 1.2, -20], ['CREEK', g.creekX + 14, -20],
  ];
  const group = new THREE.Group();
  for (const [text, x, z] of signs) {
    const sign = createSign([text]);
    sign.position.set(x, heightAt(map, x, z), z);
    group.add(sign);
  }
  return group;
}
