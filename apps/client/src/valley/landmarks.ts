import { headingAt, heightAt, nearestSample, VALLEY, type ValleyMap } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, mix, positionGeometry, positionWorld, smoothstep, time, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSign } from '../render/signs.ts';
import { eye } from './scatter.ts';
import type { Sunlight } from './sunlight.ts';

const RED = 0xb5301f;
const DARK_RED = 0x7d2016;
const TIMBER = 0x8a6442;
const WHITE = 0xe6ddca;

/** Collects painted parts into one mesh. */
class Kit {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(shape: THREE.BufferGeometry, colour: number, shade: (y: number) => number = () => 1): this {
    const g = shape.index ? shape.toNonIndexed() : shape;
    g.deleteAttribute('uv');
    const p = g.getAttribute('position');
    const c = new THREE.Color(colour);
    const colours = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const s = shade(p.getY(i));
      colours.set([c.r * s, c.g * s, c.b * s], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    this.parts.push(g);
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, colour: number): this {
    return this.add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), colour);
  }

  /** Straight member between two points. */
  beam(from: THREE.Vector3, to: THREE.Vector3, thick: number, colour: number): this {
    const g = new THREE.BoxGeometry(thick, from.distanceTo(to), thick);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
    g.applyQuaternion(turn).translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    return this.add(g, colour);
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(mergeGeometries(this.parts), material);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
}

/** Height of the walkway, which clears the trees and the brow of the hill. */
const CABIN = 25;
const { halfBase } = VALLEY.tower;

/** Red steel fire lookout. Its legs match the solid ones in the map. */
function createTower(material: THREE.Material): THREE.Mesh {
  const kit = new Kit();
  const leg = (sx: number, sz: number, y: number): THREE.Vector3 => {
    const half = halfBase - (y / CABIN) * 0.9;
    return new THREE.Vector3(sx * half, y, sz * half);
  };
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  const floors = [0, 5.8, 11.2, 16.2, 20.8, CABIN - 0.4];
  corners.forEach(([sx, sz], c) => {
    const [nx, nz] = corners[(c + 1) % 4]!;
    kit.beam(leg(sx, sz, -1), leg(sx, sz, CABIN), 0.3, RED);
    for (let f = 0; f + 1 < floors.length; f++) {
      const [a, b] = [floors[f]!, floors[f + 1]!];
      kit.beam(leg(sx, sz, a), leg(nx, nz, b), 0.11, RED).beam(leg(nx, nz, a), leg(sx, sz, b), 0.11, RED);
      kit.beam(leg(sx, sz, b), leg(nx, nz, b), 0.15, DARK_RED);
    }
  });
  // Walkway, cabin with a band of windows, and a broad roof with a mast.
  const [deck, cabin] = [4.1, 2.75];
  kit.box(deck * 2, 0.26, deck * 2, 0, CABIN, 0, TIMBER);
  for (const [sx, sz] of corners) {
    kit.box(0.12, 1.2, 0.12, sx * (deck - 0.1), CABIN + 0.6, sz * (deck - 0.1), WHITE);
    kit.box(0.3, 3.5, 0.3, sx * cabin, CABIN + 1.8, sz * cabin, WHITE);
  }
  for (const s of [-1, 1]) {
    for (const y of [0.66, 1.2]) kit.box(deck * 2, 0.08, 0.08, 0, CABIN + y, s * (deck - 0.1), WHITE).box(0.08, 0.08, deck * 2, s * (deck - 0.1), CABIN + y, 0, WHITE);
  }
  const wide = cabin * 2;
  kit.box(wide, 1.5, wide, 0, CABIN + 0.85, 0, RED).box(wide - 0.2, 1.6, wide - 0.2, 0, CABIN + 2.35, 0, 0x1c2a30).box(wide + 0.1, 0.3, wide + 0.1, 0, CABIN + 3.3, 0, RED);
  for (const s of [-0.95, 0.95]) kit.box(0.12, 1.6, wide - 0.1, s, CABIN + 2.35, 0, WHITE).box(wide - 0.1, 1.6, 0.12, 0, CABIN + 2.35, s, WHITE);
  kit.add(new THREE.ConeGeometry(5.6, 2.6, 4).rotateY(Math.PI / 4).translate(0, CABIN + 4.7, 0), RED);
  kit.box(0.12, 4.6, 0.12, 0, CABIN + 8, 0, WHITE);
  // Ladder up the south side.
  for (const s of [-0.26, 0.26]) kit.beam(new THREE.Vector3(s, -0.5, -halfBase - 0.35), new THREE.Vector3(s, CABIN, -halfBase + 0.6), 0.08, WHITE);
  for (let y = 0; y < CABIN; y += 0.42) kit.box(0.52, 0.05, 0.05, 0, y, -halfBase - 0.33 + (y / CABIN) * 0.93, WHITE);
  return kit.mesh(material);
}

/** Ridge tent. Local +Z runs along the ridge. */
function tent(kit: Kit, x: number, y: number, z: number, colour: number): void {
  const [w, h, l] = [1.55, 1.65, 2.05];
  const corners = {
    a: [-w, 0, -l], b: [w, 0, -l], c: [0, h, -l + 0.1], d: [-w, 0, l], e: [w, 0, l], f: [0, h, l - 0.1],
  } as const;
  const face = (...points: (keyof typeof corners)[]): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap((p) => corners[p].map((v, i) => v + [x, y, z][i]!)), 3));
    g.computeVertexNormals();
    return g;
  };
  kit.add(face('a', 'd', 'c', 'd', 'f', 'c'), colour).add(face('b', 'c', 'e', 'e', 'c', 'f'), colour);
  kit.add(face('d', 'e', 'f'), colour, () => 0.85).add(face('a', 'c', 'b'), 0x2a2620);
  for (const s of [-1, 1]) kit.box(0.05, h + 0.12, 0.05, x, y + h / 2, z + s * (l - 0.08), TIMBER);
}

/** Tents, a table and a fire ring around the starting line. */
function createCamp(map: ValleyMap, material: THREE.Material): THREE.Group {
  const { camp } = VALLEY;
  const kit = new Kit();
  const ground = (dx: number, dz: number): number => heightAt(map, camp.x + dx, camp.z + dz);
  tent(kit, 19, ground(19, 6), 6, 0xc98a3a);
  tent(kit, 17, ground(17, -7), -7, 0x9c4a30);
  tent(kit, -20, ground(-20, -4), -4, 0x5f7a6a);
  const table = ground(-14, 2);
  kit.box(1.9, 0.07, 0.85, -14, table + 0.74, 2, TIMBER);
  for (const s of [-1, 1]) {
    kit.box(1.9, 0.06, 0.28, -14, table + 0.44, 2 + s * 0.72, TIMBER);
    kit.box(0.08, 0.78, 1.5, -14 + s * 0.72, table + 0.38, 2, TIMBER);
  }
  const [fx, fz] = [13, 14];
  const fire = ground(fx, fz);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    kit.add(new THREE.IcosahedronGeometry(0.17, 1).scale(1.1, 0.8, 1).translate(fx + Math.cos(a) * 0.72, fire + 0.06, fz + Math.sin(a) * 0.72), 0x6d675f);
  }
  for (const a of [0.3, 1.4, 2.5]) kit.add(new THREE.CylinderGeometry(0.07, 0.08, 1, 7).rotateZ(1.25).rotateY(a).translate(fx, fire + 0.14, fz), 0x2b2019);
  for (const [dx, dz, turn] of [[0, 2.1, 0], [-2, -0.5, 1.4], [2, -0.6, 1.8]] as const) {
    kit.add(new THREE.CylinderGeometry(0.2, 0.22, 1.7, 9).rotateZ(Math.PI / 2).rotateY(turn).translate(fx + dx, fire + 0.2, fz + dz), 0x6b4d34);
  }
  const group = new THREE.Group();
  const mesh = kit.mesh(material);
  mesh.position.set(camp.x, 0, camp.z);
  const embers = new THREE.Mesh(new THREE.CircleGeometry(0.42, 12).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(1.9, 0.5, 0.1) }));
  embers.position.set(camp.x + fx, fire + 0.07, camp.z + fz);
  group.add(mesh, embers);
  return group;
}

function createSigns(map: ValleyMap): THREE.Group {
  const [main, shortcut] = map.trails as [ValleyMap['trails'][number], ValleyMap['trails'][number]];
  const group = new THREE.Group();
  /** Stands beside the road `i` metres along, turned to face whoever is driving up it. */
  const place = (lines: string[], trail: typeof main, i: number, side: number, width: number): void => {
    const h = headingAt(trail, i);
    const [x, z] = [trail.x[i]! + h.z * side, trail.z[i]! - h.x * side];
    const sign = createSign(lines, width);
    sign.position.set(x, heightAt(map, x, z), z);
    sign.rotation.y = Math.atan2(h.x, h.z);
    group.add(sign);
  };
  const fork = nearestSample(main, shortcut.x[0]!, shortcut.z[0]!);
  // Positive offsets are to the driver's left.
  place(['LOOKOUT 2.4 KM', 'FORD AHEAD'], main, 34, -5.6, 2.3);
  place(['◂ SWITCHBACKS', 'GRAVEL 1.2 KM'], main, fork - 16, 5.8, 2.5);
  place(['SHORTCUT ▸', 'DEEP MUD'], main, fork - 10, -5.8, 2.2);
  place(['LOOKOUT'], main, main.count - 74, -5.8, 1.8);
  return group;
}

/** Lamp on the mast. It never shrinks below a few pixels, so the goal can be found from camp. */
function createBeacon(x: number, y: number, z: number): THREE.Mesh {
  const material = new THREE.MeshBasicNodeMaterial({ fog: false, transparent: true });
  const spot = vec3(x, y, z);
  const size = spot.sub(eye).length().mul(0.0032).max(0.22);
  const beat = time.mul(0.42).fract();
  const lit = smoothstep(0, 0.08, beat).mul(smoothstep(0.5, 0.2, beat));
  material.positionNode = positionGeometry.mul(size).mul(lit.mul(0.45).add(0.6)).add(spot);
  material.colorNode = mix(vec3(0.75, 0.05, 0.03), vec3(5, 0.7, 0.35), lit);
  const beacon = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), material);
  beacon.frustumCulled = false;
  return beacon;
}

export function createLandmarks(map: ValleyMap, sunlight: Sunlight): THREE.Group {
  const group = new THREE.Group();
  const painted = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05 });
  sunlight.shade(painted, false);
  const { tower } = VALLEY;
  // Red carries through the haze, so that the goal stands out from camp.
  const steel = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 });
  steel.emissiveNode = attribute<'vec3'>('color', 'vec3').mul(smoothstep(150, 800, positionWorld.sub(eye).length())).mul(0.9);
  sunlight.shade(steel, false);
  const lookout = createTower(steel);
  lookout.position.set(tower.x, heightAt(map, tower.x, tower.z), tower.z);
  group.add(createBeacon(lookout.position.x, lookout.position.y + CABIN + 10.4, lookout.position.z), lookout, createCamp(map, painted), createSigns(map));
  return group;
}
