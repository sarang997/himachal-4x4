import type { JourneyDrive } from '@switchback/netcode';
import { hash2, smoothstep as ease } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, cos, float, mix, normalize, positionGeometry, sin, step, time, uniform, varying, vec3 } from 'three/tsl';
import type { Climate } from '../../render/scenery.ts';
import type { Sky } from '../sky.ts';

type Vec3 = THREE.Node<'vec3'>;

const EACH = 8;
/** Metres from which bright cloth in the sky can still be seen. */
const REACH = 3200;
/** Metres from the pilot up to the canopy. */
const LINES = 6.6;
const COLOURS: readonly (readonly [number, number, number])[] = [[0.85, 0.09, 0.05], [0.95, 0.5, 0.03], [0.05, 0.3, 0.75], [0.93, 0.78, 0.06], [0.1, 0.55, 0.22], [0.8, 0.1, 0.42], [0.05, 0.55, 0.62], [0.88, 0.88, 0.84]];

/** A canopy of cells above a pilot in a harness, flying toward +Z. `part` is 0 for cloth, 1 for lines and 2 for the pilot, and `cell` counts from the middle. */
function gliderShape(): THREE.BufferGeometry {
  const [position, part, cell]: [number[], number[], number[]] = [[], [], []];
  type P = readonly [number, number, number];
  const face = (kind: number, c: number, ...p: P[]): void => {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      position.push(...p[k]!);
      part.push(kind);
      cell.push(c);
    }
  };
  const CELLS = 14;
  // The canopy hangs in an arc, and narrows toward its tips.
  const rib = (k: number): { x: number; y: number; lead: number; trail: number; fat: number } => {
    const u = (k / CELLS) * 2 - 1;
    const a = u * 1.02;
    const taper = Math.sqrt(Math.max(0.05, 1 - (u * 0.94) ** 2));
    return { x: Math.sin(a) * 5.1, y: LINES + (Math.cos(a) - 1) * 4.6, lead: 0.35 + taper * 1.0, trail: 0.35 - taper * 1.5, fat: 0.4 * taper };
  };
  for (let k = 0; k < CELLS; k++) {
    const [p, q] = [rib(k), rib(k + 1)];
    const c = Math.abs(k - (CELLS - 1) / 2);
    const top = (r: typeof p, f: number): P => [r.x * (1 + (f < 0.6 ? 0.03 : 0)), r.y + r.fat * (f < 0.3 ? 0.55 : f < 0.7 ? 1 : 0), r.lead + (r.trail - r.lead) * f];
    for (const [f, g] of [[0, 0.3], [0.3, 0.65], [0.65, 1]] as const) face(0, c, top(p, f), top(q, f), top(q, g), top(p, g));
    face(0, c, [q.x, q.y, q.lead - 0.12], [p.x, p.y, p.lead - 0.12], [p.x, p.y, p.trail], [q.x, q.y, q.trail]);
    face(1, c, [q.x, q.y, q.lead - 0.12], [q.x, q.y + q.fat * 0.55, q.lead], [p.x, p.y + p.fat * 0.55, p.lead], [p.x, p.y, p.lead - 0.12]);
    if (k % 3 !== 1) continue;
    for (const z of [0.55, -0.35]) {
      const side = p.x < 0 ? -0.22 : 0.22;
      face(1, 0, [p.x, p.y, p.lead * 0.5 + z * 0.6], [p.x + 0.035, p.y, p.lead * 0.5 + z * 0.6], [side + 0.012, 0.75, 0.05], [side, 0.75, 0.05]);
    }
  }
  const box = (x: number, y: number, z: number, w: number, h: number, d: number): void => {
    const [a, b, c] = [w / 2, h / 2, d / 2];
    face(2, 0, [x - a, y - b, z + c], [x + a, y - b, z + c], [x + a, y + b, z + c], [x - a, y + b, z + c]);
    face(2, 0, [x + a, y - b, z - c], [x - a, y - b, z - c], [x - a, y + b, z - c], [x + a, y + b, z - c]);
    face(2, 0, [x + a, y - b, z + c], [x + a, y - b, z - c], [x + a, y + b, z - c], [x + a, y + b, z + c]);
    face(2, 0, [x - a, y - b, z - c], [x - a, y - b, z + c], [x - a, y + b, z + c], [x - a, y + b, z - c]);
    face(2, 0, [x - a, y + b, z + c], [x + a, y + b, z + c], [x + a, y + b, z - c], [x - a, y + b, z - c]);
  };
  // Seat, body, head and the legs stretched out in front.
  box(0, 0.02, -0.12, 0.52, 0.5, 0.62);
  box(0, 0.45, -0.1, 0.42, 0.6, 0.3);
  box(0, 0.88, -0.05, 0.26, 0.28, 0.27);
  box(0, -0.05, 0.55, 0.34, 0.2, 0.9);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
  geometry.setAttribute('cell', new THREE.Float32BufferAttribute(cell, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/** Paragliders that ride the warm air above Billing and the Solang valley on fair days. */
export class Paragliders {
  readonly mesh: THREE.Mesh;
  private readonly drive: JourneyDrive;
  /** Middles of the places that they circle over, in the world. */
  private readonly sites: { readonly x: number; readonly z: number }[] = [];
  private readonly base = uniform(new THREE.Vector3());

  constructor(drive: JourneyDrive, sky: Sky) {
    this.drive = drive;
    const { land } = drive.net;
    const seek = (id: string, part: number): void => {
      const line = land.roads.find((r) => r.id === id);
      const i = line ? Math.round((line.count - 1) * part) : 0;
      if (line) this.sites.push({ x: line.x[i]!, z: line.z[i]! });
    };
    // They take off above Billing and land at Bir.
    seek('billing', 0.93);
    seek('billing', 0.35);
    for (const name of ['Solang', 'Dhundi']) {
      const place = land.data.places.find((p) => p.name.startsWith(name));
      if (place) this.sites.push({ x: place.x, z: place.z });
    }
    const shape = gliderShape();
    const geometry = new THREE.InstancedBufferGeometry();
    for (const name of ['position', 'normal', 'part', 'cell']) geometry.setAttribute(name, shape.getAttribute(name));
    const count = this.sites.length * EACH;
    const [round, pace, hue] = [new Float32Array(count * 4), new Float32Array(count * 4), new Float32Array(count * 3)];
    const first = this.sites[0] ?? { x: 0, z: 0 };
    this.sites.forEach((site, s) => {
      for (let k = 0; k < EACH; k++) {
        const n = s * EACH + k;
        const r = (m: number): number => hash2(n, m, 781);
        const [x, z] = [site.x + (r(0) - 0.5) * 420, site.z + (r(1) - 0.5) * 420];
        const wide = 26 + r(2) * 46;
        // Never lower than the highest ground that they fly around.
        let ground = land.smoothAt(x, z);
        for (let a = 0; a < 8; a++) ground = Math.max(ground, land.smoothAt(x + Math.sin(a * 0.785) * wide * 1.3, z + Math.cos(a * 0.785) * wide * 1.3));
        round.set([x - first.x, ground + 26 + r(3) ** 1.3 * 130, z - first.z, wide], n * 4);
        pace.set([(9.5 / wide) * (r(4) < 0.4 ? -1 : 1), r(5) * 6.283, r(6) * 40, r(7)], n * 4);
        hue.set(COLOURS[Math.floor(r(8) * COLOURS.length)]!, n * 3);
      }
    });
    geometry.setAttribute('round', new THREE.InstancedBufferAttribute(round, 4));
    geometry.setAttribute('pace', new THREE.InstancedBufferAttribute(pace, 4));
    geometry.setAttribute('hue', new THREE.InstancedBufferAttribute(hue, 3));
    geometry.instanceCount = count;
    const ring = attribute<'vec4'>('round', 'vec4');
    const way = attribute<'vec4'>('pace', 'vec4');
    const a = time.mul(way.x).add(way.y);
    const turn = way.x.sign();
    // Leaning into the turn, with the pilot swinging a little below.
    const lean = turn.mul(-0.36).add(sin(time.mul(0.9).add(way.z)).mul(0.05));
    const [s, c] = [sin(lean), cos(lean)];
    const p = positionGeometry;
    const heading = vec3(cos(a).mul(turn), 0, sin(a).mul(turn).negate());
    const left = vec3(heading.z, 0, heading.x.negate());
    const frame = (v: Vec3): Vec3 => left.mul(v.x.mul(c).sub(v.y.mul(s))).add(vec3(0, 1, 0).mul(v.y.mul(c).add(v.x.mul(s)))).add(heading.mul(v.z)) as unknown as Vec3;
    // Warm air lifts them on one side of the circle, and lets them sink on the other.
    const spot = ring.xyz.add(this.base).add(vec3(sin(a).mul(ring.w), sin(a.add(way.z)).mul(2.2).add(sin(time.mul(0.05).add(way.z)).mul(9)), cos(a).mul(ring.w)));
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.positionNode = spot.add(frame(p as unknown as Vec3));
    const kind = varying(attribute<'float'>('part', 'float'));
    const cloth = step(kind, float(0.5));
    const pilot = step(1.5, kind);
    const cell = varying(attribute<'float'>('cell', 'float'));
    const hues = varying(attribute<'vec3'>('hue', 'vec3'));
    const stripe = step(4.6, cell).mul(step(cell, float(5.6))).add(step(cell, float(1))).min(1);
    const paint = mix(hues, mix(vec3(0.86, 0.86, 0.83), hues.zxy, varying(step(0.6, way.w))), stripe);
    const colour = mix(mix(vec3(0.1, 0.1, 0.11), paint, cloth), mix(vec3(0.05, 0.055, 0.07), hues.mul(0.5), 0.3), pilot);
    const normal = normalize(varying(frame(attribute<'vec3'>('normal', 'vec3') as unknown as Vec3)));
    // Sunlight glows through the cloth from above.
    const lit = sky.shine(colour as unknown as Vec3, normal as unknown as Vec3, float(1) as unknown as THREE.Node<'float'>, float(1) as unknown as THREE.Node<'float'>);
    material.colorNode = lit.add(sky.shine(colour.mul(cloth).mul(0.42) as unknown as Vec3, normal.negate() as unknown as Vec3, float(1) as unknown as THREE.Node<'float'>, float(0) as unknown as THREE.Node<'float'>));
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  update(focus: { readonly x: number; readonly z: number }, climate: Climate): void {
    const { roaming, weather } = this.drive;
    const { origin } = roaming;
    const { now, hour } = weather;
    const [x, z] = [focus.x + origin.x, focus.z + origin.z];
    const fair = ease(8, 8.6, hour) * ease(18.2, 17.4, hour) * (climate.rain < 0.05 && now.snow < 0.05 && now.wind < 0.62 && now.thunder < 0.1 && now.fog < 0.4 ? 1 : 0);
    this.mesh.visible = fair > 0 && this.sites.some((s) => Math.hypot(s.x - x, s.z - z) < REACH);
    const first = this.sites[0];
    if (this.mesh.visible && first) this.base.value.set(first.x - origin.x, 0, first.z - origin.z);
  }
}
