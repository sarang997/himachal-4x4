import * as THREE from 'three/webgpu';

const WIDTH = 512;
const HEIGHT = 512;
/** Where each picture lies on the sheet, as V from and to. Branches run from the trunk at U = 0. */
export const SHEET = { pine: [0.0, 0.4], spruce: [0.4, 0.8], bark: [0.82, 0.99] } as const;

let seed = 1;
const random = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return (seed >>> 0) / 4294967296;
};

/** Paints a branch of each species and a strip of bark. All of it is original and drawn at start-up. */
export function createFoliageSheet(): THREE.DataTexture {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.lineCap = 'round';
  seed = 77;
  paintBranch(ctx, SHEET.pine, { twigs: 12, spread: 0.95, needle: 17, density: 0.78, hue: 96, gap: 0.26 });
  paintBranch(ctx, SHEET.spruce, { twigs: 17, spread: 0.9, needle: 11, density: 1.25, hue: 118, gap: 0.12 });
  paintBark(ctx, SHEET.bark);
  return withMipmaps(ctx.getImageData(0, 0, WIDTH, HEIGHT));
}

interface BranchStyle {
  twigs: number;
  /** Reach of the longest twigs as a share of the half width. */
  spread: number;
  /** Needle length in pixels. */
  needle: number;
  density: number;
  hue: number;
  /** Bare share of the stem next to the trunk. */
  gap: number;
}

function paintBranch(ctx: CanvasRenderingContext2D, [v0, v1]: readonly [number, number], style: BranchStyle): void {
  const top = v0 * HEIGHT;
  const middle = ((v0 + v1) / 2) * HEIGHT;
  const half = ((v1 - v0) / 2) * HEIGHT - 8;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, WIDTH, (v1 - v0) * HEIGHT);
  ctx.clip();
  const stems: { x: number; y: number; angle: number; length: number; order: number }[] = [];
  const end = WIDTH - 26;
  stems.push({ x: 0, y: middle, angle: 0, length: end, order: 0 });
  for (let i = 0; i < style.twigs; i++) {
    const t = style.gap + ((1 - style.gap) * i) / style.twigs;
    // Longest a third of the way out, tapering to the tip.
    const reach = half * style.spread * Math.min(1, 0.45 + (t - style.gap) * 2.2) * Math.min(1, (1.04 - t) * 1.75);
    for (const side of [-1, 1]) {
      const angle = side * (0.72 + random() * 0.32);
      const length = (reach * (0.8 + random() * 0.35)) / Math.sin(Math.abs(angle));
      const twig = { x: t * end, y: middle, angle, length, order: 1 };
      stems.push(twig);
      for (let k = 1; k < 4; k++) {
        if (length < 50) continue;
        const f = 0.24 + k * 0.19;
        stems.push({
          x: twig.x + Math.cos(angle) * length * f, y: twig.y + Math.sin(angle) * length * f, angle: angle + (k % 2 ? -1 : 1) * side * 0.65, length: length * (0.46 - k * 0.07), order: 2,
        });
      }
    }
  }
  // Dark needles underneath first, then lighter ones over them.
  for (const pass of [0, 1, 2]) {
    for (const s of stems) {
      if (pass === 0) {
        ctx.strokeStyle = s.order === 0 ? '#4c3826' : '#54412b';
        ctx.lineWidth = s.order === 0 ? 6 : s.order === 1 ? 2.6 : 1.6;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x + Math.cos(s.angle) * s.length, s.y + Math.sin(s.angle) * s.length);
        ctx.stroke();
      }
      const from = s.order === 0 ? style.gap * s.length : 0;
      const count = Math.floor(((s.length - from) / 3.1) * style.density);
      for (let i = 0; i < count; i++) {
        const d = from + ((s.length - from) * (i + random())) / count;
        const x = s.x + Math.cos(s.angle) * d;
        const y = s.y + Math.sin(s.angle) * d;
        const side = random() < 0.5 ? -1 : 1;
        const a = s.angle + side * (0.35 + random() * 0.85);
        const l = style.needle * (0.6 + random() * 0.6) * Math.min(1, 0.5 + (1 - d / s.length) * 1.5);
        const tip = d / s.length;
        const light = 10 + pass * 5 + random() * 8 + tip * (s.order === 0 ? 3 : 6);
        ctx.strokeStyle = `hsl(${style.hue - pass * 7 - tip * 6 + random() * 14} ${20 + random() * 12}% ${light}%)`;
        ctx.lineWidth = 2.1 - pass * 0.35;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function paintBark(ctx: CanvasRenderingContext2D, [v0, v1]: readonly [number, number]): void {
  const top = v0 * HEIGHT - 8;
  const height = (v1 - v0) * HEIGHT + 16;
  ctx.fillStyle = '#4b3b2d';
  ctx.fillRect(0, top, WIDTH, height);
  for (let i = 0; i < 900; i++) {
    const y = top + random() * height;
    const x = random() * WIDTH;
    const dark = random() < 0.55;
    ctx.fillStyle = dark ? `rgb(38 28 21 / ${0.3 + random() * 0.4})` : `rgb(126 101 78 / ${0.2 + random() * 0.35})`;
    ctx.fillRect(x, y, 14 + random() * 46, 1 + random() * (dark ? 2 : 3));
  }
}

/** Smaller copies keep the same share of the picture solid, so distant trees do not go bald. */
function withMipmaps(image: ImageData): THREE.DataTexture {
  const levels: { data: Uint8Array<ArrayBuffer>; width: number; height: number }[] = [];
  let { width, height } = image;
  let colour = new Float32Array(image.data);
  let tone = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < colour.length; i += 4) {
    const a = colour[i + 3]!;
    for (let c = 0; c < 3; c++) tone[c]! += colour[i + c]! * a;
    weight += a;
  }
  tone = tone.map((c) => c / weight);
  // Empty texels take the average colour, so that edges do not pick up black.
  for (let i = 0; i < colour.length; i += 4) if (colour[i + 3]! < 8) colour.set(tone, i);

  const solid = (data: Float32Array, scale: number): number => {
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! * scale > 127) n++;
    return n / (data.length / 4);
  };
  const target = solid(colour, 1);
  for (;;) {
    let scale = 1;
    if (levels.length > 0) {
      let [low, high] = [0.5, 6];
      for (let k = 0; k < 12; k++) {
        scale = (low + high) / 2;
        if (solid(colour, scale) < target) low = scale;
        else high = scale;
      }
    }
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = colour[i]!;
      data[i + 1] = colour[i + 1]!;
      data[i + 2] = colour[i + 2]!;
      data[i + 3] = Math.min(255, colour[i + 3]! * scale);
    }
    levels.push({ data, width, height });
    if (width === 1 && height === 1) break;
    const [w, h] = [Math.max(1, width >> 1), Math.max(1, height >> 1)];
    const next = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let alpha = 0;
        const sum = [0, 0, 0];
        const plain = [0, 0, 0];
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
          const i = (Math.min(height - 1, y * 2 + dy) * width + Math.min(width - 1, x * 2 + dx)) * 4;
          const a = colour[i + 3]!;
          alpha += a;
          for (let c = 0; c < 3; c++) {
            sum[c]! += colour[i + c]! * a;
            plain[c]! += colour[i + c]! / 4;
          }
        }
        const o = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) next[o + c] = alpha > 4 ? sum[c]! / alpha : plain[c]!;
        next[o + 3] = alpha / 4;
      }
    }
    colour = next;
    [width, height] = [w, h];
  }
  const map = new THREE.DataTexture(levels[0]!.data, WIDTH, HEIGHT);
  map.mipmaps = levels as unknown as typeof map.mipmaps;
  map.generateMipmaps = false;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.wrapS = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}
