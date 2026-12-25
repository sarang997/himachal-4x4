import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cross, float, max, normalize, positionGeometry, smoothstep, uv, varying, vec3 } from 'three/tsl';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

/** What the lights need to know about a vehicle. */
interface Lit { readonly name: string; readonly base: THREE.Matrix4; readonly distance: number; readonly braking: boolean }

/** The lamps that shine at this moment, for whatever they light up. */
export interface Shining {
  /** For each pair of headlamps: the bumper as x, y and z, the way it points over the land as x and z, how much that climbs, metres it reaches, and how bright it is. */
  readonly thrown: Float32Array;
  readonly beams: number;
  /** Place and size of each lamp in view, and its colour and brightness. */
  readonly places: Float32Array;
  readonly tones: Float32Array;
  readonly lamps: number;
}

/** Lights of other vehicles: the glare of their lamps, and what they throw on the road ahead. */
export class Beams {
  readonly group = new THREE.Group();
  private readonly glares: THREE.InstancedBufferAttribute;
  private readonly tones: THREE.InstancedBufferAttribute;
  private readonly glare: THREE.Mesh;
  private readonly shape = new THREE.InstancedBufferGeometry();
  private readonly at = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly thrown: Float32Array;
  private lamps = 0;
  private spots = 0;
  /** What was shining when the last frame was put together. */
  shining: Shining;

  constructor(vehicles: number) {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.shape.index = quad.index;
    this.shape.setAttribute('position', quad.getAttribute('position'));
    this.shape.setAttribute('uv', quad.getAttribute('uv'));
    this.glares = new THREE.InstancedBufferAttribute(new Float32Array(vehicles * 4 * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.tones = new THREE.InstancedBufferAttribute(new Float32Array(vehicles * 4 * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.shape.setAttribute('glare', this.glares);
    this.shape.setAttribute('tone', this.tones);
    this.shape.instanceCount = 0;

    // Each lamp is a soft disc that faces the camera, and stays visible from far away as lamps do.
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const spot = attribute<'vec4'>('glare', 'vec4');
    const tone = attribute<'vec4'>('tone', 'vec4');
    const gaze = cameraPosition.sub(spot.xyz);
    const far = gaze.length();
    const back = gaze.div(max(far, float(0.01))) as unknown as Vec3;
    const right = normalize(cross(vec3(0, 1, 0), back)) as unknown as Vec3;
    const up = cross(back, right) as unknown as Vec3;
    const size = spot.w.mul(far.mul(0.0032).add(0.34)) as Float;
    material.positionNode = spot.xyz.add(right.mul(positionGeometry.x.mul(size))).add(up.mul(positionGeometry.y.mul(size))).add(back.mul(0.25));
    const d = uv().sub(0.5).length().mul(2);
    const core = smoothstep(0.32, 0, d).mul(1.8).add(smoothstep(1, 0, d).pow(3).mul(0.55));
    // Air swallows them in the end.
    material.colorNode = varying(tone.xyz.mul(tone.w)).mul(core).mul(varying(far.mul(-1 / 900).exp()));
    this.glare = new THREE.Mesh(this.shape, material);
    this.glare.frustumCulled = false;
    this.glare.renderOrder = 4;
    this.group.add(this.glare);
    this.thrown = new Float32Array(vehicles * 8);
    this.shining = { thrown: this.thrown, beams: 0, places: this.glares.array as Float32Array, tones: this.tones.array as Float32Array, lamps: 0 };
  }

  add(ride: Lit, length: number, width: number, seen: boolean, power: number, camera: THREE.Vector3): void {
    const bike = ride.name === 'bike';
    const front = this.m.copy(ride.base).elements;
    const [fx, fz] = [front[8]!, front[10]!];
    const [px, py, pz] = [front[12]!, front[13]!, front[14]!];
    const toward = (camera.x - px) * fx + (camera.z - pz) * fz;
    if (seen) {
      const ahead = toward > 0;
      // Lamps shine one way, so at a glance from the side there is little to see.
      const facing = Math.abs(toward) / (Math.hypot(camera.x - px, camera.z - pz) || 1);
      const bright = power * (ahead ? 0.25 + 1.15 * facing ** 6 : (ride.braking ? 0.75 : 0.3) * (0.3 + 0.7 * facing));
      const high = ride.name === 'bus' || ride.name === 'lorry' ? 0.95 : bike ? 0.85 : 0.72;
      for (const side of bike ? [0] : [1, -1]) {
        this.at.set(side * width * 0.36, high, (ahead ? 1 : -1) * length * 0.5).applyMatrix4(ride.base);
        const i = this.lamps++;
        this.glares.setXYZW(i, this.at.x, this.at.y, this.at.z, ahead ? 1 : 0.55);
        if (ahead) this.tones.setXYZW(i, 1, 0.86, 0.62, bright);
        else this.tones.setXYZW(i, 1, 0.09, 0.05, bright);
      }
    }
    if (ride.distance > 260) return;
    const flat = Math.hypot(fx, fz) || 1;
    const nose = length * 0.5 - 0.3;
    this.thrown.set([px + fx * nose, py + front[9]! * nose, pz + fz * nose, fx / flat, fz / flat, front[9]! / flat, bike ? 15 : 24, power * (bike ? 0.5 : 0.8) * Math.max(0, 1 - ride.distance / 260)], this.spots++ * 8);
  }

  finish(): void {
    this.shape.instanceCount = this.lamps;
    this.glare.visible = this.lamps > 0;
    if (this.lamps > 0) this.glares.needsUpdate = this.tones.needsUpdate = true;
    this.shining = { ...this.shining, beams: this.spots, lamps: this.lamps };
    this.lamps = this.spots = 0;
  }

  /** Shows one of each, so that they are compiled before the drive starts. */
  reveal(): void {
    this.shape.instanceCount = 1;
    this.glare.visible = true;
  }

  dispose(): void {
    this.shape.dispose();
  }
}
