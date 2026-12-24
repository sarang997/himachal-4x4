import * as THREE from 'three/webgpu';
import { PALETTE } from './palette.ts';

/** Painted board on a post, facing -Z before it is turned. */
export function createSign(lines: readonly string[], width = 1.5): THREE.Group {
  const post = new THREE.MeshStandardNodeMaterial({ color: PALETTE.bark, roughness: 1 });
  const sign = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.9, 0.1), post);
  pole.position.y = 0.95;
  const height = 0.3 + lines.length * 0.32;
  const face = new THREE.MeshStandardNodeMaterial({ map: paint(lines, width / height), roughness: 0.8 });
  const board = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.06), [post, post, post, post, post, face]);
  board.position.set(0, 1.95 - height / 2, -0.08);
  pole.castShadow = board.castShadow = true;
  pole.receiveShadow = board.receiveShadow = true;
  sign.add(pole, board);
  return sign;
}

function paint(lines: readonly string[], aspect: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const height = lines.length * 100 + 60;
  const width = Math.round(height * aspect);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#eadfc4';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#c8452c';
  ctx.lineWidth = 12;
  ctx.strokeRect(12, 12, width - 24, height - 24);
  ctx.fillStyle = '#2b2a26';
  ctx.font = '700 84px "DIN Alternate", Bahnschrift, "Arial Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line, width / 2, 82 + i * 100, width - 54));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
