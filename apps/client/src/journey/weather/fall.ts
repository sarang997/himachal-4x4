import type { Weather } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cross, float, fract, max, mix, normalize, positionGeometry, sin, smoothstep, uniform, uv, varying, vec3 } from 'three/tsl';
import type { Sky } from '../sky.ts';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

/** Metres along each side of the box of air around the camera that things fall through. It fits a whole number of times into a tile. */
const BOX = 32;
const TALL = 18;

interface Kind {
  readonly count: number;
  /** Fastest fall in m/s, and how far wind carries it along at full strength. */
  readonly fall: number;
  readonly carried: number;
  /** Width in metres, and the time that an eye blurs its movement over. */
  readonly wide: number;
  readonly blur: number;
  /** How much each one wanders about. */
  readonly wander: number;
  /** Metres away at which it fades out. */
  readonly far: number;
  readonly colour: readonly [number, number, number];
  readonly opacity: number;
}

const RAIN: Kind = { count: 7200, fall: 9.2, carried: 5.5, wide: 0.0088, blur: 0.042, wander: 0, far: 15.5, colour: [0.86, 0.92, 1], opacity: 0.52 };
const SNOW: Kind = { count: 4600, fall: 1.5, carried: 9, wide: 0.021, blur: 0.014, wander: 0.34, far: 15.5, colour: [1, 1, 1], opacity: 0.92 };
/** Grit, straw and scraps that a dust storm carries over the road. */
const GRIT: Kind = { count: 1100, fall: 0.35, carried: 19, wide: 0.013, blur: 0.02, wander: 0.5, far: 15, colour: [0.42, 0.29, 0.16], opacity: 0.6 };

/** One kind of thing that falls or blows past. Every piece is moved by the graphics card alone. */
class Shower {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly kind: Kind;
  private readonly gone = uniform(new THREE.Vector3());
  private readonly drift = uniform(new THREE.Vector3());
  private readonly rush = uniform(new THREE.Vector3());
  private readonly strength = uniform(0);

  constructor(kind: Kind, sky: Sky, seed: number) {
    this.kind = kind;
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.geometry.setAttribute('uv', quad.getAttribute('uv'));
    const seeds = new Float32Array(kind.count * 4);
    let s = seed;
    for (let i = 0; i < seeds.length; i++) seeds[i] = (s = (s * 16807) % 2147483647) / 2147483647;
    this.geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));

    const luck = attribute<'vec4'>('seed', 'vec4');
    const box = vec3(BOX, TALL, BOX);
    // Each piece keeps its place in the world while the box moves along with the camera.
    const pace = luck.w.mul(0.3).add(0.85);
    const free = luck.xyz.mul(box).add(this.gone.mul(pace)).sub(cameraPosition);
    const inside = fract(free.div(box)).sub(0.5).mul(box);
    const turn = luck.w.mul(6.283);
    const swing = vec3(sin(this.gone.y.mul(-1.1).add(turn.mul(3))), 0, sin(this.gone.y.mul(-0.83).add(turn.mul(5)))).mul(kind.wander);
    const place = inside.add(swing);
    const far = place.length();
    const away = this.rush.mul(kind.blur);
    const long = away.length();
    const axis = away.div(max(long, float(1e-4))) as unknown as Vec3;
    const side = normalize(cross(axis, normalize(place) as unknown as Vec3)) as unknown as Vec3;
    // Never thinner than about a pixel. Pieces that would be are fainter instead.
    const width = luck.y.mul(0.7).add(0.65).mul(kind.wide);
    const wide = max(width, far.mul(0.00125));
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    material.positionNode = place.add(cameraPosition).add(side.mul(positionGeometry.x.mul(wide))).add(axis.mul(positionGeometry.y.mul(long.add(wide))));
    const round = smoothstep(0.5, 0.15, uv().sub(0.5).length()) as Float;
    const streak = smoothstep(0.5, 0.1, uv().x.sub(0.5).abs()).mul(smoothstep(0.5, 0.25, uv().y.sub(0.5).abs())) as Float;
    const shape = kind.fall > 5 ? streak : mix(round, streak, varying(smoothstep(float(kind.wide).mul(1.5), float(kind.wide).mul(4), long)));
    const near = varying(smoothstep(0.35, 1.3, far).mul(smoothstep(kind.far, kind.far * 0.62, far)).mul(width.div(wide)));
    // The first pieces are always there, and the rest come as it falls harder.
    const there = varying(smoothstep(0, 0.12, this.strength.sub(luck.x.mul(0.88)))) as Float;
    material.colorNode = varying(sky.glimmer(vec3(...kind.colour) as unknown as Vec3, place.add(cameraPosition) as unknown as Vec3)) as unknown as Vec3;
    material.opacityNode = shape.mul(near).mul(there).mul(kind.opacity);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
    this.geometry.instanceCount = kind.count;
  }

  /** `strength` runs from 0 to 1. The wind blows toward (wx, wz), and the camera moves at `velocity`. */
  update(strength: number, wx: number, wz: number, velocity: THREE.Vector3, dt: number): void {
    this.mesh.visible = strength > 0.01;
    if (!this.mesh.visible) return;
    const { kind } = this;
    this.strength.value = strength;
    this.geometry.instanceCount = Math.ceil(kind.count * Math.min(1, strength + 0.14));
    this.drift.value.set(wx * kind.carried, -kind.fall, wz * kind.carried);
    this.gone.value.addScaledVector(this.drift.value, dt);
    // Whole turns of the slowest and fastest piece alike cannot be taken off, so the count only starts again far out.
    if (Math.abs(this.gone.value.y) > 60000) this.gone.value.set(0, 0, 0);
    this.rush.value.copy(this.drift.value).sub(velocity);
  }
}

/** Rain, snow and whatever a storm picks up, falling around the camera. */
export class Fall {
  readonly group = new THREE.Group();
  private readonly rain: Shower;
  private readonly snow: Shower;
  private readonly grit: Shower;
  private readonly last = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly step = new THREE.Vector3();
  private gust = 0;

  constructor(sky: Sky) {
    this.rain = new Shower(RAIN, sky, 48271);
    this.snow = new Shower(SNOW, sky, 69621);
    this.grit = new Shower(GRIT, sky, 16807);
    this.group.add(this.rain.mesh, this.snow.mesh, this.grit.mesh);
  }

  /** `open` is 0 under a roof. */
  update(weather: Weather, camera: THREE.Vector3, open: number, dt: number): void {
    if (dt > 0) {
      this.step.copy(camera).sub(this.last).divideScalar(dt);
      // Cuts and moves of the whole world are not movement.
      if (this.step.length() < 90) this.velocity.lerp(this.step, 1 - Math.exp(-14 * dt));
      this.gust += dt;
    }
    this.last.copy(camera);
    const swell = 0.75 + 0.25 * Math.sin(this.gust * 0.9) * Math.sin(this.gust * 0.37 + 1);
    const wind = weather.wind * swell;
    const [wx, wz] = [wind * 0.93, -wind * 0.37];
    this.rain.update(Math.min(1, weather.rain * 1.15) * open, wx, wz, this.velocity, dt);
    this.snow.update(Math.min(1, weather.snow * 1.15) * open, wx, wz, this.velocity, dt);
    this.grit.update(weather.dust * open, wx, wz, this.velocity, dt);
  }

  reveal(): void {
    for (const { mesh } of [this.rain, this.snow, this.grit]) mesh.visible = true;
  }
}
