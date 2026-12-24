import { hash2, type GameMap } from '@switchback/world';
import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, clamp, float, floor, fract, ivec2, mix, normalize, positionGeometry, sin, smoothstep, step, textureLoad, time, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { Sunlight } from './sunlight.ts';

/** Metres across the field of blades that travels with the camera. */
const FIELD = 44;
const SIDE = 120;

/**
 * Tufts of grass around the camera. The field wraps as the camera moves and the GPU finds the ground
 * under each tuft, so it costs the main thread nothing and never grows.
 */
export class Grass {
  readonly mesh: THREE.Mesh;
  private readonly middle = uniform(new THREE.Vector2());
  private readonly heights: THREE.DataTexture;

  constructor(map: GameMap, sunlight: Sunlight) {
    const n = map.cells + 1;
    this.heights = new THREE.DataTexture(map.heights as Float32Array<ArrayBuffer>, n, n, THREE.RedFormat, THREE.FloatType);
    this.heights.needsUpdate = true;

    const count = SIDE * SIDE;
    const seat = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const [gx, gz] = [i % SIDE, Math.floor(i / SIDE)];
      seat.set([((gx + hash2(gx, gz, 1)) / SIDE) * FIELD, ((gz + hash2(gx, gz, 2)) / SIDE) * FIELD, hash2(gx, gz, 3) * 6.283, hash2(gx, gz, 4)], i * 4);
    }
    const tuft = buildTuft();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = tuft.index;
    geometry.setAttribute('position', tuft.getAttribute('position'));
    geometry.setAttribute('seat', new THREE.InstancedBufferAttribute(seat, 4));
    geometry.instanceCount = count;

    const s = attribute<'vec4'>('seat', 'vec4');
    const half = FIELD / 2;
    const xz = s.xy.sub(this.middle).div(FIELD).fract().mul(FIELD).add(this.middle).sub(half);
    // Same triangles as the ground, so that blades never float.
    const grid = clamp(xz.add(map.size / 2), float(0), float(map.size - 1.001));
    const cell = floor(grid);
    const f = fract(grid);
    const load = (dx: number, dz: number) => textureLoad(this.heights, ivec2(cell.add(vec2(dx, dz)))).x;
    const [h00, h10, h01, h11] = [load(0, 0), load(1, 0), load(0, 1), load(1, 1)];
    const lower = h00.add(h10.sub(h00).mul(f.x)).add(h01.sub(h00).mul(f.y));
    const upper = h11.add(h01.sub(h11).mul(f.x.oneMinus())).add(h10.sub(h11).mul(f.y.oneMinus()));
    const ground = mix(upper, lower, step(f.x.add(f.y), float(1)));

    const nearest = ivec2(floor(grid.add(0.5)));
    const cover = textureLoad(sunlight.cover, nearest);
    const light = textureLoad(sunlight.light, nearest);
    const slope = light.xy.mul(2).sub(1);
    const bare = cover.x.add(cover.y.mul(2)).add(smoothstep(0.45, 0.8, cover.z)).add(smoothstep(0.34, 0.62, slope.length())).add(smoothstep(0.62, 0.4, cover.w));
    const shaded = light.w.oneMinus();
    const edge = xz.sub(this.middle).length().div(half);
    const thrive = smoothstep(0.5, 0.15, bare).mul(step(s.w.mul(0.75), shaded.mul(-0.55).add(1))).mul(smoothstep(1, 0.72, edge));
    const size = thrive.mul(s.w.mul(0.75).add(0.55)).mul(0.36);

    const [sn, cs] = [sin(s.z), sin(s.z.add(1.5708))];
    const p = positionGeometry;
    const gust = sin(time.mul(1.7).add(xz.x.mul(0.35)).add(xz.y.mul(0.22))).mul(0.5).add(sin(time.mul(4.3).add(s.z)).mul(0.18)).mul(p.y).mul(p.y).mul(0.22);
    const blade = vec3(p.x.mul(cs).add(p.z.mul(sn)).add(gust), p.y, p.z.mul(cs).sub(p.x.mul(sn)).add(gust.mul(0.5))).mul(size);

    const material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
    material.positionNode = vec3(xz.x, ground.sub(0.02), xz.y).add(blade);
    const facing = normalize(vec3(slope.x, 1, slope.y));
    material.normalNode = varying(normalize(cameraViewMatrix.mul(vec4(facing, 0)).xyz));
    const dry = varying(s.w.mul(0.65).add(smoothstep(0.3, 0.9, fract(s.z.mul(7.13))).mul(0.35)));
    const tip = varying(p.y);
    material.colorNode = mix(vec3(0.1, 0.118, 0.042), vec3(0.27, 0.215, 0.1), dry).mul(tip.mul(0.95).add(0.4));
    sunlight.shade(material, true);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  update(camera: THREE.Camera): void {
    // Centred ahead of the eye, where it can be seen.
    camera.getWorldDirection(AHEAD);
    const l = Math.hypot(AHEAD.x, AHEAD.z) || 1;
    const reach = FIELD * 0.4;
    this.middle.value.set(camera.position.x + (AHEAD.x / l) * reach, camera.position.z + (AHEAD.z / l) * reach);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.heights.dispose();
  }
}

const AHEAD = new THREE.Vector3();

/** Seven blades, each a bent sliver. Unit height. */
function buildTuft(): THREE.BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  for (let b = 0; b < 7; b++) {
    const r = (k: number): number => hash2(b, k, 700);
    const a = r(0) * 6.283;
    const lean = 0.18 + r(1) * 0.5;
    const height = 0.55 + r(2) * 0.45;
    const [x, z] = [(r(3) - 0.5) * 0.5, (r(4) - 0.5) * 0.5];
    const [dx, dz] = [Math.cos(a), Math.sin(a)];
    const w = 0.032;
    const first = positions.length / 3;
    positions.push(
      x - dz * w, 0, z + dx * w, x + dz * w, 0, z - dx * w,
      x - dz * w * 0.8 + dx * lean * 0.3, height * 0.6, z + dx * w * 0.8 + dz * lean * 0.3, x + dz * w * 0.8 + dx * lean * 0.3, height * 0.6, z - dx * w * 0.8 + dz * lean * 0.3,
      x + dx * lean, height, z + dz * lean,
    );
    index.push(first, first + 1, first + 2, first + 1, first + 3, first + 2, first + 2, first + 3, first + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  return g;
}
