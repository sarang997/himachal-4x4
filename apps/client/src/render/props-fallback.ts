import { MODELS, type ModelName } from '@switchback/world';
import { VEHICLES, type VehicleName } from '@switchback/sim';
import * as THREE from 'three/webgpu';
import { isParked, type Detail, type PropAsset, type Shape, type ShapeName, type WheelName } from './props.ts';

const TONES: Partial<Record<string, number>> = { cow: 0xb59a78, cow_lying: 0xb59a78, hay: 0xb79a55, wood: 0x6b4d34, pole: 0x5a4636, rail: 0xa9adb0, parapet: 0xe4e1d6 };

/** Packs plain blocks into the same form as a loaded model. */
function blocks(parts: readonly { shape: THREE.BufferGeometry; colour: number; paint?: boolean }[]): Detail {
  const position: number[] = [];
  const normal: number[] = [];
  const tone: number[] = [];
  const finish: number[] = [];
  const index: number[] = [];
  for (const { shape, colour, paint } of parts) {
    const first = position.length / 3;
    const [p, n] = [shape.getAttribute('position'), shape.getAttribute('normal')];
    const c = new THREE.Color(colour);
    for (let i = 0; i < p.count; i++) {
      position.push(p.getX(i), p.getY(i), p.getZ(i));
      normal.push(n.getX(i) * 32767, n.getY(i) * 32767, n.getZ(i) * 32767, 0);
      tone.push(Math.sqrt(c.r) * 255, Math.sqrt(c.g) * 255, Math.sqrt(c.b) * 255, 255);
      finish.push(200, 0, paint ? 50 : 0, 0);
    }
    for (const i of shape.index!.array) index.push(first + i);
  }
  const count = position.length / 3;
  const high: Shape = {
    count, position: Float32Array.from(position), normal: Int16Array.from(normal), uv: new Uint16Array(count * 2), tone: Uint8Array.from(tone), finish: Uint8Array.from(finish), index: Uint32Array.from(index),
  };
  return { high, low: high };
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** Plain stand-ins with the right sizes, so that the road stays playable if the models cannot load. */
export function createFallbackProps(): PropAsset {
  const shapes: Partial<Record<ShapeName, Detail>> = {};
  for (const [name, solids] of Object.entries(MODELS) as [ModelName, readonly (readonly number[])[]][]) {
    if (isParked(name)) continue;
    shapes[name] = blocks(solids.map(([x, y, z, hx, hy, hz]) => ({ shape: box(hx! * 2, hy! * 2, hz! * 2, x!, y!, z!), colour: TONES[name] ?? 0xcfc6b4, paint: !TONES[name] })));
  }
  for (const [name, { width, height, length }] of Object.entries(VEHICLES) as [VehicleName, (typeof VEHICLES)[VehicleName]][]) {
    const tall = name === 'bus' || name === 'lorry';
    shapes[name] = blocks([
      { shape: box(width, height * 0.5, length, 0, height * 0.42, 0), colour: 0xffffff, paint: true },
      { shape: box(width * 0.9, height * 0.34, length * (tall ? 0.94 : 0.5), 0, height * 0.83, tall ? 0 : -length * 0.06), colour: tall ? 0xffffff : 0x20262a, paint: tall },
    ]);
  }
  for (const [name, r, w] of [['wheel_heavy', 0.5, 0.27], ['wheel_light', 0.35, 0.22], ['wheel_bike', 0.315, 0.09]] as const satisfies readonly (readonly [WheelName, number, number])[]) {
    shapes[name] = blocks([{ shape: new THREE.CylinderGeometry(r, r, w, 14).rotateZ(Math.PI / 2), colour: 0x1c1c1d }]);
  }
  const atlas = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  atlas.needsUpdate = true;
  return { shapes: shapes as Record<ShapeName, Detail>, atlas };
}
