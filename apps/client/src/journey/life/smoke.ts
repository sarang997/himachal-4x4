import type { JourneyDrive } from '@switchback/netcode';
import { hash2, REAL_HEIGHT, sitesOf, STOREY, smoothstep as ease } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, cameraWorldMatrix, float, fract, int, mix, positionGeometry, rotateUV, sin, smoothstep, texture, time, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { DETAIL } from '../../valley/detail.ts';
import type { Sky } from '../sky.ts';

type Vec3 = THREE.Node<'vec3'>;

const MOST = 210;
/** Metres that the player goes before fires are looked for again. */
const AGAIN = 60;

/** Puffs in the air at once, seconds that each lasts, metres across at the end, metres a second up, darkness and thickness. */
interface Fire { readonly puffs: number; readonly life: number; readonly size: number; readonly rise: number; readonly soot: number; readonly thick: number; readonly reach: number }
const KILN: Fire = { puffs: 26, life: 34, size: 15, rise: 1.5, soot: 0.62, thick: 0.4, reach: 2200 };
const KITCHEN: Fire = { puffs: 9, life: 9, size: 2.6, rise: 0.9, soot: 0.25, thick: 0.3, reach: 320 };
const HEARTH: Fire = { puffs: 9, life: 15, size: 3.4, rise: 0.75, soot: 0.12, thick: 0.34, reach: 300 };

/** Smoke of brick kilns, roadside kitchens and the hearths of cold villages. It costs nothing between one look around and the next. */
export class Smoke {
  readonly mesh: THREE.Mesh;
  private readonly drive: JourneyDrive;
  private readonly root = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly puff = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private readonly shape = new THREE.InstancedBufferGeometry();
  private readonly base = uniform(new THREE.Vector3());
  private readonly wind = uniform(new THREE.Vector2());
  private readonly from = { x: NaN, z: NaN, moves: -1, hour: -1 };
  private readonly middle = { x: 0, z: 0 };

  constructor(drive: JourneyDrive, detail: THREE.DataArrayTexture, sky: Sky) {
    this.drive = drive;
    const quad = new THREE.PlaneGeometry(2, 2);
    this.shape.index = quad.index;
    this.shape.setAttribute('position', quad.getAttribute('position'));
    this.shape.setAttribute('uv', quad.getAttribute('uv'));
    this.shape.setAttribute('root', this.root);
    this.shape.setAttribute('puff', this.puff);
    this.shape.instanceCount = 0;
    // `root`: where the fire burns, and the size of its puffs at the end. `puff`: place in the row, seconds, rise, and soot plus thickness.
    const root = attribute<'vec4'>('root', 'vec4');
    const puff = attribute<'vec4'>('puff', 'vec4');
    const luck = fract(puff.x.mul(17.31).add(root.x.mul(0.37)));
    const t = fract(time.div(puff.y).add(puff.x));
    const age = t.mul(puff.y);
    // Hot smoke climbs fast at first, and bends over as the wind takes it along.
    const up = puff.z.mul(age.mul(0.55).add(t.oneMinus().mul(t).mul(puff.y).mul(1.1)));
    const sway = vec3(sin(age.mul(0.7).add(luck.mul(6.3))), 0, sin(age.mul(0.53).add(luck.mul(11)))).mul(root.w.mul(0.1)).mul(t);
    const blown = vec3(this.wind.x, 0, this.wind.y).mul(age).mul(smoothstep(0, 0.35, t).mul(0.75).add(0.25));
    const size = root.w.mul(mix(float(0.07), float(1), t.pow(0.8))).mul(luck.mul(0.4).add(0.8)).mul(0.5);
    const centre = root.xyz.add(this.base).add(blown).add(sway).add(vec3(0, 1, 0).mul(up));
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.positionNode = centre.add(cameraWorldMatrix.mul(vec4(positionGeometry.xy.mul(size), 0, 0)).xyz);
    const soot = puff.w.floor().div(100);
    const tone = mix(vec3(0.74, 0.76, 0.8), vec3(0.17, 0.155, 0.145), soot);
    material.colorNode = varying(sky.glimmer(tone as unknown as Vec3, centre as unknown as Vec3));
    // Lumps from the shared sheet, and an edge that is always round.
    const at = rotateUV(uv(), varying(luck.mul(6.283).add(t.mul(1.3))), vec2(0.5, 0.5));
    const lumps = texture(detail, at.mul(0.42).add(varying(vec2(luck, luck.mul(3.1))))).depth(int(DETAIL.Mud)).w;
    const d = uv().sub(0.5).length().mul(2);
    const soft = smoothstep(1, 0.1, d.add(lumps.sub(0.5).mul(0.75).mul(smoothstep(0, 0.5, d)))).mul(smoothstep(1, 0.72, d));
    material.opacityNode = soft.mul(varying(puff.w.fract().mul(smoothstep(0, 0.07, t)).mul(t.oneMinus().pow(1.35))));
    this.mesh = new THREE.Mesh(this.shape, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  update(focus: { readonly x: number; readonly z: number }): void {
    const { roaming, weather } = this.drive;
    const { origin } = roaming;
    const { now, hour } = weather;
    const [x, z] = [focus.x + origin.x, focus.z + origin.z];
    const { from } = this;
    if (!(Math.hypot(x - from.x, z - from.z) < AGAIN) || Math.floor(hour * 2) !== from.hour) this.gather(x, z);
    this.base.value.set(this.middle.x - origin.x, 0, this.middle.z - origin.z);
    const speed = 0.35 + now.wind * 4.2;
    this.wind.value.set(speed * 0.83, speed * -0.55);
    this.mesh.visible = this.shape.instanceCount > 0 && now.rain < 0.75;
  }

  private gather(x: number, z: number): void {
    const { roaming, net, weather } = this.drive;
    const { hour, now } = weather;
    Object.assign(this.from, { x, z, moves: roaming.moves, hour: Math.floor(hour * 2) });
    this.middle.x = x;
    this.middle.z = z;
    let n = 0;
    const add = (fx: number, y: number, fz: number, fire: Fire, seed: number): void => {
      for (let k = 0; k < fire.puffs && n < MOST; k++) {
        this.root.setXYZW(n, fx - x, y, fz - z, fire.size * (0.85 + hash2(seed, 1, 771) * 0.3));
        this.puff.setXYZW(n, k / fire.puffs + hash2(seed, 2, 771), fire.life, fire.rise * (0.85 + hash2(seed, 3, 771) * 0.3), Math.round(fire.soot * 100) + fire.thick);
        n++;
      }
    };
    // Meals are cooked in the morning and in the evening, and it takes a fire to keep warm at night.
    const meal = Math.max(ease(5, 6.3, hour) * ease(10, 8.5, hour), ease(16.5, 18, hour) * ease(22.5, 21, hour));
    for (const site of sitesOf(net.land).within(x - KILN.reach, z - KILN.reach, x + KILN.reach, z + KILN.reach)) {
      const d = Math.hypot(site.x - x, site.z - z);
      if (site.kind === 'kiln' && d < KILN.reach && n < MOST * 0.6) add(site.x, site.y + 27, site.z, KILN, site.seed);
      else if ((site.kind === 'dhaba' || site.kind === 'highway-dhaba') && d < KITCHEN.reach && hour > 5 && hour < 23.5) add(site.x - site.hx * 3.4, site.y + 4.3, site.z - site.hz * 3.4, KITCHEN, site.seed);
    }
    const cold = ease(14, 4, now.warmth);
    const homes = roaming.tiles.flatMap((tile) => tile.things.homes.filter((h) => !h.shop && h.floors < 4 && h.y * REAL_HEIGHT > 1100 && hash2(h.seed, 5, 772) < 0.12 + 0.3 * meal * (0.4 + cold)));
    homes.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    for (const h of homes.slice(0, 9)) add(h.x - h.hx * h.deep * 0.2, h.y + h.floors * STOREY + 1.7, h.z - h.hz * h.deep * 0.2, HEARTH, h.seed);
    this.shape.instanceCount = n;
    this.root.needsUpdate = this.puff.needsUpdate = true;
  }
}
