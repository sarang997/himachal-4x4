import { nearestSample, type GameMap, type Highway, type Placement } from '@switchback/world';
import type { VehicleName } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { attribute, cross, float, max, normalize, positionGeometry, smoothstep, vec3 } from 'three/tsl';
import { SHADOW_LAYER } from '../render/detailed-truck.ts';
import { VEHICLE_WHEELS, wheelMatrix } from '../render/fleet.ts';
import { Batch, isParked, type PropAsset } from '../render/props.ts';
import { eye } from './scatter.ts';

/** Metres of road that share one mesh. */
const STRETCH = 60;
/** Metres from a stretch at which its low-detail version takes over. */
const LOW_DETAIL = 48;

interface Piece {
  readonly box: THREE.Box3;
  readonly high: THREE.Mesh;
  readonly low: THREE.Mesh;
}

/** The village, signs, parapets, bridge and wires. Each stretch of road is one draw call. */
export class RoadsideView {
  readonly group = new THREE.Group();
  private readonly pieces: Piece[] = [];

  constructor(highway: Highway, placements: readonly Placement[], asset: PropAsset, material: THREE.Material) {
    const stretches = new Map<number, { high: Batch; low: Batch }>();
    const [m, w, both] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
    for (const p of placements) {
      const key = Math.floor(nearestSample(highway.road, p.x, p.z) / STRETCH);
      let batch = stretches.get(key);
      if (!batch) stretches.set(key, batch = { high: new Batch(), low: new Batch() });
      // The model's left is +X and its front +Z.
      m.set(p.fz, 0, p.fx, p.x, 0, 1, 0, p.y, -p.fx, 0, p.fz, p.z, 0, 0, 0, 1);
      const tint = new THREE.Color(p.tint);
      if (!isParked(p.model)) {
        const { high, low } = asset.shapes[p.model];
        batch.high.add(high, m, tint);
        batch.low.add(low, m, tint);
        continue;
      }
      const name = p.model.slice('parked_'.length) as VehicleName;
      const wheels = VEHICLE_WHEELS[name];
      for (const level of ['high', 'low'] as const) {
        batch[level].add(asset.shapes[name][level], m, tint);
        // Left with the wheels turned a little.
        for (const place of wheels.places) batch[level].add(asset.shapes[wheels.model][level], both.multiplyMatrices(m, wheelMatrix(wheels, place, place[1] > 0 && name !== 'bike' ? 0.22 : 0, place[0] * 3 + place[1], w)));
      }
    }
    for (const { high, low } of stretches.values()) {
      const [fine, coarse] = [new THREE.Mesh(high.build(), material), new THREE.Mesh(low.build(), material)];
      for (const mesh of [fine, coarse]) {
        mesh.matrixAutoUpdate = false;
        mesh.receiveShadow = true;
      }
      // Shadows come from the low-detail version, which costs a fraction and looks the same.
      coarse.castShadow = true;
      coarse.layers.set(SHADOW_LAYER);
      this.group.add(fine, coarse);
      this.pieces.push({ box: new THREE.Box3().setFromBufferAttribute(fine.geometry.getAttribute('position') as THREE.BufferAttribute), high: fine, low: coarse });
    }
    this.group.add(createWires(placements));
  }

  /** Shows both versions of everything, so that all of it is compiled before the drive starts. */
  reveal(): void {
    for (const { high, low } of this.pieces) {
      high.visible = true;
      low.layers.enable(0);
    }
  }

  update(camera: THREE.Vector3): void {
    for (const { box, high, low } of this.pieces) {
      const near = box.distanceToPoint(camera) < LOW_DETAIL;
      if (near === high.visible && near !== low.layers.isEnabled(0)) continue;
      high.visible = near;
      if (near) low.layers.set(SHADOW_LAYER);
      else low.layers.enable(0);
    }
  }
}

/** Metres left of the pole and up it, where each wire is tied. */
const TIES = [[-0.85, 7.08], [0.85, 7.08], [0, 7.55], [-0.45, 6.48]] as const;
const SPAN = 12;

/** Sagging wires from pole to pole, never thinner than a pixel. */
function createWires(placements: readonly Placement[]): THREE.Mesh {
  const poles = placements.filter((p) => p.model === 'pole');
  const position: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i + 1 < poles.length; i++) {
    const [p, q] = [poles[i]!, poles[i + 1]!];
    const gap = Math.hypot(p.x - q.x, p.z - q.z);
    if (gap > 95) continue;
    for (const [left, up] of TIES) {
      const at = (t: number, out: THREE.Vector3): THREE.Vector3 => {
        const [px, pz, qx, qz] = [p.x + p.fz * left, p.z - p.fx * left, q.x + q.fz * left, q.z - q.fx * left];
        return out.set(px + (qx - px) * t, p.y + (q.y - p.y) * t + up - Math.min(1.5, gap * gap * 0.00075) * 4 * t * (1 - t), pz + (qz - pz) * t);
      };
      for (let k = 0; k <= SPAN; k++) {
        at(k / SPAN, a);
        at(Math.min(1, (k + 0.5) / SPAN), b).sub(at(Math.max(0, (k - 0.5) / SPAN), new THREE.Vector3())).normalize();
        const first = position.length / 3;
        for (const side of [-1, 1]) {
          position.push(a.x, a.y, a.z);
          along.push(b.x, b.y, b.z, side);
        }
        if (k < SPAN) index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('along', new THREE.Float32BufferAttribute(along, 4));
  geometry.setIndex(index);
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false });
  const run = attribute<'vec4'>('along', 'vec4');
  const gaze = eye.sub(positionGeometry);
  const away = gaze.length();
  const across = normalize(cross(run.xyz, gaze));
  material.positionNode = positionGeometry.add(across.mul(run.w).mul(max(float(0.011), away.mul(0.00055))));
  material.colorNode = vec3(0.035, 0.034, 0.033);
  material.opacityNode = smoothstep(260, 40, positionGeometry.sub(eye).length()).mul(0.85);
  const wires = new THREE.Mesh(geometry, material);
  wires.matrixAutoUpdate = false;
  wires.renderOrder = 1;
  return wires;
}

export const hasRoadside = (map: GameMap): map is GameMap & { highway: Highway; roadside: readonly Placement[] } => map.highway !== undefined && map.roadside !== undefined;
