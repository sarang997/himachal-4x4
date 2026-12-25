import type { JourneyDrive } from '@switchback/netcode';
import { hash2, METRO, ROAD_STEP, type RoadLine } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, float, floor, fract, max, mix, normalize, positionGeometry, smoothstep, step, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { Climate, Sounding } from '../../render/scenery.ts';
import type { Surroundings } from '../flora/foliage.ts';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

const CARS = 6;
const TRAINS = 12;
/** Metres from one car to the next, and between the bogies of a car. */
const PITCH = 19.4;
const LONG = 18.7;
const WHEELS = 12.4;
/** Metres per second, how fast it gets there, and seconds at the end of the line. */
const PACE = 15;
const PULL = 0.8;
const PAUSE = 14;
/** Samples between two piers. The deck runs straight from one to the next. */
const PIERS = 7;
/** Metres from the middle of the deck to each track, and from the road up to the rails. */
const TRACK = 2.05;
const RAILS = METRO.height - 2.1 + 1.78;
const REACH = 1000;
const MOST = 48;

/** Half of the outline of a car, from under the floor up to the middle of the roof. */
const OUTLINE: readonly (readonly [number, number])[] = [[1.18, 0.62], [1.42, 0.98], [1.46, 1.7], [1.42, 2.95], [1.22, 3.42], [0.72, 3.68], [0, 3.76]];

/** One car, with +Z toward its outer end. */
function carShape(): THREE.BufferGeometry {
  const at: number[] = [];
  const face = (...p: (readonly [number, number, number])[]): void => {
    for (const k of [0, 1, 2, 0, 2, 3]) at.push(...p[k]!);
  };
  const h = LONG / 2;
  // The nose leans back a little toward the roof.
  const nose = (y: number): number => h - Math.max(0, y - 1.5) ** 2 * 0.07;
  for (const s of [1, -1]) {
    for (let k = 0; k + 1 < OUTLINE.length; k++) {
      const [[u0, y0], [u1, y1]] = [OUTLINE[k]!, OUTLINE[k + 1]!];
      const p: (readonly [number, number, number])[] = [[u0 * s, y0, nose(y0)], [u0 * s, y0, -h], [u1 * s, y1, -h], [u1 * s, y1, nose(y1)]];
      face(...(s > 0 ? p : p.reverse()));
      for (const end of [1, -1]) {
        const z = (y: number): number => (end > 0 ? nose(y) : -h);
        const q: (readonly [number, number, number])[] = [[0, y0, z(y0)], [u0 * s, y0, z(y0)], [u1 * s, y1, z(y1)], [0, y1, z(y1)]];
        face(...(s * end > 0 ? q : q.reverse()));
      }
    }
    // Bogies and what hangs between them.
    for (const [z0, z1] of [[-7.6, -4.8], [4.8, 7.6], [-3.6, 3.4]] as const) {
      const p: (readonly [number, number, number])[] = [[1.05 * s, 0.05, z1], [1.05 * s, 0.05, z0], [1.05 * s, 0.7, z0], [1.05 * s, 0.7, z1]];
      face(...(s > 0 ? p : p.reverse()));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Metres gone after some seconds of a run over `long` metres, from standing to standing. */
function gone(seconds: number, long: number): number {
  const ramp = PACE / PULL;
  const near = (PACE * ramp) / 2;
  const whole = (long - 2 * near) / PACE + 2 * ramp;
  if (seconds <= 0) return 0;
  if (seconds >= whole) return long;
  if (seconds < ramp) return (PULL * seconds * seconds) / 2;
  if (seconds > whole - ramp) return long - (PULL * (whole - seconds) ** 2) / 2;
  return near + (seconds - ramp) * PACE;
}

/** The elevated metro of Delhi: trains that run up and down the line above the highway all day and half the night. */
export class MetroView {
  readonly mesh: THREE.Mesh;
  readonly sounding: { -readonly [K in keyof Sounding]: Sounding[K] } = { kind: 'train', x: 0, y: -900, z: 0, strength: 0 };
  private readonly drive: JourneyDrive;
  private readonly line: RoadLine;
  private readonly places = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly ways = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly shape = new THREE.InstancedBufferGeometry();
  private readonly lit = uniform(0);
  private readonly first = Math.ceil(METRO.from / PIERS);
  private readonly last = Math.floor(METRO.to / PIERS);
  private clock = 40;
  private readonly luck = Array.from({ length: TRAINS * CARS }, (_, k) => hash2(k, 5, 731));
  private readonly a = { x: 0, y: 0, z: 0 };
  private readonly b = { x: 0, y: 0, z: 0 };

  constructor(drive: JourneyDrive, around: Surroundings) {
    this.drive = drive;
    this.line = drive.net.land.roads[0]!;
    const car = carShape();
    this.shape.setAttribute('position', car.getAttribute('position'));
    this.shape.setAttribute('normal', car.getAttribute('normal'));
    this.shape.setAttribute('place', this.places);
    this.shape.setAttribute('way', this.ways);
    this.shape.instanceCount = 0;

    // `way` holds the direction over the land, the climb, and what its outer end is: 0 a gangway, 1 a cab in front, 2 a cab behind.
    const place = attribute<'vec4'>('place', 'vec4');
    const way = attribute<'vec4'>('way', 'vec4');
    const turned = (v: Vec3): Vec3 => vec3(v.x.mul(way.y).add(v.z.mul(way.x)), v.y.add(v.z.mul(way.z)), v.z.mul(way.y).sub(v.x.mul(way.x))) as unknown as Vec3;
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.42, metalness: 0.35 });
    material.positionNode = turned(positionGeometry as unknown as Vec3).add(place.xyz);
    const normal = varying(turned(attribute<'vec3'>('normal', 'vec3') as unknown as Vec3)) as unknown as Vec3;
    const p = varying(positionGeometry) as unknown as Vec3;
    const side = varying(step(0.8, attribute<'vec3'>('normal', 'vec3').x.abs())) as unknown as Float;
    const front = varying(step(0.6, attribute<'vec3'>('normal', 'vec3').z)) as unknown as Float;
    const cab = varying(step(0.5, way.w)) as unknown as Float;
    const back = varying(step(1.5, way.w)) as unknown as Float;
    const seed = varying(place.w) as unknown as Float;
    // Four pairs of doors on each side, with windows between them.
    const along = p.z.div(4.55).add(0.5);
    const cell = floor(along);
    const u = fract(along).sub(0.5).mul(4.55);
    const inside = step(p.z.abs(), float(8.7));
    const door = step(u.abs(), float(0.66)).mul(inside);
    const pane = (half: number, low: number, high: number, at: Float): Float => smoothstep(half, half - 0.05, at.abs()).mul(smoothstep(low, low + 0.05, p.y)).mul(smoothstep(high, high - 0.05, p.y)) as unknown as Float;
    const doorGlass = pane(0.27, 1.75, 2.8, u.abs().sub(0.34) as unknown as Float).mul(door);
    const wide = pane(1.32, 1.78, 2.72, u.abs().sub(2.275).abs() as unknown as Float).mul(door.oneMinus()).mul(inside);
    const seam = smoothstep(0.03, 0.01, u.abs().sub(0.68).abs()).add(smoothstep(0.025, 0.008, u.abs())).min(1).mul(step(1.02, p.y)).mul(step(p.y, float(2.95))).mul(inside);
    const glass = doorGlass.add(wide).min(1).mul(side);
    const screen = pane(1.12, 1.85, 3.02, p.x).mul(front).mul(cab);
    const lamp = smoothstep(0.17, 0.12, vec2(p.x.abs().sub(0.98), p.y.sub(1.35)).length()).mul(front).mul(cab);
    const board = pane(0.7, 3.1, 3.34, p.x).mul(front).mul(cab);
    // Brushed steel, with a teal band under the windows and another along the roof.
    const band = step(1.22, p.y).mul(step(p.y, float(1.55))).add(step(2.98, p.y).mul(step(p.y, float(3.14)))).min(1);
    const steel = mix(vec3(0.56, 0.58, 0.6), vec3(0.03, 0.27, 0.3), band.mul(max(side, front.mul(cab))));
    const under = smoothstep(0.98, 0.9, p.y);
    const gangway = front.mul(cab.oneMinus()).add(step(p.z, float(-LONG / 2 + 0.03))).min(1);
    const body = mix(mix(steel, vec3(0.05, 0.05, 0.055), max(under, max(gangway, seam.mul(side).mul(0.75)))), vec3(0.02, 0.026, 0.03), max(glass, max(screen, board)));
    material.colorNode = body;
    material.roughnessNode = mix(float(0.42), float(0.12), max(glass, screen));
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
    // Inside, people stand in front of the lamps.
    const crowd = fract(cell.mul(7.13).add(floor(u.mul(2.6)).mul(3.77)).add(seed.mul(11.3)).add(p.x.sign()).sin().mul(437.5));
    const inner = mix(vec3(0.95, 0.98, 1), vec3(1, 0.9, 0.74), step(0.86, fract(seed.mul(5.7)))).mul(mix(float(0.34), float(1), smoothstep(crowd.mul(0.55).add(1.75), crowd.mul(0.55).add(1.95), p.y)));
    const glare = mix(vec3(1, 0.96, 0.86).mul(5), vec3(1, 0.05, 0.03).mul(1.9), back);
    material.emissiveNode = inner.mul(glass.mul(this.lit.mul(1.15).add(0.05))).add(vec3(1, 0.62, 0.16).mul(board.mul(0.9))).add(glare.mul(lamp.mul(this.lit.mul(0.8).add(0.35)))).add(body.mul(around.sky.beam(normal))) as unknown as Vec3;
    around.shade.shade(material, true);
    this.mesh = new THREE.Mesh(this.shape, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.visible = false;
  }

  update(focus: { readonly x: number; readonly z: number }, climate: Climate, hour: number, dt: number): void {
    this.clock += dt;
    const { origin } = this.drive.roaming;
    const { line, sounding } = this;
    const [wx, wz] = [focus.x + origin.x, focus.z + origin.z];
    sounding.strength = 0;
    // Nobody is near the line for most of a journey.
    const middle = Math.round((METRO.from + METRO.to) / 2);
    const span = ((METRO.to - METRO.from) / 2) * ROAD_STEP + REACH;
    this.mesh.visible = Math.abs(line.x[middle]! - wx) < span && Math.abs(line.z[middle]! - wz) < span && (hour > 5 || hour < 0.6);
    if (!this.mesh.visible) return;
    this.lit.value = 0.12 + 0.88 * Math.max(climate.dark, climate.dim * 0.8);
    const from = this.first * PIERS * ROAD_STEP + (CARS * PITCH) / 2 + 2;
    const long = this.last * PIERS * ROAD_STEP - (CARS * PITCH) / 2 - 2 - from;
    const leg = (long - PACE * (PACE / PULL)) / PACE + 2 * (PACE / PULL) + PAUSE;
    let n = 0;
    let least = 420;
    for (let t = 0; t < TRAINS; t++) {
      const phase = (this.clock + (t * leg * 2) / TRAINS) % (leg * 2);
      const way = phase < leg ? 1 : -1;
      const seconds = phase % leg;
      const run = gone(seconds, long);
      const middleOf = way > 0 ? from + run : from + long - run;
      const speed = (gone(seconds + 0.1, long) - run) * 10;
      for (let c = 0; c < CARS && n < MOST; c++) {
        const s = middleOf + (c - (CARS - 1) / 2) * PITCH;
        const i = Math.round(s / ROAD_STEP);
        if (Math.abs(line.x[i]! - wx) > REACH || Math.abs(line.z[i]! - wz) > REACH) continue;
        // They come in on one track and leave on the other, over the points before the platform.
        const since = way > 0 ? s - from : from + long - s;
        const cross = Math.min(1, Math.max(0, (since - 90) / 60));
        const track = way * TRACK * (cross * cross * (3 - 2 * cross) * 2 - 1);
        this.rail(s + WHEELS / 2, track, this.a);
        this.rail(s - WHEELS / 2, track, this.b);
        const { a, b } = this;
        const flip = c < CARS / 2 ? -1 : 1;
        const flat = Math.hypot(a.x - b.x, a.z - b.z) || 1;
        const [x, y, z] = [(a.x + b.x) / 2 - origin.x, (a.y + b.y) / 2, (a.z + b.z) / 2 - origin.z];
        const outer = c === 0 || c === CARS - 1;
        this.places.setXYZW(n, x, y, z, this.luck[t * CARS + c]!);
        this.ways.setXYZW(n, ((a.x - b.x) / flat) * flip, ((a.z - b.z) / flat) * flip, ((a.y - b.y) / flat) * flip, outer ? (flip === way ? 1 : 2) : 0);
        n++;
        const d = Math.hypot(x - focus.x, z - focus.z);
        if (d >= least) continue;
        least = d;
        sounding.x = x;
        sounding.y = y;
        sounding.z = z;
        sounding.strength = Math.min(1, speed / PACE);
      }
    }
    this.shape.instanceCount = n;
    this.mesh.visible = n > 0;
    for (const at of [this.places, this.ways]) {
      at.clearUpdateRanges();
      at.addUpdateRange(0, n * 4);
      at.needsUpdate = true;
    }
  }

  /** A place on the rails, in the world. The deck goes straight from pier to pier. */
  private rail(s: number, aside: number, out: { x: number; y: number; z: number }): void {
    const { line } = this;
    const at = s / ROAD_STEP / PIERS;
    const k = Math.min(this.last - 1, Math.max(this.first, Math.floor(at)));
    const f = at - k;
    const [i, j] = [k * PIERS, (k + 1) * PIERS];
    out.x = (line.x[i]! + line.hz[i]! * aside) * (1 - f) + (line.x[j]! + line.hz[j]! * aside) * f;
    out.y = line.y[i]! * (1 - f) + line.y[j]! * f + RAILS;
    out.z = (line.z[i]! - line.hx[i]! * aside) * (1 - f) + (line.z[j]! - line.hx[j]! * aside) * f;
  }
}
