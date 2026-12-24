import type { BodyPose } from '@switchback/netcode';
import type { BarrelProp } from '@switchback/world';
import * as THREE from 'three/webgpu';

const EMPTY = new THREE.Color(0xb4532f);
const FULL = new THREE.Color(0x2f5d78);

/** Oil drums. Blue ones are full, and stop a truck far harder than the empty red ones. */
export class Barrels {
  readonly mesh: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(props: readonly BarrelProp[]) {
    const { radius, halfHeight } = props[0]!;
    this.mesh = new THREE.InstancedMesh(
      createDrum(radius, halfHeight), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 }), props.length,
    );
    props.forEach((b, i) => this.mesh.setColorAt(i, b.mass > 100 ? FULL : EMPTY));
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    // They roll wherever they are pushed, so a fixed bound would cull them wrongly.
    this.mesh.frustumCulled = false;
  }

  update(poses: readonly BodyPose[]): void {
    poses.forEach((b, i) => this.mesh.setMatrixAt(i, this.m.compose(this.p.copy(b.position), this.q.copy(b.rotation), this.one)));
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Drum with two rolling hoops, a rim at each end and scuffed paint. */
function createDrum(r: number, h: number): THREE.BufferGeometry {
  const outline: [number, number][] = [[0, -h + 0.02], [r - 0.025, -h + 0.02], [r - 0.018, -h], [r, -h], [r, -h + 0.025], [r - 0.012, -h + 0.03]];
  for (const y of [-h / 3, h / 3]) outline.push([r - 0.012, y - 0.03], [r, y - 0.01], [r, y + 0.01], [r - 0.012, y + 0.03]);
  outline.push([r - 0.012, h - 0.03], [r, h - 0.025], [r, h], [r - 0.018, h], [r - 0.025, h - 0.02], [0, h - 0.02]);
  const smooth = new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 28);
  const geometry = smooth.toNonIndexed();
  geometry.computeVertexNormals();
  const p = geometry.getAttribute('position');
  const colours = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const edge = Math.hypot(p.getX(i), p.getZ(i)) > r - 0.004;
    const grime = 0.72 + 0.28 * Math.min(1, (p.getY(i) + h) / (h * 0.9));
    colours.fill(edge ? grime * 0.7 : grime, i * 3, i * 3 + 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  return geometry;
}
