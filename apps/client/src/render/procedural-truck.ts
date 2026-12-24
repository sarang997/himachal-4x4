import { STATIC_LENGTH, TUNING, WHEEL_POSITIONS, type TruckPose } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TruckView } from './truck-view.ts';

const R = TUNING.tyreRadius;
const ARCH_RADIUS = 0.57;
const ARCH_Y = 0.07;
const SILL = 0.17;
const BELT = 0.8;
const ROOF = 1.4;

/** Collects parts by material so that the finished body needs one mesh per material. */
class Parts {
  private readonly byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(material: THREE.Material, geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.translate(x, y, z);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    const list = this.byMaterial.get(material);
    if (list) list.push(g);
    else this.byMaterial.set(material, [g]);
    return this;
  }

  box(material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, round = 0.02): this {
    return this.add(material, new RoundedBoxGeometry(w, h, d, 2, Math.min(round, w / 2.1, h / 2.1, d / 2.1)), x, y, z);
  }

  /** Same box on both sides of the truck. */
  pair(material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, round = 0.02): this {
    return this.box(material, w, h, d, x, y, z, round).box(material, w, h, d, -x, y, z, round);
  }

  build(): THREE.Group {
    const group = new THREE.Group();
    for (const [material, list] of this.byMaterial) {
      const mesh = new THREE.Mesh(mergeGeometries(list), material);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}

/** Extrudes a (z, y) side profile across the width of the truck. */
function sideExtrusion(shape: THREE.Shape, width: number, bevel: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 14,
  });
  // Shape X becomes truck Z, shape Y stays up, and depth runs along X.
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}

/** Built from primitives. Drawn whenever the modelled truck cannot be loaded. */
export class ProceduralTruck implements TruckView {
  readonly root = new THREE.Group();
  private readonly wheels: { steer: THREE.Group; spin: THREE.Group }[] = [];
  private readonly axles: THREE.Mesh[] = [];
  private readonly brakeLight = new THREE.MeshStandardMaterial({ color: 0x7a1410, roughness: 0.4, emissive: 0xff2a12, emissiveIntensity: 0.15 });
  private readonly reverseLight = new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.4, emissive: 0xffffff, emissiveIntensity: 0 });
  private readonly paint: THREE.MeshStandardMaterial;

  constructor(colour: number) {
    this.paint = new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.42, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.3 });
    this.root.add(this.createBody());
    this.createWheels();
  }

  pose(pose: TruckPose): void {
    this.root.position.copy(pose.position);
    this.root.quaternion.copy(pose.rotation);
    this.brakeLight.emissiveIntensity = pose.braking ? 1.6 : 0.15;
    this.reverseLight.emissiveIntensity = pose.reversing ? 2.2 : 0;
    this.setWheels(pose.wheels);
  }

  setDust(): void {}

  setDistance(): void {}

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).dispose(); });
  }

  private setWheels(poses: TruckPose['wheels']): void {
    poses.forEach((pose, i) => {
      const w = this.wheels[i]!;
      w.steer.position.y = STATIC_LENGTH - pose.suspensionLength;
      w.steer.rotation.y = pose.steer;
      w.spin.rotation.x = pose.spin;
    });
    // Each axle beam reaches between its hubs, which makes articulation easy to read.
    this.axles.forEach((axle, i) => {
      const left = this.wheels[i * 2]!.steer.position;
      const right = this.wheels[i * 2 + 1]!.steer.position;
      axle.position.set(0, (left.y + right.y) / 2, left.z);
      axle.rotation.z = Math.atan2(left.y - right.y, TUNING.trackWidth);
    });
  }

  private createBody(): THREE.Group {
    const { paint } = this;
    const black = new THREE.MeshStandardMaterial({ color: 0x1d1e1f, roughness: 0.8 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x3a3c3d, roughness: 0.5, metalness: 0.6 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x18242a, roughness: 0.08, metalness: 0.1, clearcoat: 1 });
    const cream = new THREE.MeshStandardMaterial({ color: 0xeadfc4, roughness: 0.55 });
    const lamp = new THREE.MeshStandardMaterial({ color: 0xfff4d6, roughness: 0.2, emissive: 0xffe2a8, emissiveIntensity: 0.9 });
    const amber = new THREE.MeshStandardMaterial({ color: 0xe08a1e, roughness: 0.4, emissive: 0xd06a00, emissiveIntensity: 0.25 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x232322, roughness: 0.95 });
    const parts = new Parts();
    const front = TUNING.wheelbase / 2;
    const dy = SILL - ARCH_Y;
    const half = Math.sqrt(ARCH_RADIUS ** 2 - dy ** 2);
    const from = Math.atan2(dy, half);

    // Tub: one slab side with both wheel arches cut out of it.
    const tub = new THREE.Shape();
    tub.moveTo(-1.93, SILL + 0.12);
    tub.lineTo(-front - half, SILL + 0.12);
    tub.lineTo(-front - half, SILL);
    tub.absarc(-front, ARCH_Y, ARCH_RADIUS, Math.PI - from, from, true);
    tub.lineTo(front - half, SILL);
    tub.absarc(front, ARCH_Y, ARCH_RADIUS, Math.PI - from, from, true);
    tub.lineTo(1.93, SILL + 0.14);
    tub.lineTo(1.93, BELT - 0.1);
    tub.quadraticCurveTo(1.93, BELT, 1.8, BELT);
    tub.lineTo(-1.93, BELT);
    tub.closePath();
    parts.add(paint, sideExtrusion(tub, 1.56, 0.035));

    // Wheel-arch flares.
    for (const z of [front, -front]) {
      const flare = new THREE.Shape();
      flare.absarc(0, 0, ARCH_RADIUS + 0.07, Math.PI - from * 0.8, from * 0.8, true);
      flare.absarc(0, 0, ARCH_RADIUS - 0.015, from * 0.8, Math.PI - from * 0.8, false);
      flare.closePath();
      for (const side of [-1, 1]) parts.add(black, sideExtrusion(flare, 0.2, 0.015), side * 0.86, ARCH_Y, z);
    }

    // Greenhouse: a dark glass volume framed by painted pillars and a pale roof.
    const cabin = new THREE.Shape();
    cabin.moveTo(-1.84, BELT);
    cabin.lineTo(0.72, BELT);
    cabin.lineTo(0.44, ROOF - 0.06);
    cabin.lineTo(-1.78, ROOF - 0.06);
    cabin.closePath();
    parts.add(glass, sideExtrusion(cabin, 1.4, 0.02));
    const rake = Math.atan2(0.28, ROOF - 0.06 - BELT);
    const pillar = (x: number, z: number, depth: number, lean = 0): void => {
      const g = new RoundedBoxGeometry(0.07, ROOF - BELT, depth, 2, 0.02);
      g.rotateX(-lean);
      parts.add(paint, g, x, (ROOF + BELT) / 2 - 0.02, z);
    };
    for (const side of [-1, 1]) {
      pillar(side * 0.69, 0.585, 0.1, rake);
      pillar(side * 0.69, -0.42, 0.1);
      pillar(side * 0.69, -1.77, 0.18);
    }
    parts.box(paint, 1.44, 0.07, 0.07, 0, BELT + 0.02, 0.73, 0.03);
    parts.box(paint, 1.42, 0.1, 0.06, 0, BELT + 0.05, -1.86);
    parts.box(cream, 1.5, 0.09, 2.36, 0, ROOF, -0.67, 0.045);

    // Bonnet, vents, grille and round lamps.
    parts.box(paint, 1.2, 0.07, 1.08, 0, BELT + 0.03, 1.27, 0.03);
    parts.pair(black, 0.24, 0.02, 0.34, 0.32, BELT + 0.068, 1.05, 0.005);
    parts.box(black, 1.3, 0.34, 0.06, 0, 0.58, 1.95);
    for (let i = -3; i <= 3; i++) parts.box(cream, 0.045, 0.26, 0.03, i * 0.095, 0.58, 1.985, 0.01);
    for (const side of [-1, 1]) {
      const bezel = new THREE.CylinderGeometry(0.145, 0.145, 0.06, 20).rotateX(Math.PI / 2);
      parts.add(cream, bezel, side * 0.52, 0.59, 1.97);
      parts.add(lamp, new THREE.CylinderGeometry(0.115, 0.115, 0.05, 20).rotateX(Math.PI / 2), side * 0.52, 0.59, 1.99);
    }
    parts.pair(amber, 0.12, 0.07, 0.06, 0.7, 0.71, 1.93);

    // Front bumper with winch and recovery hooks.
    parts.box(steel, 1.72, 0.17, 0.18, 0, 0.3, 2.04, 0.04);
    parts.add(black, new THREE.CylinderGeometry(0.07, 0.07, 0.42, 14).rotateZ(Math.PI / 2), 0, 0.42, 2.03);
    parts.box(steel, 0.32, 0.08, 0.04, 0, 0.3, 2.14, 0.01);
    for (const side of [-1, 1]) {
      const hook = new THREE.TorusGeometry(0.05, 0.017, 8, 14).rotateY(Math.PI / 2);
      parts.add(brightRed(), hook, side * 0.48, 0.24, 2.15);
      parts.add(steel, new THREE.CylinderGeometry(0.025, 0.025, 0.34, 8), side * 0.62, 0.47, 2.06);
    }
    parts.add(steel, new THREE.CylinderGeometry(0.025, 0.025, 1.24, 8).rotateZ(Math.PI / 2), 0, 0.64, 2.06);

    // Rear bumper, spare wheel and lights.
    parts.box(steel, 1.66, 0.15, 0.16, 0, 0.3, -2.0, 0.04);
    parts.add(rubber, tyreGeometry(0.22).rotateZ(Math.PI / 2).rotateX(Math.PI / 2).rotateY(Math.PI), 0.12, 0.78, -2.07);
    parts.add(cream, new THREE.CylinderGeometry(0.23, 0.23, 0.1, 20).rotateX(Math.PI / 2), 0.12, 0.78, -2.13);
    parts.add(steel, new THREE.CylinderGeometry(0.07, 0.07, 0.14, 12).rotateX(Math.PI / 2), 0.12, 0.78, -2.15);
    parts.pair(this.brakeLight, 0.13, 0.22, 0.05, 0.66, 0.62, -1.96);
    parts.pair(amber, 0.13, 0.08, 0.05, 0.66, 0.46, -1.96);
    parts.box(this.reverseLight, 0.13, 0.08, 0.05, -0.5, 0.46, -1.96);
    parts.box(this.brakeLight, 0.4, 0.035, 0.03, 0, ROOF - 0.05, -1.87, 0.01);

    // Doors, sliders, mirrors, snorkel and roof rack.
    for (const z of [0.58, -0.42]) parts.pair(black, 0.012, 0.56, 0.018, 0.783, 0.49, z, 0.004);
    parts.pair(black, 0.03, 0.03, 0.14, 0.79, 0.68, -0.28, 0.01);
    parts.pair(steel, 0.12, 0.09, 1.36, 0.8, 0.13, 0, 0.03);
    parts.pair(black, 0.14, 0.17, 0.07, 0.85, 0.94, 0.56, 0.03);
    parts.pair(black, 0.2, 0.26, 0.02, 0.8, 0.12, -1.93, 0.01);
    parts.add(black, new THREE.CylinderGeometry(0.035, 0.035, 0.82, 10).rotateX(-0.42), -0.76, 1.12, 0.6);
    parts.box(black, 0.09, 0.12, 0.13, -0.76, 1.52, 0.42, 0.03);
    parts.pair(black, 0.035, 0.035, 1.9, 0.66, 1.53, -0.75, 0.015);
    for (let i = 0; i < 6; i++) parts.box(black, 1.32, 0.03, 0.05, 0, 1.51, 0.15 - i * 0.36, 0.01);
    for (const z of [0.1, -0.75, -1.6]) parts.pair(black, 0.03, 0.09, 0.03, 0.66, 1.48, z, 0.01);
    parts.box(black, 1.0, 0.09, 0.08, 0, 1.53, 0.36, 0.02);
    for (let i = -2; i <= 2; i++) parts.box(lamp, 0.15, 0.06, 0.03, i * 0.19, 1.53, 0.4, 0.01);
    parts.box(cream, 0.62, 0.2, 0.42, -0.24, 1.63, -1.3, 0.04);
    parts.box(brightRed(), 0.24, 0.26, 0.42, 0.36, 1.66, -1.3, 0.04);

    // Ladder frame below the tub.
    parts.pair(black, 0.09, 0.12, 3.6, 0.36, 0.2, 0);
    parts.box(black, 0.5, 0.16, 0.7, 0, 0.18, 0.1, 0.05);
    parts.box(black, 1.4, 0.05, 1.3, 0, 0.24, 0);
    return parts.build();
  }

  private createWheels(): void {
    const rubber = new THREE.MeshStandardMaterial({ color: 0x242423, roughness: 0.95 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xe4dac2, roughness: 0.45, metalness: 0.15 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2c2d2e, roughness: 0.6, metalness: 0.4 });
    const tyre = tyreGeometry(0.27);
    const rimGeometry = createRim();
    const hub = new THREE.CylinderGeometry(0.06, 0.07, 0.3, 12).rotateZ(Math.PI / 2);

    WHEEL_POSITIONS.forEach((p) => {
      const steer = new THREE.Group();
      const spin = new THREE.Group();
      steer.position.set(p.x, 0, p.z);
      // The dished face of the rim points away from the truck.
      const face = new THREE.Mesh(rimGeometry, rim);
      face.rotation.y = p.x > 0 ? 0 : Math.PI;
      for (const mesh of [new THREE.Mesh(tyre, rubber), face, new THREE.Mesh(hub, dark)]) {
        mesh.castShadow = mesh.receiveShadow = true;
        spin.add(mesh);
      }
      steer.add(spin);
      this.root.add(steer);
      this.wheels.push({ steer, spin });
    });

    const beam = mergeGeometries([
      new THREE.CylinderGeometry(0.05, 0.05, TUNING.trackWidth - 0.15, 12).rotateZ(Math.PI / 2),
      new THREE.SphereGeometry(0.14, 14, 10).scale(1, 1, 0.9),
    ]);
    for (let i = 0; i < 2; i++) {
      const axle = new THREE.Mesh(beam, dark);
      axle.castShadow = true;
      this.root.add(axle);
      this.axles.push(axle);
    }
  }
}

let red: THREE.MeshStandardMaterial | null = null;
function brightRed(): THREE.MeshStandardMaterial {
  red ??= new THREE.MeshStandardMaterial({ color: 0xb8321f, roughness: 0.5 });
  return red;
}

/** Tyre with chunky staggered lugs. The axle runs along X. */
function tyreGeometry(width: number): THREE.BufferGeometry {
  const w = width / 2;
  const profile = [
    [0.24, -w * 0.8], [0.3, -w], [0.37, -w], [R - 0.03, -w * 0.86], [R - 0.022, 0], [R - 0.03, w * 0.86], [0.37, w], [0.3, w], [0.24, w * 0.8],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const carcass = new THREE.LatheGeometry(profile, 30).toNonIndexed();
  const pieces: THREE.BufferGeometry[] = [carcass];
  const lugs = 20;
  for (let i = 0; i < lugs; i++) {
    for (const side of [-1, 1]) {
      const lug = new THREE.BoxGeometry(0.035, w * 0.88, 0.075).toNonIndexed();
      lug.translate(R - 0.018, side * w * 0.5, 0);
      lug.rotateY(((i + (side > 0 ? 0.5 : 0)) / lugs) * Math.PI * 2);
      pieces.push(lug);
    }
  }
  const merged = mergeGeometries(pieces);
  merged.deleteAttribute('uv');
  return merged.rotateZ(Math.PI / 2);
}

/** Steel rim with eight slots, facing +X. */
function createRim(): THREE.BufferGeometry {
  const face = new THREE.Shape();
  face.absarc(0, 0, 0.225, 0, Math.PI * 2, false);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const hole = new THREE.Path();
    hole.absarc(Math.cos(a) * 0.155, Math.sin(a) * 0.155, 0.034, 0, Math.PI * 2, true);
    face.holes.push(hole);
  }
  const disc = new THREE.ExtrudeGeometry(face, { depth: 0.02, bevelEnabled: false, curveSegments: 10 }).rotateY(Math.PI / 2).translate(0.07, 0, 0);
  const lip = new THREE.LatheGeometry(
    [[0.225, -0.1], [0.25, -0.1], [0.25, 0.115], [0.225, 0.115], [0.215, 0.06]].map(([r, y]) => new THREE.Vector2(r, y)), 28,
  ).rotateZ(-Math.PI / 2).toNonIndexed();
  const cap = new THREE.CylinderGeometry(0.055, 0.065, 0.07, 14).rotateZ(-Math.PI / 2).translate(0.11, 0, 0).toNonIndexed();
  const merged = mergeGeometries([disc, lip, cap]);
  merged.deleteAttribute('uv');
  return merged;
}
