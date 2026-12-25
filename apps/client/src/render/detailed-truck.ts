import { STATIC_LENGTH, TUNING, WHEEL_POSITIONS, type TruckPose } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { attribute, float, mix, mx_noise_float, normalGeometry, positionGeometry, smoothstep, step, texture, uniform, vec3 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { PALETTE } from './palette.ts';
import type { TruckView } from './truck-view.ts';

const PARTS = ['body', 'glass', 'wheel', 'hub', 'axle', 'spring', 'body_low', 'wheel_low'] as const;
type Part = (typeof PARTS)[number];

/** Objects on this layer cast shadows but are not drawn. */
export const SHADOW_LAYER = 1;
/** Beyond this many metres the low-detail body and wheels are drawn. */
const LOW_DETAIL_DISTANCE = 32;

export interface TruckAsset {
  readonly geometry: Readonly<Record<Part, THREE.BufferGeometry>>;
  readonly body: THREE.Material;
  readonly parts: THREE.Material;
  readonly glass: THREE.Material;
}

/** Per-truck look, read by the shared materials for each object they draw. */
class Look {
  readonly colour: THREE.Color;
  /** Brightness of the head, stop, reverse and amber lamps. */
  readonly lamps = new THREE.Vector4(1.1, 0.12, 0, 0.12);
  dust = 0.3;
  /** Water on the bodywork, and snow on whatever faces up. */
  readonly soaked = new THREE.Vector2();
  dim = 0;

  constructor(colour: number) {
    this.colour = new THREE.Color(colour);
  }
}

const NEUTRAL = new Look(0x888888);
const lookOf = (frame: { object: THREE.Object3D | null }): Look => (frame.object?.userData.look as Look | undefined) ?? NEUTRAL;

/** Loads the modelled truck. `reflections` lights the paint, glass and metal. */
export async function loadTruckAsset(reflections: THREE.Texture, base = '/models/'): Promise<TruckAsset> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [gltf, occlusion] = await Promise.all([loader.loadAsync(`${base}truck.glb`), new THREE.TextureLoader().loadAsync(`${base}truck-ao.webp`)]);
  // glTF texture coordinates start at the top left.
  occlusion.flipY = false;
  occlusion.anisotropy = 4;
  occlusion.channel = 0;
  gltf.scene.updateMatrixWorld(true);
  const geometry: Partial<Record<Part, THREE.BufferGeometry>> = {};
  gltf.scene.traverse((o) => {
    if (o instanceof THREE.Mesh && (PARTS as readonly string[]).includes(o.name)) geometry[o.name as Part] = o.geometry as THREE.BufferGeometry;
  });
  for (const part of PARTS) if (!geometry[part]) throw new Error(`truck.glb has no "${part}" mesh`);
  return { geometry: geometry as Record<Part, THREE.BufferGeometry>, ...createMaterials(occlusion, reflections) };
}

/** One set of materials serves every truck, so extra trucks add no pipelines. */
function createMaterials(occlusion: THREE.Texture, reflections: THREE.Texture): Pick<TruckAsset, 'body' | 'parts' | 'glass'> {
  const colour = uniform(new THREE.Color()).onObjectUpdate((frame) => lookOf(frame).colour);
  const lamps = uniform(new THREE.Vector4()).onObjectUpdate((frame) => lookOf(frame).lamps);
  const dust = uniform(0).onObjectUpdate((frame) => lookOf(frame).dust);
  const soaked = uniform(new THREE.Vector2()).onObjectUpdate((frame) => lookOf(frame).soaked);
  const base = attribute<'vec3'>('color', 'vec3');
  const surface = attribute<'vec3'>('_surface', 'vec3');
  const roughness = surface.x;
  const metal = surface.y;
  const kind = surface.z;
  const isPaint = step(0.5, kind).mul(step(kind, 1.5));
  const isLamp = step(1.5, kind);
  const dustColour = new THREE.Color(PALETTE.gravel).multiplyScalar(0.8);

  const body = new THREE.MeshStandardNodeMaterial({ envMap: reflections, envMapIntensity: 0.75 });
  const shade = texture(occlusion).r;
  const patches = mx_noise_float(positionGeometry.mul(4.2)).mul(0.5).add(0.5);
  // Dust gathers low down and in sheltered corners.
  const low = smoothstep(-0.1, 1.15, positionGeometry.y).oneMinus();
  const film = low.mul(low).mul(0.85).add(shade.oneMinus().mul(0.35)).add(0.06).mul(patches.mul(0.7).add(0.55)).mul(dust).mul(isLamp.oneMinus()).clamp(0, 0.92);
  const clean = mix(base, colour, isPaint);
  // Snow settles on level parts first and grows into patches.
  const crust = smoothstep(0.55, 0.9, normalGeometry.y).mul(smoothstep(0.75, 0.35, patches.mul(0.6).add(soaked.y.oneMinus().mul(0.75)))).mul(smoothstep(0, 0.15, soaked.y)).mul(isLamp.oneMinus());
  body.colorNode = mix(mix(clean, vec3(dustColour.r, dustColour.g, dustColour.b), film).mul(shade.mul(0.35).add(0.65)).mul(soaked.x.mul(-0.2).add(1)), vec3(0.86, 0.9, 0.95), crust);
  body.aoNode = shade;
  body.roughnessNode = mix(mix(roughness, float(0.95), film).mul(soaked.x.mul(-0.45).add(1)), float(0.8), crust);
  body.metalnessNode = metal.mul(isLamp.oneMinus()).mul(film.oneMinus()).mul(crust.oneMinus());
  const level = mix(mix(mix(lamps.x, lamps.y, step(0.5, metal)), lamps.z, step(1.5, metal)), lamps.w, step(2.5, metal));
  body.emissiveNode = base.mul(isLamp).mul(level);

  const parts = new THREE.MeshStandardNodeMaterial({ envMap: reflections, envMapIntensity: 0.6 });
  const grime = dust.mul(0.42).mul(mx_noise_float(positionGeometry.mul(9)).mul(0.5).add(0.75)).clamp(0, 0.8);
  parts.colorNode = mix(base, vec3(dustColour.r, dustColour.g, dustColour.b), grime);
  parts.roughnessNode = mix(roughness, float(0.95), grime).mul(soaked.x.mul(-0.4).add(1));
  parts.metalnessNode = metal.mul(grime.oneMinus());

  const glass = new THREE.MeshStandardNodeMaterial({ envMap: reflections, envMapIntensity: 1.2, transparent: true, depthWrite: false, metalness: 0 });
  glass.colorNode = mix(vec3(0.02, 0.03, 0.032), vec3(dustColour.r, dustColour.g, dustColour.b), dust.mul(0.25));
  glass.roughnessNode = mix(float(0.05), float(0.5), dust.mul(0.5));
  glass.opacityNode = dust.mul(0.2).add(0.42);
  return { body, parts, glass };
}

const SPRING_X = 0.5;
const SPRING_TOP = 0.28;
const FLIP = new THREE.Matrix4().makeRotationY(Math.PI);
const FORWARD = new THREE.Vector3(0, 0, 1);

/** The modelled 4x4. Wheels, hubs, axles and springs are instanced, and move with the simulation. */
export class DetailedTruck implements TruckView {
  readonly root = new THREE.Group();
  private readonly look: Look;
  private readonly body: THREE.Mesh;
  private readonly bodyLow: THREE.Mesh;
  private readonly wheels: THREE.InstancedMesh;
  private readonly wheelsLow: THREE.InstancedMesh;
  private readonly hubs: THREE.InstancedMesh;
  private readonly axles: THREE.InstancedMesh;
  private readonly springs: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly spin = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3(1, 1, 1);
  private readonly euler = new THREE.Euler();

  constructor(asset: TruckAsset, colour: number) {
    this.look = new Look(colour);
    const g = asset.geometry;
    this.body = this.add(new THREE.Mesh(g.body, asset.body));
    this.bodyLow = this.add(new THREE.Mesh(g.body_low, asset.body));
    this.wheels = this.instances(g.wheel, asset.parts, 5);
    this.wheelsLow = this.instances(g.wheel_low, asset.parts, 5);
    this.wheelsLow.instanceMatrix = this.wheels.instanceMatrix;
    this.hubs = this.instances(g.hub, asset.parts, 4);
    this.axles = this.instances(g.axle, asset.parts, 2);
    this.springs = this.instances(g.spring, asset.parts, 4);
    const glass = this.add(new THREE.Mesh(g.glass, asset.glass));
    glass.renderOrder = 2;
    // Shadows come from the low-detail meshes, which cost a fraction and look the same.
    for (const mesh of [this.bodyLow, this.wheelsLow]) {
      mesh.castShadow = true;
      mesh.layers.set(SHADOW_LAYER);
    }
    // The spare faces backwards on its carrier.
    this.wheels.setMatrixAt(4, this.m.makeRotationY(Math.PI / 2).setPosition(0, 0.6, -2.055));
  }

  pose(pose: TruckPose): void {
    this.root.position.copy(pose.position);
    this.root.quaternion.copy(pose.rotation);
    this.look.lamps.x = 1.1 + this.look.dim * 3;
    this.look.lamps.y = (pose.braking ? 2.6 : 0.12) + this.look.dim * 0.8;
    this.look.lamps.z = pose.reversing ? 2 : 0.02;

    for (let axle = 0; axle < 2; axle++) {
      const left = STATIC_LENGTH - pose.wheels[axle * 2]!.suspensionLength;
      const right = STATIC_LENGTH - pose.wheels[axle * 2 + 1]!.suspensionLength;
      // Solid axles lean with their wheels, which makes articulation easy to read.
      const lean = Math.atan2(left - right, TUNING.trackWidth);
      const z = WHEEL_POSITIONS[axle * 2]!.z;
      this.s.set(1, 1, 1);
      this.m.compose(this.p.set(0, (left + right) / 2, z), this.q.setFromAxisAngle(FORWARD, lean), this.s);
      this.axles.setMatrixAt(axle, this.m);
      for (let side = 0; side < 2; side++) {
        const i = axle * 2 + side;
        const wheel = pose.wheels[i]!;
        const place = WHEEL_POSITIONS[i]!;
        const y = side === 0 ? left : right;
        this.euler.set(0, wheel.steer, lean, 'ZYX');
        this.m.compose(this.p.set(place.x, y, place.z), this.q.setFromEuler(this.euler), this.s);
        this.spin.makeRotationX(wheel.spin).premultiply(this.m);
        // The modelled face points left, so right-hand parts are turned around.
        if (side === 1) {
          this.spin.multiply(FLIP);
          this.m.multiply(FLIP);
        }
        this.wheels.setMatrixAt(i, this.spin);
        this.hubs.setMatrixAt(i, this.m);
        const x = place.x > 0 ? SPRING_X : -SPRING_X;
        const foot = (left + right) / 2 + (x / TUNING.trackWidth) * (left - right) + 0.03;
        this.m.makeScale(1, Math.max(0.05, SPRING_TOP - foot), 1).setPosition(x, foot, place.z);
        this.springs.setMatrixAt(i, this.m);
      }
    }
    for (const mesh of [this.wheels, this.hubs, this.axles, this.springs]) mesh.instanceMatrix.needsUpdate = true;
  }

  setDust(amount: number): void {
    this.look.dust = amount;
  }

  setWeather(wet: number, snow: number, dim: number): void {
    this.look.soaked.set(wet, snow);
    this.look.dim = dim;
  }

  setDistance(metres: number): void {
    const low = metres > LOW_DETAIL_DISTANCE;
    if (low === !this.body.visible) return;
    for (const mesh of [this.body, this.wheels, this.hubs, this.springs]) mesh.visible = !low;
    for (const mesh of [this.bodyLow, this.wheelsLow]) {
      if (low) mesh.layers.enable(0);
      else mesh.layers.set(SHADOW_LAYER);
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    // Geometry and materials belong to the shared asset.
    for (const mesh of [this.wheels, this.wheelsLow, this.hubs, this.axles, this.springs]) mesh.dispose();
  }

  private add<T extends THREE.Mesh>(mesh: T): T {
    mesh.receiveShadow = true;
    mesh.userData.look = this.look;
    this.root.add(mesh);
    return mesh;
  }

  private instances(geometry: THREE.BufferGeometry, material: THREE.Material, count: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Fixed bounds that always contain the wheels, instead of a scan every frame.
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.2, 0), 2.8);
    return this.add(mesh);
  }
}
