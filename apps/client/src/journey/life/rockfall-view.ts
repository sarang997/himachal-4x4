import type { JourneyDrive } from '@switchback/netcode';
import { ROCK_SIZES, rockReach, type Slide } from '@switchback/sim';
import { drynessAt, hash2, valueNoise } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, cross, int, mix, normalGeometry, normalize, positionGeometry, smoothstep, texture, uniform, uniformArray, varying, vec2, vec3, vec4 } from 'three/tsl';
import { Particles } from '../../render/particles.ts';
import type { Climate } from '../../render/scenery.ts';
import { DETAIL } from '../../valley/detail.ts';
import type { Surroundings } from '../flora/foliage.ts';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

const STONES = 96;
/** Seconds for which small stones come down. */
const TRICKLE = 4.8;
/** Seconds that dust can hang in the air. */
const SETTLES = 9;

/** Every rock of the pool in one mesh. Each corner knows which rock it belongs to. */
function rockMesh(): THREE.BufferGeometry {
  const ball = new THREE.IcosahedronGeometry(1, 3).getAttribute('position');
  const [position, normal, which]: [number[], number[], number[]] = [[], [], []];
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  ROCK_SIZES.forEach((size, rock) => {
    const corner = (v: THREE.Vector3, k: number): THREE.Vector3 => {
      v.fromBufferAttribute(ball, k).normalize();
      const rough = valueNoise(v.x * 3.1 + rock * 7, v.y * 3.1 + v.z * 2.7, 91) - 0.5;
      return v.multiplyScalar(size * rockReach(rock, v.x, v.y, v.z) * (1 + rough * 0.09));
    };
    for (let k = 0; k < ball.count; k += 3) {
      corner(a, k); corner(b, k + 1); corner(c, k + 2);
      n.crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
      for (const v of [a, b, c]) {
        position.push(v.x, v.y, v.z);
        normal.push(n.x, n.y, n.z);
        which.push(rock);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('which', new THREE.Float32BufferAttribute(which, 1));
  return geometry;
}

/** Colour of freshly broken stone, damp in the rain. */
function stone(detail: THREE.DataArrayTexture, around: Surroundings, at: Vec3, own: Vec3, normal: Vec3, luck: Float, dry: Float): Vec3 {
  const face = own.x.abs().greaterThan(own.z.abs()).select(at.zy, at.xy);
  const grain = texture(detail, vec2(mix(face, at.xz, smoothstep(0.6, 0.8, own.y.abs()))).div(1.7)).depth(int(DETAIL.Rock));
  const grey = mix(vec3(0.2, 0.19, 0.175), vec3(0.37, 0.35, 0.32), luck);
  const ochre = mix(vec3(0.3, 0.22, 0.15), vec3(0.43, 0.35, 0.26), luck);
  // Earth still clings to one side.
  const earth = smoothstep(0.35, 0.8, own.y.add(grain.w.sub(0.5))).mul(0.55);
  const colour = mix(mix(grey, ochre, dry), vec3(0.2, 0.145, 0.095), earth).mul(grain.x.mul(1.3).add(0.4)).mul(around.state.wet.mul(-0.42).add(1));
  return mix(colour, vec3(0.86, 0.9, 0.95), around.state.lying.mul(smoothstep(0.4, 0.8, normal.y)).mul(0.8)) as unknown as Vec3;
}

/** Rocks that come down on the road, with the small stones and the dust that run ahead of them. */
export class RockfallView {
  readonly group = new THREE.Group();
  private readonly drive: JourneyDrive;
  private readonly rocks: THREE.Mesh;
  private readonly stones: THREE.Mesh;
  private readonly dust = new Particles();
  private readonly places = ROCK_SIZES.map(() => new THREE.Vector4(0, -900, 0, 0));
  private readonly turns = ROCK_SIZES.map(() => new THREE.Vector4(0, 0, 0, 1));
  private readonly dry = uniform(0);
  /** Place and size of every small stone, how it moves, and whether it still does. */
  private readonly spots = new THREE.InstancedBufferAttribute(new Float32Array(STONES * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly speeds = new Float32Array(STONES * 3);
  private readonly rolling = new Uint8Array(STONES);
  private readonly heard = ROCK_SIZES.map(() => 0);
  private readonly origin = { x: 0, z: 0 };
  private readonly tint = new THREE.Color();
  private seen: Slide | null = null;
  private loosened = 0;
  private busy = 0;
  private owed = 0;
  private clock = 0;

  constructor(drive: JourneyDrive, detail: THREE.DataArrayTexture, around: Surroundings) {
    this.drive = drive;
    const which = attribute<'float'>('which', 'float');
    const spot = uniformArray(this.places, 'vec4').element(int(which.add(0.5))) as unknown as THREE.Node<'vec4'>;
    const turn = uniformArray(this.turns, 'vec4').element(int(which.add(0.5))) as unknown as THREE.Node<'vec4'>;
    const spun = (v: Vec3): Vec3 => v.add(cross(turn.xyz, cross(turn.xyz, v).add(v.mul(turn.w))).mul(2)) as unknown as Vec3;
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
    material.positionNode = spun(positionGeometry as unknown as Vec3).mul(spot.w).add(spot.xyz);
    const normal = varying(spun(normalGeometry as unknown as Vec3)) as unknown as Vec3;
    const luck = varying(which.mul(0.377).fract()) as unknown as Float;
    const colour = stone(detail, around, varying(positionGeometry.add(vec3(which, which.mul(1.7), 0))) as unknown as Vec3, varying(normalGeometry) as unknown as Vec3, normal, luck, this.dry as unknown as Float);
    material.colorNode = colour;
    material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
    material.emissiveNode = colour.mul(around.sky.beam(normal)) as unknown as Vec3;
    around.shade.shade(material, true);
    this.rocks = new THREE.Mesh(rockMesh(), material);
    this.rocks.castShadow = this.rocks.receiveShadow = true;

    const chip = new THREE.IcosahedronGeometry(1, 0);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', chip.getAttribute('position'));
    geometry.setAttribute('normal', chip.getAttribute('normal'));
    geometry.setAttribute('spot', this.spots);
    geometry.instanceCount = STONES;
    this.gather();
    const lies = attribute<'vec4'>('spot', 'vec4');
    const small = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0, flatShading: true });
    // They turn over as they go, and no two are alike.
    const roll = lies.x.add(lies.z).mul(5).add(lies.w.mul(90));
    const [s, c] = [roll.sin(), roll.cos()];
    const flat = positionGeometry.mul(vec3(1, lies.w.mul(37).fract().mul(0.4).add(0.45), 0.8));
    small.positionNode = vec3(flat.x.mul(c).add(flat.y.mul(s)), flat.y.mul(c).sub(flat.x.mul(s)), flat.z).mul(lies.w).add(lies.xyz);
    const shade = varying(lies.w.mul(61).fract()) as unknown as Float;
    const chipColour = mix(mix(vec3(0.24, 0.225, 0.2), vec3(0.4, 0.31, 0.21), this.dry), vec3(0.17, 0.13, 0.09), shade.mul(0.7)).mul(around.state.wet.mul(-0.4).add(1)) as unknown as Vec3;
    small.colorNode = chipColour;
    small.emissiveNode = chipColour.mul(around.sky.beam(vec3(0, 1, 0) as unknown as Vec3)) as unknown as Vec3;
    around.shade.shade(small, true);
    this.stones = new THREE.Mesh(geometry, small);
    this.stones.receiveShadow = true;
    for (const mesh of [this.rocks, this.stones, this.dust.mesh]) {
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.group.add(mesh);
    }
  }

  /** Has everything compiled before the first stone falls. */
  reveal(): void {
    this.rocks.visible = this.stones.visible = this.dust.mesh.visible = true;
  }

  /** `floor` finds the ground at a place in the scene. */
  update(climate: Climate, night: number, floor: (x: number, z: number) => number, now: number, dt: number): void {
    const { rockfall, roaming, clock } = this.drive;
    const { slide } = rockfall;
    this.clock = now;
    const [dx, dz] = [this.origin.x - roaming.origin.x, this.origin.z - roaming.origin.z];
    if (dx !== 0 || dz !== 0) this.shift(dx, dz);
    if (slide !== this.seen) this.meet(slide);
    this.rocks.visible = this.stones.visible = slide !== null;
    this.dust.mesh.visible = slide !== null && now < this.busy;
    if (!slide) return;

    // Dust is lit by whatever light there is, and rain lays it.
    const light = 0.05 + 0.95 * (1 - night) * (1 - climate.rain * 0.35);
    const powder = 1 - 0.72 * climate.wet;
    const dry = this.dry.value;
    this.tint.setRGB(0.42 + dry * 0.1, 0.375 + dry * 0.05, 0.32).multiplyScalar(light);
    const alpha = clock.alpha;
    rockfall.rocks.forEach((rock, k) => {
      const place = this.places[k]!;
      if (!rock.here) return void place.set(0, -900, 0, 0);
      const p = rock.pose;
      const mix = (n: number): number => p[n + 7]! + (p[n]! - p[n + 7]!) * alpha;
      place.set(mix(0), mix(1), mix(2), 1);
      // Two ticks are close enough to blend straight across.
      const sign = p[3]! * p[10]! + p[4]! * p[11]! + p[5]! * p[12]! + p[6]! * p[13]! < 0 ? -1 : 1;
      const blend = (n: number): number => p[n + 7]! * sign + (p[n]! - p[n + 7]! * sign) * alpha;
      this.turns[k]!.set(blend(3), blend(4), blend(5), blend(6)).normalize();
      const speed = Math.hypot(rock.v.x, rock.v.y, rock.v.z);
      if (rock.knocks !== this.heard[k]) {
        this.heard[k] = rock.knocks;
        for (let n = 0; n < 1 + rock.blow * 6; n++) this.puff(place.x, place.y - rock.size * 0.6, place.z, 1.1 + rock.blow * 2.6, 0.5 + rock.size * 2.4, powder * (0.24 + rock.blow * 0.4), rock.v.x * 0.25, rock.v.z * 0.25);
      } else if (!rock.asleep && speed > 2 && Math.random() < dt * 9) this.puff(place.x, place.y - rock.size * 0.4, place.z, 0.5, 0.5 + rock.size * 1.6, powder * 0.2, rock.v.x * 0.35, rock.v.z * 0.35);
    });
    if (slide.age < TRICKLE) {
      this.owed += dt * (slide.age < 1.3 ? 26 : 13);
      for (; this.owed >= 1; this.owed--) this.loosen(slide, powder);
    }
    // Whatever still trembles after that has come to rest.
    if (slide.age < TRICKLE + 7) this.roll(floor, dt);
    this.dust.update(now);
  }

  /** Puts every small stone away, with no size at all. */
  private gather(): void {
    for (let k = 0; k < STONES; k++) this.spots.setXYZW(k, 0, -900, 0, 0);
    this.spots.needsUpdate = true;
  }

  private meet(slide: Slide | null): void {
    this.seen = slide;
    this.heard.fill(0);
    this.loosened = this.owed = 0;
    this.rolling.fill(0);
    this.gather();
    if (!slide) return;
    const { x, z } = this.drive.roaming.toWorld(slide);
    this.dry.value = drynessAt(x, z);
    this.busy = this.clock + TRICKLE + SETTLES;
  }

  /** Lets one more small stone go, somewhere along the edge. */
  private loosen(slide: Slide, powder: number): void {
    const { x, y, z, dx, dz, strength } = slide;
    const r = Math.random;
    const along = (r() + r() - 1) * (4 + 5 * strength);
    const [px, pz] = [x + dz * along, z - dx * along];
    if (r() < 0.75) this.puff(px, y - 0.4, pz, 1.4, 1.6 + r() * 2.4, powder * 0.34, dx * 1.6, dz * 1.6);
    if (this.loosened >= STONES) return;
    const k = this.loosened++;
    const quick = 1.5 + r() * 3;
    this.spots.setXYZW(k, px, y + 0.25, pz, 0.022 + r() ** 2.2 * 0.085);
    this.speeds.set([dx * quick + (r() - 0.5) * 1.6, r() * 1.2, dz * quick + (r() - 0.5) * 1.6], k * 3);
    this.rolling[k] = 1;
  }

  /** Small stones hop down the slope on their own simple paths. */
  private roll(floor: (x: number, z: number) => number, dt: number): void {
    const [at, v] = [this.spots.array as Float32Array, this.speeds];
    const step = Math.min(dt, 1 / 30);
    let moved = false;
    for (let k = 0; k < this.loosened; k++) {
      if (!this.rolling[k]) continue;
      moved = true;
      const [p, q] = [k * 4, k * 3];
      v[q + 1]! -= 9.81 * step;
      at[p]! += v[q]! * step;
      at[p + 1]! += v[q + 1]! * step;
      at[p + 2]! += v[q + 2]! * step;
      const [x, z] = [at[p]!, at[p + 2]!];
      const y = floor(x, z) + at[p + 3]! * 0.45;
      if (at[p + 1]! > y) continue;
      const [gx, gz] = [(floor(x + 0.4, z) - floor(x - 0.4, z)) / 0.8, (floor(x, z + 0.4) - floor(x, z - 0.4)) / 0.8];
      const l = Math.hypot(gx, 1, gz);
      const [nx, ny, nz] = [-gx / l, 1 / l, -gz / l];
      const into = v[q]! * nx + v[q + 1]! * ny + v[q + 2]! * nz;
      at[p + 1] = y;
      if (into < 0) {
        const keep = 0.8 + hash2(k, 3, 721) * 0.1;
        v[q] = (v[q]! - into * nx) * keep - into * nx * 0.32;
        v[q + 1] = (v[q + 1]! - into * ny) * keep - into * ny * 0.32;
        v[q + 2] = (v[q + 2]! - into * nz) * keep - into * nz * 0.32;
      }
      if (ny > 0.9 && Math.hypot(v[q]!, v[q + 1]!, v[q + 2]!) < 0.55) this.rolling[k] = 0;
    }
    if (moved) this.spots.needsUpdate = true;
  }

  private puff(x: number, y: number, z: number, spread: number, size: number, opacity: number, vx: number, vz: number): void {
    if (opacity < 0.03) return;
    const r = Math.random;
    const wind = this.drive.weather.now.wind;
    this.dust.emit({ x: x + (r() - 0.5) * spread, y: y + r() * 0.4, z: z + (r() - 0.5) * spread, vx: vx + (r() - 0.5) * spread * 1.6 + wind, vy: 0.4 + r() * spread * 0.8, vz: vz + (r() - 0.5) * spread * 1.6, life: 2.2 + r() * 3.4 + size * 0.5, size: size * (0.8 + r() * 0.7), gravity: 0.05, opacity }, this.tint, this.clock);
  }

  private shift(dx: number, dz: number): void {
    const { origin } = this.drive.roaming;
    this.origin.x = origin.x;
    this.origin.z = origin.z;
    const at = this.spots.array as Float32Array;
    for (let k = 0; k < this.loosened; k++) {
      at[k * 4]! += dx;
      at[k * 4 + 2]! += dz;
    }
    this.spots.needsUpdate = true;
    this.dust.shift(dx, dz);
  }
}
