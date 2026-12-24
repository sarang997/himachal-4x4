import { GATE_POST, gatePosts, heightAt, type Checkpoint, type GameMap } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, positionGeometry, sin, time, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from './palette.ts';

/** Traditional order of prayer flags: sky, air, fire, water and earth. */
const FLAGS = [0x2f6aa8, 0xe9e4d6, 0xb8322a, 0x3f8550, 0xdba92f].map((c) => new THREE.Color(c));
const SPACING = 0.46;
const SAG = 1.15;

/** Checkpoint gates: bamboo posts with a line of prayer flags, and a marker over the next one. */
export class Gates {
  readonly group = new THREE.Group();
  private readonly marker: THREE.Mesh;
  private readonly spots: THREE.Vector3[];

  constructor(map: GameMap) {
    const posts: THREE.BufferGeometry[] = [];
    const flags: THREE.BufferGeometry[] = [];
    for (const gate of map.checkpoints) buildGate(map, gate, posts, flags);
    const bamboo = new THREE.Mesh(mergeGeometries(posts), new THREE.MeshStandardMaterial({ color: PALETTE.timber, roughness: 0.8 }));

    const cloth = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.95, vertexColors: true });
    const loose = attribute<'float'>('loose', 'float');
    const phase = positionGeometry.x.mul(1.7).add(positionGeometry.z.mul(1.3));
    const gust = sin(time.mul(1.1).add(phase.mul(0.15))).mul(0.5).add(0.9);
    cloth.positionNode = positionGeometry.add(vec3(0.16, 0.05, -0.2).mul(sin(time.mul(5.2).add(phase.mul(2))).mul(0.6).add(0.5)).mul(loose).mul(gust));
    const bunting = new THREE.Mesh(mergeGeometries(flags), cloth);
    for (const mesh of [bamboo, bunting]) mesh.castShadow = true;

    const amber = new THREE.MeshBasicMaterial({ color: 0xf0b64a, transparent: true, opacity: 0.92 });
    this.marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.42).scale(1, 1.5, 1), amber);
    this.spots = map.checkpoints.map((g) => new THREE.Vector3(g.x, heightAt(map, g.x, g.z) + 5.4, g.z));
    this.group.add(bamboo, bunting, this.marker);
  }

  update(next: number, now: number): void {
    const spot = this.spots[next];
    // Nothing is left to point at after the last one.
    this.marker.visible = spot !== undefined;
    if (!spot) return;
    this.marker.position.copy(spot);
    this.marker.position.y += Math.sin(now * 2.2) * 0.18;
    this.marker.rotation.y = now * 1.4;
  }
}

function buildGate(map: GameMap, gate: Checkpoint, posts: THREE.BufferGeometry[], flags: THREE.BufferGeometry[]): void {
  const tops = gatePosts(gate).map(({ x, z }) => {
    const y = heightAt(map, x, z);
    posts.push(new THREE.CylinderGeometry(GATE_POST.radius * 0.7, GATE_POST.radius, GATE_POST.height + 0.4, 8).translate(x, y + GATE_POST.height / 2 - 0.2, z));
    return new THREE.Vector3(x, y + GATE_POST.height - 0.1, z);
  });
  const [a, b] = tops as [THREE.Vector3, THREE.Vector3];
  const at = (t: number): THREE.Vector3 => a.clone().lerp(b, t).setY(THREE.MathUtils.lerp(a.y, b.y, t) - SAG * 4 * t * (1 - t));
  const line = new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => at(i / 8)));
  posts.push(new THREE.TubeGeometry(line, 32, 0.012, 4));

  const count = Math.floor(a.distanceTo(b) / SPACING);
  for (let i = 1; i < count; i++) {
    const t = i / count;
    const from = at(t - 0.4 / count);
    const to = at(t + 0.4 / count);
    const cloth = new THREE.PlaneGeometry(1, 1, 2, 3);
    const p = cloth.getAttribute('position');
    const loose = new Float32Array(p.count);
    const colours = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) {
      const u = p.getX(k) + 0.5;
      const drop = 0.5 - p.getY(k);
      const v = from.clone().lerp(to, u);
      p.setXYZ(k, v.x, v.y - drop * 0.42, v.z);
      loose[k] = drop * drop;
      FLAGS[i % FLAGS.length]!.toArray(colours, k * 3);
    }
    cloth.setAttribute('loose', new THREE.BufferAttribute(loose, 1));
    cloth.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    cloth.computeVertexNormals();
    flags.push(cloth);
  }
}
