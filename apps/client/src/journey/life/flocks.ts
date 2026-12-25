import type { JourneyDrive } from '@switchback/netcode';
import { hash2, REAL_HEIGHT, smoothstep as ease } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { abs, attribute, cos, float, mix, positionGeometry, sin, smoothstep, time, uniform, varying, vec3 } from 'three/tsl';
import type { Climate, Sounding } from '../../render/scenery.ts';
import type { Sky } from '../sky.ts';

type Vec3 = THREE.Node<'vec3'>;

/** Metres along one side of a square of land that can hold one flock, and squares around the player in each direction. */
const SQUARE = 340;
const AROUND = 2;
const MOST = 110;

interface Kind {
  readonly many: readonly [number, number];
  /** Metres above the ground, and across the circles that they fly. */
  readonly high: readonly [number, number];
  readonly wide: readonly [number, number];
  /** Metres a second, half the width of the wings, beats a second, and the share of time spent beating them. */
  readonly pace: number;
  readonly size: number;
  readonly beat: number;
  readonly busy: number;
  /** How far each strays from the middle of the flock. */
  readonly loose: number;
  readonly colour: readonly [number, number, number];
}

const KITE: Kind = { many: [3, 6], high: [45, 120], wide: [16, 44], pace: 7.5, size: 0.95, beat: 2.2, busy: 0.08, loose: 24, colour: [0.05, 0.036, 0.024] };
const EAGLE: Kind = { many: [1, 3], high: [70, 170], wide: [34, 80], pace: 11, size: 1.5, beat: 1.5, busy: 0.04, loose: 40, colour: [0.04, 0.03, 0.022] };
const CROW: Kind = { many: [6, 11], high: [9, 30], wide: [16, 60], pace: 8.5, size: 0.52, beat: 3.6, busy: 0.85, loose: 22, colour: [0.012, 0.012, 0.015] };
const PARAKEET: Kind = { many: [7, 12], high: [8, 20], wide: [60, 110], pace: 14, size: 0.3, beat: 6.5, busy: 0.95, loose: 7, colour: [0.06, 0.26, 0.035] };
const CHOUGH: Kind = { many: [7, 13], high: [18, 70], wide: [14, 46], pace: 9, size: 0.46, beat: 2.7, busy: 0.4, loose: 16, colour: [0.01, 0.01, 0.012] };

/** What flies over a place at a real height in metres. */
function kindAt(real: number, luck: number): Kind | null {
  if (real > 3000) return luck < 0.3 ? CHOUGH : luck < 0.42 ? EAGLE : null;
  if (real > 700) return luck < 0.2 ? KITE : luck < 0.32 ? EAGLE : luck < 0.45 ? CROW : null;
  return luck < 0.2 ? KITE : luck < 0.42 ? CROW : luck < 0.62 ? PARAKEET : null;
}

/** Birds wherever the player is: each square of land has its own, and the graphics card flies them. */
export class Flocks {
  readonly mesh: THREE.Mesh;
  readonly sounding: { -readonly [K in keyof Sounding]: Sounding[K] } = { kind: 'birds', x: 0, y: -900, z: 0, strength: 0 };
  private readonly drive: JourneyDrive;
  private readonly round = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly pace = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly shape = new THREE.InstancedBufferGeometry();
  /** Where the squares are measured from, in the scene. */
  private readonly base = uniform(new THREE.Vector3());
  private readonly awake = uniform(1);
  private readonly corner = { x: NaN, z: NaN };
  private readonly voices: { x: number; y: number; z: number }[] = [];

  constructor(drive: JourneyDrive, sky: Sky) {
    this.drive = drive;
    // Half a wing is an arm and a hand, with fingers at the tip; the body is a thin diamond with a tail.
    const wing = (s: number): number[] => [
      0.05 * s, 0, 0.17, 0.05 * s, 0, -0.13, 0.44 * s, 0, 0.23, 0.44 * s, 0, 0.23, 0.05 * s, 0, -0.13, 0.42 * s, 0, -0.1,
      0.44 * s, 0, 0.23, 0.42 * s, 0, -0.1, 0.84 * s, 0, 0.12, 0.84 * s, 0, 0.12, 0.42 * s, 0, -0.1, 0.8 * s, 0, -0.04,
      0.84 * s, 0, 0.12, 0.8 * s, 0, -0.04, 1.02 * s, 0, -0.02,
    ];
    const body = [0.06, 0, 0.1, 0, 0.02, 0.36, -0.06, 0, 0.1, 0.06, 0, 0.1, -0.06, 0, 0.1, 0, 0, -0.32, 0, 0, -0.2, 0.13, 0, -0.5, -0.13, 0, -0.5];
    this.shape.setAttribute('position', new THREE.Float32BufferAttribute([...wing(1), ...wing(-1), ...body], 3));
    this.shape.setAttribute('round', this.round);
    this.shape.setAttribute('pace', this.pace);
    this.shape.setAttribute('look', this.look);
    this.shape.instanceCount = 0;
    const ring = attribute<'vec4'>('round', 'vec4');
    const way = attribute<'vec4'>('pace', 'vec4');
    const look = attribute<'vec4'>('look', 'vec4');
    // `pace`: radians a second, starting angle, size and luck. `look`: colour, and beats a second plus the share of time for them.
    const a = time.mul(way.x).add(way.y).add(sin(time.mul(0.21).add(way.w)).mul(0.5));
    const turn = way.x.sign();
    const p = positionGeometry.mul(way.z).mul(this.awake);
    const share = look.w.fract();
    const beating = smoothstep(share.oneMinus().sub(0.12), share.oneMinus().add(0.05), sin(time.mul(0.37).add(way.w.mul(1.7))).mul(0.5).add(0.5));
    const flap = sin(time.mul(look.w.floor().mul(0.6283)).add(way.w.mul(3)).add(abs(positionGeometry.x).mul(-0.9)));
    const lift = abs(p.x).mul(mix(float(0.16), flap.mul(0.66), beating)).add(p.x.mul(turn).mul(-0.4));
    const heading = vec3(cos(a).mul(turn), 0, sin(a).mul(turn).negate());
    const left = vec3(heading.z, 0, heading.x.negate());
    const wave = way.w.mul(0.7).add(time.mul(0.31));
    const wander = vec3(sin(wave).mul(ring.w).mul(0.22), sin(wave.mul(1.63)).mul(ring.w).mul(0.07), cos(wave.mul(1.21)).mul(ring.w).mul(0.22));
    const spot = ring.xyz.add(this.base).add(wander).add(vec3(sin(a).mul(ring.w), 0, cos(a).mul(ring.w)));
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.positionNode = spot.add(left.mul(p.x)).add(heading.mul(p.z)).add(vec3(0, 1, 0).mul(lift.add(p.y)));
    material.colorNode = varying(sky.glimmer(look.xyz as unknown as Vec3, spot as unknown as Vec3));
    this.mesh = new THREE.Mesh(this.shape, material);
    this.mesh.frustumCulled = false;
  }

  update(focus: { readonly x: number; readonly z: number }, climate: Climate, wind: number): void {
    const { origin } = this.drive.roaming;
    // They sleep at night and sit out heavy rain.
    this.awake.value = ease(0.55, 0.25, climate.dark) * ease(0.5, 0.25, climate.rain) * ease(0.6, 0.35, climate.snow) * ease(0.95, 0.8, wind);
    this.mesh.visible = this.awake.value > 0.02;
    this.sounding.strength = 0;
    if (!this.mesh.visible) return;
    const [cx, cz] = [Math.floor((focus.x + origin.x) / SQUARE), Math.floor((focus.z + origin.z) / SQUARE)];
    if (cx !== this.corner.x || cz !== this.corner.z) this.gather(cx, cz);
    this.base.value.set(cx * SQUARE - origin.x, 0, cz * SQUARE - origin.z);
    let least = 170;
    for (const v of this.voices) {
      const [x, z] = [v.x + this.base.value.x, v.z + this.base.value.z];
      const d = Math.hypot(x - focus.x, z - focus.z);
      if (d >= least) continue;
      least = d;
      this.sounding.x = x;
      this.sounding.y = v.y;
      this.sounding.z = z;
      this.sounding.strength = this.awake.value;
    }
  }

  /** Finds the flocks of the squares around the player. */
  private gather(cx: number, cz: number): void {
    this.corner.x = cx;
    this.corner.z = cz;
    this.voices.length = 0;
    const { land } = this.drive.net;
    let n = 0;
    for (let j = -AROUND; j <= AROUND; j++) {
      for (let i = -AROUND; i <= AROUND; i++) {
        const [a, b] = [cx + i, cz + j];
        const r = (k: number): number => hash2(a, b, 741 + k);
        const [x, z] = [(a + r(0)) * SQUARE, (b + r(1)) * SQUARE];
        const ground = land.smoothAt(x, z);
        const real = ground * REAL_HEIGHT;
        const kind = kindAt(real, r(2));
        if (!kind) continue;
        const pick = ([from, to]: readonly [number, number], u: number): number => from + (to - from) * u;
        const many = Math.round(pick(kind.many, r(3)));
        const high = ground + pick(kind.high, r(4));
        const wide = pick(kind.wide, r(5));
        const way = r(6) < 0.5 ? -1 : 1;
        const together = kind.loose < 10;
        if (kind !== KITE && kind !== EAGLE) this.voices.push({ x: x - cx * SQUARE, y: high, z: z - cz * SQUARE });
        for (let k = 0; k < many && n < MOST; k++) {
          const q = (m: number): number => hash2(a * 31 + k, b * 17 + m, 761) - 0.5;
          const around = wide * (together ? 1 + q(3) * 0.12 : 0.7 + (q(3) + 0.5) * 0.7);
          this.round.setXYZW(n, x - cx * SQUARE + q(0) * kind.loose, high + q(1) * kind.loose * 0.7, z - cz * SQUARE + q(2) * kind.loose, around);
          // Those that fly together keep their places.
          this.pace.setXYZW(n, ((kind.pace / wide) * way) * (together ? 1 : 0.85 + (q(4) + 0.5) * 0.3), r(7) * 6.283 + (together ? q(5) * 0.35 : q(5) * 6.283), kind.size * (0.9 + (q(6) + 0.5) * 0.25), together ? r(8) * 6 + q(7) * 0.4 : (q(7) + 0.5) * 60);
          this.look.setXYZW(n, ...kind.colour, Math.round(kind.beat * 10) + kind.busy);
          n++;
        }
      }
    }
    this.shape.instanceCount = n;
    for (const at of [this.round, this.pace, this.look]) at.needsUpdate = true;
  }
}
