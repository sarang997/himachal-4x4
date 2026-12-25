import { Surface, valueNoise, type GameMap, type SurfaceId } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { abs, attribute, float, fract, fwidth, max, min, mix, mx_noise_float, positionWorld, vec3 } from 'three/tsl';
import { PALETTE } from './palette.ts';

const CHUNK_CELLS = 40;

const SURFACE_COLOUR: Record<SurfaceId, THREE.Color> = {
  [Surface.Gravel]: new THREE.Color(PALETTE.gravel),
  [Surface.Grass]: new THREE.Color(PALETTE.grass),
  [Surface.Mud]: new THREE.Color(PALETTE.mud),
  [Surface.Water]: new THREE.Color(PALETTE.creekBed),
  [Surface.Timber]: new THREE.Color(PALETTE.timber),
  [Surface.Rock]: new THREE.Color(PALETTE.rock),
  [Surface.Tarmac]: new THREE.Color(0x4a4b4d),
  [Surface.Bog]: new THREE.Color(PALETTE.mud).multiplyScalar(0.7),
  [Surface.Soil]: new THREE.Color(0x8a6e4e),
  [Surface.Sand]: new THREE.Color(0xb8aa8e),
  [Surface.Snow]: new THREE.Color(0xe8ecf0),
  [Surface.Slush]: new THREE.Color(0xaab0b4),
  [Surface.WetTarmac]: new THREE.Color(0x38393b),
  [Surface.Ice]: new THREE.Color(0xb8c6d0),
};

/** Terrain split into chunks for culling. Triangles match the collision heightfield exactly. */
export function createTerrain(map: GameMap): THREE.Group {
  const group = new THREE.Group();
  const material = createGroundMaterial();
  for (let cz = 0; cz < map.cells; cz += CHUNK_CELLS) {
    for (let cx = 0; cx < map.cells; cx += CHUNK_CELLS) {
      const mesh = new THREE.Mesh(createChunk(map, cx, cz), material);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  return group;
}

/** Colour from vertices, plus fine grain and a metre grid drawn in world space. */
function createGroundMaterial(): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const base = attribute<'vec3'>('color', 'vec3');
  const extra = attribute<'vec2'>('ground', 'vec2');
  const gridMask = extra.x;
  const wetness = extra.y;

  const line = (period: number, width: number) => {
    const p = positionWorld.xz.div(period);
    const w = fwidth(p);
    const d = abs(fract(p.sub(0.5)).sub(0.5)).div(max(w, float(1e-5)));
    // Lines thinner than a pixel fade out instead of turning into moiré.
    const visible = float(1).sub(min(max(w.x, w.y).mul(3), float(1)));
    return float(1).sub(min(min(d.x, d.y).div(width), float(1))).mul(visible);
  };
  const grid = max(line(1, 1.1).mul(0.16), line(10, 2).mul(0.5)).mul(gridMask);
  const grain = mx_noise_float(positionWorld.xz.mul(2.7)).mul(0.09).add(mx_noise_float(positionWorld.xz.mul(0.35)).mul(0.08));

  material.colorNode = mix(base.mul(grain.add(1)), vec3(0.93, 0.87, 0.74), grid);
  material.roughnessNode = mix(float(0.97), float(0.38), wetness);
  return material;
}

function createChunk(map: GameMap, cx: number, cz: number): THREE.BufferGeometry {
  const nx = Math.min(CHUNK_CELLS, map.cells - cx);
  const nz = Math.min(CHUNK_CELLS, map.cells - cz);
  const count = (nx + 1) * (nz + 1);
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colours = new Float32Array(count * 3);
  const ground = new Float32Array(count * 2);
  const indices = new Uint16Array(nx * nz * 6);
  const stride = map.cells + 1;
  const height = (ix: number, iz: number): number =>
    map.heights[Math.min(map.cells, Math.max(0, iz)) * stride + Math.min(map.cells, Math.max(0, ix))]!;
  const colour = new THREE.Color();
  const normal = new THREE.Vector3();

  let v = 0;
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++, v++) {
      const ix = cx + i;
      const iz = cz + j;
      const x = ix * map.cellSize - map.size / 2;
      const z = iz * map.cellSize - map.size / 2;
      const y = height(ix, iz);
      positions.set([x, y, z], v * 3);
      // Normals come from the global grid, so shading is continuous between chunks.
      normal.set(height(ix - 1, iz) - height(ix + 1, iz), 2 * map.cellSize, height(ix, iz - 1) - height(ix, iz + 1)).normalize();
      normals.set([normal.x, normal.y, normal.z], v * 3);

      const surface = map.surfaceAt(x, z);
      colour.copy(SURFACE_COLOUR[surface]);
      const patch = valueNoise(x / 9, z / 9, map.seed + 40);
      if (surface === Surface.Grass) colour.lerp(SURFACE_COLOUR[Surface.Gravel], patch * 0.35);
      if (surface === Surface.Grass || surface === Surface.Gravel) colour.lerp(SURFACE_COLOUR[Surface.Rock], Math.min(1, Math.max(0, (0.93 - normal.y) * 5)));
      colour.multiplyScalar(0.9 + patch * 0.18);
      colours.set([colour.r, colour.g, colour.b], v * 3);
      ground[v * 2] = surface === Surface.Gravel ? 1 : 0;
      ground[v * 2 + 1] = surface === Surface.Mud ? 0.55 + patch * 0.45 : surface === Surface.Water ? 0.8 : 0;
    }
  }

  let k = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + nx + 1;
      indices.set([a, b, a + 1, a + 1, b, b + 1], k);
      k += 6;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.setAttribute('ground', new THREE.BufferAttribute(ground, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}
