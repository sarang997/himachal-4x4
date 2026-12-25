// Draws a shaded relief of the valley from above, to check a route before driving it.
// Usage: node tools/map/preview.ts out.png
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { createValley, Surface } from '@switchback/world';

const began = performance.now();
const map = createValley();
console.log(`generated in ${(performance.now() - began).toFixed(0)} ms`);
const n = map.cells + 1;
const h = (x: number, z: number): number => map.heights[Math.min(n - 1, Math.max(0, z)) * n + Math.min(n - 1, Math.max(0, x))]!;
const COLOUR: Record<number, [number, number, number]> = {
  [Surface.Gravel]: [214, 188, 142], [Surface.Grass]: [122, 142, 82], [Surface.Mud]: [110, 72, 44], [Surface.Bog]: [58, 34, 22], [Surface.Rock]: [150, 146, 140], [Surface.Tarmac]: [64, 66, 72], [Surface.Water]: [70, 130, 170],
};
const raw = Buffer.alloc((n * 3 + 1) * n);
// North (+Z) is up and +X is to the left, which is how the ground looks to someone facing north from above.
const put = (ix: number, iz: number, c: readonly number[]): void => {
  const at = (n - 1 - iz) * (n * 3 + 1) + 1 + (n - 1 - ix) * 3;
  if (ix >= 0 && iz >= 0 && ix < n && iz < n) c.forEach((v, i) => { raw[at + i] = Math.max(0, Math.min(255, v)); });
};
for (let iz = 0; iz < n; iz++) {
  for (let ix = 0; ix < n; ix++) {
    const nx = h(ix - 1, iz) - h(ix + 1, iz);
    const nz = h(ix, iz - 1) - h(ix, iz + 1);
    const light = Math.max(0.15, (nx * 0.62 + 2 * 0.5 - nz * 0.42) / Math.hypot(nx, 2, nz)) * 1.5;
    const contour = Math.floor(h(ix, iz) / 10) !== Math.floor(h(ix + 1, iz) / 10) || Math.floor(h(ix, iz) / 10) !== Math.floor(h(ix, iz + 1) / 10) ? 0.75 : 1;
    put(ix, iz, COLOUR[map.surfaceAt(ix - 512, iz - 512)]!.map((c) => c * light * contour));
  }
}
let trees = 0;
for (const p of map.props) {
  if (p.kind === 'tree') trees++;
  const c = p.kind === 'tree' ? [34, 66, 38] : p.kind === 'rock' ? [90, 90, 90] : [220, 40, 40];
  for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) put(Math.round(p.position.x + 512) + dx, Math.round(p.position.z + 512) + dz, c);
}
for (const c of [...map.checkpoints, ...map.spawns]) for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) put(Math.round(c.x + 512) + a, Math.round(c.z + 512) + b, [255, 40, 200]);
const chunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
  return out;
};
const head = Buffer.alloc(13);
head.writeUInt32BE(n, 0);
head.writeUInt32BE(n, 4);
head.set([8, 2, 0, 0, 0], 8);
writeFileSync(process.argv[2] ?? 'valley.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));

console.log({ trees, props: map.props.length });
for (const t of [...map.trails, map.highway!.road]) {
  let steepest = 0;
  let climb = 0;
  let where = 0;
  for (let i = 10; i < t.count; i++) {
    const grade = (t.y[i]! - t.y[i - 10]!) / 10;
    climb += Math.max(0, t.y[i]! - t.y[i - 1]!);
    if (Math.abs(grade) > Math.abs(steepest)) { steepest = grade; where = i; }
  }
  console.log(t.name, { metres: Math.round(t.length), climb: Math.round(climb), steepest: `${(steepest * 100).toFixed(0)}% at ${where} m (${t.x[where]!.toFixed(0)}, ${t.z[where]!.toFixed(0)})`, from: t.y[0]!.toFixed(1), to: t.y[t.count - 1]!.toFixed(1) });
}
console.log(map.checkpoints.map((c) => `${c.name} ${c.x.toFixed(0)},${c.z.toFixed(0)} h${h(Math.round(c.x + 512), Math.round(c.z + 512)).toFixed(0)}`).join(' | '));
