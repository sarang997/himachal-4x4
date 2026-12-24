import { hash2, type TreeProp } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, float, max, mix, positionWorld, sin, smoothstep, texture, time, uv, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createFoliageSheet, SHEET } from './foliage-texture.ts';
import { SUN } from './ground-maps.ts';
import { eye, Scatter, scattered, type Placement } from './scatter.ts';
import type { Sunlight } from './sunlight.ts';

/** Metres at which trees change to a simpler shape. */
const MIDDLE = 62;
const FAR = 170;

/** Pines and spruces in three levels of detail: layered branches, fewer branches, then ragged cones. */
export function createForest(trees: readonly TreeProp[], sunlight: Sunlight): Scatter {
  const forest = new Scatter();
  const sheet = createFoliageSheet();
  const detailed = foliageMaterial(sheet, sunlight, 0, MIDDLE);
  const simple = foliageMaterial(sheet, sunlight, MIDDLE, FAR);
  const distant = distantMaterial(sunlight);
  for (const species of [0, 1] as const) {
    const placements: Placement[] = trees.filter((t) => (t.species ?? 0) === species).map((t) => ({
      position: { x: t.position.x, y: t.position.y - 0.2, z: t.position.z }, yaw: t.yaw, height: t.height,
      spread: t.height * (species === 1 ? 0.17 : 0.235) * (0.88 + hash2(Math.round(t.position.x * 8), Math.round(t.position.z * 8), 5) * 0.26),
      tint: hash2(Math.round(t.position.x * 8), Math.round(t.position.z * 8), 6),
    }));
    forest.plant(buildTree(species, 0), detailed, placements, 32, 0, MIDDLE, true);
    forest.plant(buildTree(species, 1), simple, placements, 64, MIDDLE, FAR, false);
    forest.plant(buildDistantTree(species), distant, placements, 128, FAR, 1e6, false);
  }
  return forest;
}

const sunColour = vec3(1, 0.8, 0.52);

function foliageMaterial(sheet: THREE.Texture, sunlight: Sunlight, near: number, far: number): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.92, metalness: 0, alphaTest: 0.5 });
  const { form, position, view } = scattered(near, far, (raised, spot) => {
    // Tips move more than the trunk, and neighbours are out of step.
    const reach = raised.xz.length().mul(0.35).add(raised.y.mul(raised.y).mul(0.0035));
    const beat = time.mul(1.25).add(spot.x.mul(0.31)).add(spot.z.mul(0.17));
    const flutter = sin(time.mul(3.7).add(raised.x.mul(1.9)).add(raised.y.mul(1.3)).add(spot.x));
    return vec3(sin(beat).mul(0.05), flutter.mul(0.02), sin(beat.mul(0.83)).mul(0.035)).mul(reach);
  });
  const tone = attribute<'float'>('tone', 'float');
  const texel = texture(sheet, uv());
  const colour = texel.xyz.mul(mix(vec3(0.84, 0.97, 0.98), vec3(1.22, 1.12, 0.84), form.w)).mul(tone.mul(1.25).add(0.3)).mul(1.5);
  material.positionNode = position;
  material.normalNode = view;
  material.colorNode = colour;
  // Branches part when the camera is among them, instead of covering the view.
  material.opacityNode = texel.w.mul(smoothstep(1.6, 5, positionWorld.sub(eye).length()));
  material.aoNode = tone.mul(0.6).add(0.4);
  material.emissiveNode = colour.mul(sunColour).mul(throughLight()).mul(tone).mul(0.9);
  sunlight.shade(material, false);
  return material;
}

/** Light glowing through needles when looking toward the sun. */
function throughLight() {
  const gaze = positionWorld.sub(eye).normalize();
  return max(gaze.dot(vec3(SUN.x, SUN.y, SUN.z)), float(0)).pow(3).mul(0.55);
}

function distantMaterial(sunlight: Sunlight): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
  const { form, position, view } = scattered(FAR, 1e6);
  const tone = attribute<'float'>('tone', 'float');
  const colour = mix(vec3(0.03, 0.044, 0.03), vec3(0.052, 0.06, 0.03), form.w).mul(smoothstep(0, 1, tone).mul(1.35).add(0.35));
  material.positionNode = position;
  material.normalNode = view;
  material.colorNode = colour;
  material.emissiveNode = colour.mul(sunColour).mul(throughLight()).mul(0.7);
  sunlight.shade(material, false);
  return material;
}

interface Whorls { from: number; levels: number; cards: number; droop: number; lift: number; width: number }

/** Branches as textured cards around a trunk. Unit height, and roughly unit radius at the widest. */
function buildTree(species: 0 | 1, level: 0 | 1): THREE.BufferGeometry {
  const full = level === 0;
  const w: Whorls = species === 0
    ? { from: 0.19, levels: full ? 19 : 10, cards: full ? 7 : 5, droop: 0.4, lift: 0.2, width: full ? 0.78 : 1.12 }
    : { from: 0.04, levels: full ? 26 : 13, cards: full ? 7 : 5, droop: 0.7, lift: 0.04, width: full ? 0.74 : 1.1 };
  const [v0, v1] = species === 0 ? SHEET.pine : SHEET.spruce;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const tones: number[] = [];
  const index: number[] = [];
  const along = full ? 2 : 1;
  const aspect = species === 0 ? 0.235 : 0.17;
  for (let l = 0; l < w.levels; l++) {
    const t = l / (w.levels - 1);
    const y = w.from + (0.965 - w.from) * t ** 0.92;
    const rise = (y - w.from) / (1 - w.from);
    const profile = species === 0 ? Math.min(1, 0.6 + rise * 1.7) * (1 - rise * 0.86) ** 0.85 : (1 - rise) ** 0.94 * 0.95 + 0.1;
    for (let c = 0; c < w.cards; c++) {
      const r = (k: number): number => hash2(l * 16 + c, k, 300 + species);
      const angle = ((c + (l % 2) * 0.5 + (r(0) - 0.5) * 0.55) / w.cards) * Math.PI * 2;
      const length = profile * (0.8 + r(1) * 0.34);
      const wide = length * w.width * (0.85 + r(2) * 0.3) * 0.5;
      const [sx, cx] = [Math.sin(angle), Math.cos(angle)];
      const first = positions.length / 3;
      const drop = w.droop * (1 - rise * 0.75) * (0.8 + r(3) * 0.4);
      const yy = y + (r(4) - 0.5) * 0.02;
      for (let i = 0; i <= along; i++) {
        const u = i / along;
        const out = u * length;
        for (let j = 0; j <= 2; j++) {
          const v = j / 2;
          const side = (v - 0.5) * 2 * wide;
          // Heights are in units of tree height, so horizontal lengths are scaled to match.
          const fall = (-drop * u ** 1.4 + w.lift * u) * length * aspect * 1.7 - Math.abs(v - 0.5) * 2 * wide * aspect * 0.42;
          positions.push(sx * out + cx * side, yy + fall, cx * out - sx * side);
          const [nx, nz] = [sx * (0.35 + u * 0.5) + cx * (v - 0.5) * 0.7, cx * (0.35 + u * 0.5) - sx * (v - 0.5) * 0.7];
          const ny = 0.62 + rise * 0.3;
          const n = Math.hypot(nx, ny, nz);
          normals.push(nx / n, ny / n, nz / n);
          uvs.push(0.02 + u * 0.96, v0 + (v1 - v0) * (0.02 + v * 0.96));
          tones.push(Math.min(1, 0.16 + u * 0.52 + rise * 0.34));
        }
      }
      for (let i = 0; i < along; i++) {
        for (let j = 0; j < 2; j++) {
          const a = first + i * 3 + j;
          index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
        }
      }
    }
  }
  // The leading shoot, as two upright cards that cross.
  for (const angle of [0.3, 0.3 + Math.PI / 2]) {
    const first = positions.length / 3;
    const wide = 0.085;
    for (const [u, side] of [[0, -1], [0, 1], [1, -1], [1, 1]] as const) {
      positions.push(Math.sin(angle) * side * wide, 0.9 + u * 0.12, Math.cos(angle) * side * wide);
      normals.push(Math.sin(angle) * side * 0.5, 0.86, Math.cos(angle) * side * 0.5);
      uvs.push(0.45 + u * 0.53, v0 + (v1 - v0) * (0.5 + side * 0.22));
      tones.push(0.85);
    }
    index.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  crown.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  crown.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  crown.setAttribute('tone', new THREE.Float32BufferAttribute(tones, 1));
  crown.setIndex(index);

  // Trunk radius is a share of the spread, which grows with the tree.
  const thick = species === 0 ? 0.095 : 0.12;
  const trunk = new THREE.CylinderGeometry(thick * 0.1, thick, 0.94, full ? 8 : 5, full ? 3 : 1).translate(0, 0.47, 0);
  const p = trunk.getAttribute('position');
  const coords = trunk.getAttribute('uv');
  const tone = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    // Bark runs up the trunk, and flares at the root.
    if (p.getY(i) < 0.01) p.setXYZ(i, p.getX(i) * 1.45, p.getY(i), p.getZ(i) * 1.45);
    coords.setXY(i, coords.getY(i) * 5, SHEET.bark[0] + (SHEET.bark[1] - SHEET.bark[0]) * coords.getX(i));
    tone[i] = 0.62 - p.getY(i) * 0.4;
  }
  trunk.setAttribute('tone', new THREE.BufferAttribute(tone, 1));
  return mergeGeometries([crown, trunk]);
}

/** Ragged stacked cones that match the outline of the detailed tree from far away. */
function buildDistantTree(species: 0 | 1): THREE.BufferGeometry {
  const tiers = species === 0 ? 5 : 6;
  const from = species === 0 ? 0.16 : 0.03;
  const points = 10;
  const parts: THREE.BufferGeometry[] = [];
  for (let t = 0; t < tiers; t++) {
    const rise = t / tiers;
    const y = from + (1 - from) * rise;
    const radius = species === 0 ? 0.86 * Math.min(1, 0.7 + rise * 1.4) * (1 - rise * 0.86) : 0.95 * (1 - rise) ** 0.95 + 0.04;
    const height = (1 - from) * (t === tiers - 1 ? 1 - rise : 1.75 / tiers);
    const cone = new THREE.ConeGeometry(radius, height, points, 1, true).translate(0, height / 2, 0);
    const p = cone.getAttribute('position');
    const normal = cone.getAttribute('normal');
    const tone = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const rim = p.getY(i) < height * 0.5;
      if (rim) {
        // Alternate long and short points. The seam repeats the first one.
        const k = (i % (points + 1)) % points;
        const s = (k % 2 ? 0.62 : 1.05) * (0.86 + hash2(k, t, 40 + species) * 0.3);
        p.setXYZ(i, p.getX(i) * s, p.getY(i) - (k % 2 ? -0.02 : 0.03), p.getZ(i) * s);
      }
      normal.setXYZ(i, normal.getX(i) * 0.8, 0.6, normal.getZ(i) * 0.8);
      tone[i] = Math.min(1, (rim ? 0.42 : 0.2) + rise * 0.5);
    }
    cone.translate(0, y, 0).rotateY(t * 1.1);
    cone.setAttribute('tone', new THREE.BufferAttribute(tone, 1));
    cone.deleteAttribute('uv');
    parts.push(cone);
  }
  return mergeGeometries(parts);
}
