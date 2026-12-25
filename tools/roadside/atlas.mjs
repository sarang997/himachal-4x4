/**
 * Paints the picture sheet shared by the traffic and the roadside: lorry art, lettering, signs, and tiling stone, slate, timber and tin.
 *
 *     node tools/roadside/atlas.mjs
 *
 * Everything is drawn here from scratch. Lettering uses the fonts of the computer that runs it, and only the picture is shipped.
 * Names, slogans and number plates are invented.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const SIZE = 2048;
/** name: [x, y, width, height]. Tiling patches keep a wrapped border of PAD pixels inside their rectangle. */
const PAD = 16;
const RECTS = {
  stone: [0, 0, 512, 512], slate: [512, 0, 512, 512], timber: [1024, 0, 512, 512], concrete: [1536, 0, 512, 512],
  tin: [0, 512, 256, 256], plaster: [256, 512, 256, 256], canvas: [512, 512, 256, 256], carved: [768, 512, 256, 256],
  lorrySide: [1024, 512, 1024, 256],
  lorryTail: [0, 768, 512, 384], lorryCrown: [512, 768, 512, 128], lorryNose: [512, 896, 512, 256], busSide: [1024, 768, 1024, 128],
  busFront: [1024, 896, 512, 96], busRear: [1536, 896, 512, 96], taxi: [1024, 992, 256, 64], pickupTail: [1280, 992, 512, 64], horn: [1792, 992, 256, 64],
  plate0: [1024, 1056, 256, 64], plate1: [1280, 1056, 256, 64], plate2: [1536, 1056, 256, 64], plate3: [1792, 1056, 256, 64],
  dhaba: [0, 1152, 1024, 224], tea: [1024, 1152, 512, 160], village: [1536, 1152, 512, 224], bridge: [1024, 1312, 512, 64],
  hairpinLeft: [0, 1376, 224, 224], hairpinRight: [224, 1376, 224, 224], hornSign: [448, 1376, 224, 224], steep: [672, 1376, 224, 224], rocks: [896, 1376, 224, 224], cattle: [1120, 1376, 224, 224],
  slogan0: [1344, 1376, 352, 224], slogan1: [1696, 1376, 352, 224],
  slogan2: [0, 1600, 352, 224], slogan3: [352, 1600, 352, 224], mile0: [704, 1600, 160, 224], mile1: [864, 1600, 160, 224], mile2: [1024, 1600, 160, 224],
  shutter: [1184, 1600, 288, 224], poster: [1472, 1600, 224, 224], door: [1696, 1600, 160, 224], window: [1856, 1600, 192, 224],
  chevron: [0, 1824, 192, 192], rug: [192, 1824, 256, 192], flags: [448, 1824, 640, 128], tunnel: [1088, 1824, 640, 128],
  white: [1984, 1984, 64, 64],
};

function paint({ SIZE, PAD, RECTS }) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, SIZE, SIZE);
  let seed = 11;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const between = (a, b) => a + rnd() * (b - a);
  const HINDI = '"Kohinoor Devanagari", "Devanagari Sangam MN", "Noto Sans Devanagari", sans-serif';
  const LATIN = '"Avenir Next Condensed", "Arial Narrow", sans-serif';

  /** Draws in a patch's own coordinates, clipped to it. */
  const on = (name, draw) => {
    const [x, y, w, h] = RECTS[name];
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.translate(x, y);
    draw(w, h);
    c.restore();
  };
  /** Draws a repeating patch: the drawing is stamped nine times so that every edge meets its opposite. */
  const tiling = (name, draw) => on(name, (w, h) => {
    const [iw, ih] = [w - PAD * 2, h - PAD * 2];
    const tile = document.createElement('canvas');
    tile.width = iw;
    tile.height = ih;
    const t = tile.getContext('2d');
    draw(t, iw, ih);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) c.drawImage(tile, PAD + i * iw, PAD + j * ih);
  });
  const fill = (g, colour, x, y, w, h) => { g.fillStyle = colour; g.fillRect(x, y, w, h); };
  const grey = (v, tint = [1, 1, 1], a = 1) => `rgba(${tint.map((k) => Math.max(0, Math.min(255, Math.round(v * k)))).join()},${a})`;
  /** Wrapped soft stains. */
  const stains = (g, w, h, count, colour, size) => {
    for (let i = 0; i < count; i++) {
      const [x, y, r] = [rnd() * w, rnd() * h, between(size * 0.3, size)];
      for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
        const q = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        q.addColorStop(0, colour);
        q.addColorStop(1, colour.replace(/[\d.]+\)$/, '0)'));
        g.fillStyle = q;
        g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
  };
  const speckle = (g, w, h, count, light, a) => {
    for (let i = 0; i < count; i++) fill(g, rnd() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(${light},${a})`, rnd() * w, rnd() * h, between(1, 2.6), between(1, 2.6));
  };

  // --- Tiling patches -------------------------------------------------------------------------
  tiling('stone', (g, w, h) => {
    // Kath-kuni masonry: flat dry-laid courses.
    fill(g, '#3c362e', 0, 0, w, h);
    const rows = 11;
    for (let r = 0; r < rows; r++) {
      const [top, tall] = [(r * h) / rows, h / rows];
      let x = between(-30, 0);
      const first = x;
      while (x < w + first) {
        const wide = Math.min(between(38, 104), Math.max(24, w + first - x));
        const v = between(118, 182);
        const tint = [[1, 0.95, 0.86], [0.94, 0.95, 0.96], [1, 0.9, 0.78]][Math.floor(rnd() * 3)];
        for (const dx of [0, w, -w]) {
          g.fillStyle = grey(v, tint);
          g.beginPath();
          g.roundRect(x + dx + 1.5, top + 1.5, wide - 3, tall - 3, 5);
          g.fill();
          fill(g, 'rgba(255,250,235,0.22)', x + dx + 4, top + 2, wide - 8, 3);
          fill(g, 'rgba(0,0,0,0.25)', x + dx + 4, top + tall - 6, wide - 8, 4);
        }
        x += wide;
      }
    }
    stains(g, w, h, 26, 'rgba(60,58,30,0.22)', 60);
    speckle(g, w, h, 5200, '255,246,225', 0.12);
  });
  tiling('slate', (g, w, h) => {
    // Rough slates, laid in overlapping rows from the top down.
    fill(g, '#2b2e31', 0, 0, w, h);
    const rows = 8;
    for (let r = 0; r <= rows; r++) {
      const [top, tall] = [((r - 1) * h) / rows, h / rows];
      const wide = w / 9;
      for (let k = -1; k <= 9; k++) {
        const x = k * wide + (r % 2) * wide * 0.5;
        const v = 78 + ((k + 18) % 9 * 37 + (r % rows) * 53) % 58;
        const drop = ((k + 18) % 9 * 17 + (r % rows) * 29) % 9;
        g.fillStyle = grey(v, [0.95, 1, 1.05]);
        g.fillRect(x + 1.5, top, wide - 3, tall + drop);
        fill(g, 'rgba(0,0,0,0.42)', x + 1.5, top + tall + drop - 4, wide - 3, 4);
        fill(g, 'rgba(255,255,255,0.08)', x + 2, top + drop, 3, tall);
      }
    }
    stains(g, w, h, 22, 'rgba(116,118,62,0.26)', 34);
    speckle(g, w, h, 4200, '230,235,240', 0.1);
  });
  tiling('timber', (g, w, h) => {
    const planks = 8;
    for (let k = 0; k < planks; k++) {
      const [x, wide] = [(k * w) / planks, w / planks];
      const v = between(92, 138);
      fill(g, grey(v, [1, 0.72, 0.48]), x, 0, wide, h);
      for (let i = 0; i < 26; i++) {
        const at = x + rnd() * wide;
        g.strokeStyle = `rgba(${rnd() < 0.6 ? '30,16,8' : '225,180,130'},${between(0.05, 0.2)})`;
        g.lineWidth = between(0.6, 2);
        g.beginPath();
        const [a, b, bend] = [rnd() * h, rnd() * h, between(-4, 4)];
        g.moveTo(at, 0);
        g.bezierCurveTo(at + bend, Math.min(a, b), at - bend, Math.max(a, b), at, h);
        g.stroke();
      }
      fill(g, 'rgba(16,8,4,0.75)', x, 0, 2.5, h);
      fill(g, 'rgba(255,220,170,0.14)', x + 2.5, 0, 2, h);
    }
    stains(g, w, h, 12, 'rgba(30,18,10,0.25)', 60);
  });
  tiling('concrete', (g, w, h) => {
    fill(g, '#a5a29a', 0, 0, w, h);
    stains(g, w, h, 40, 'rgba(70,68,58,0.14)', 90);
    stains(g, w, h, 26, 'rgba(232,228,216,0.18)', 70);
    for (let i = 0; i < 22; i++) {
      // Water streaks.
      const [x, wide] = [rnd() * w, between(4, 22)];
      const q = g.createLinearGradient(x, 0, x + wide, 0);
      const dark = `rgba(50,50,42,${between(0.05, 0.16)})`;
      q.addColorStop(0, 'rgba(50,50,42,0)');
      q.addColorStop(0.5, dark);
      q.addColorStop(1, 'rgba(50,50,42,0)');
      g.fillStyle = q;
      g.fillRect(x, 0, wide, h);
    }
    for (const y of [h * 0.25, h * 0.75]) fill(g, 'rgba(40,40,36,0.4)', 0, y, w, 2.5);
    speckle(g, w, h, 9000, '245,242,230', 0.1);
  });
  tiling('tin', (g, w, h) => {
    const waves = 14;
    for (let x = 0; x < w; x++) fill(g, grey(178 + 46 * Math.sin((x / w) * waves * Math.PI * 2)), x, 0, 1, h);
    stains(g, w, h, 16, 'rgba(120,62,24,0.3)', 30);
    speckle(g, w, h, 900, '255,255,255', 0.1);
  });
  tiling('plaster', (g, w, h) => {
    fill(g, '#e9e6de', 0, 0, w, h);
    stains(g, w, h, 24, 'rgba(120,108,84,0.13)', 50);
    speckle(g, w, h, 2600, '255,255,255', 0.09);
  });
  tiling('canvas', (g, w, h) => {
    fill(g, '#d6d2c4', 0, 0, w, h);
    for (let i = 0; i < w; i += 4) fill(g, 'rgba(0,0,0,0.07)', i, 0, 1.5, h);
    for (let i = 0; i < h; i += 4) fill(g, 'rgba(0,0,0,0.07)', 0, i, w, 1.5);
    stains(g, w, h, 18, 'rgba(60,52,36,0.24)', 44);
  });
  tiling('carved', (g, w, h) => {
    // Carved cedar with a running pattern of diamonds and flowers.
    fill(g, '#7a4a2a', 0, 0, w, h);
    const n = 4;
    const s = w / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.save();
      g.translate((i + 0.5) * s, (j + 0.5) * s);
      g.strokeStyle = '#3a1f10';
      g.lineWidth = 4;
      g.strokeRect(-s / 2 + 3, -s / 2 + 3, s - 6, s - 6);
      for (let k = 0; k < 8; k++) {
        g.rotate(Math.PI / 4);
        g.fillStyle = k % 2 ? '#a56a3c' : '#8f5831';
        g.beginPath();
        g.ellipse(0, -s * 0.22, s * 0.07, s * 0.16, 0, 0, 7);
        g.fill();
        g.stroke();
      }
      g.fillStyle = '#c4884e';
      g.beginPath();
      g.arc(0, 0, s * 0.07, 0, 7);
      g.fill();
      g.restore();
    }
  });

  // --- Lettering and pictures -----------------------------------------------------------------
  /** Text that always fits its box. */
  const text = (s, x, y, size, colour, { font = LATIN, weight = 700, width = 1e9, outline = null, shadow = null, align = 'center' } = {}) => {
    let px = size;
    do {
      c.font = `${weight} ${px}px ${font}`;
      px -= 1;
    } while (c.measureText(s).width > width && px > 6);
    c.textAlign = align;
    c.textBaseline = 'middle';
    if (shadow) {
      c.fillStyle = shadow;
      c.fillText(s, x + size * 0.05, y + size * 0.06);
    }
    if (outline) {
      c.strokeStyle = outline;
      c.lineWidth = size * 0.14;
      c.lineJoin = 'round';
      c.strokeText(s, x, y);
    }
    c.fillStyle = colour;
    c.fillText(s, x, y);
  };
  const flower = (x, y, r, petals, outer, inner, heart) => {
    for (const [k, colour] of [[1, outer], [0.66, inner]]) {
      c.fillStyle = colour;
      for (let i = 0; i < petals; i++) {
        const a = (i / petals) * Math.PI * 2 + (k < 1 ? Math.PI / petals : 0);
        c.beginPath();
        c.ellipse(x + Math.cos(a) * r * 0.55 * k, y + Math.sin(a) * r * 0.55 * k, r * 0.48 * k, r * 0.24 * k, a, 0, 7);
        c.fill();
      }
    }
    c.fillStyle = heart;
    c.beginPath();
    c.arc(x, y, r * 0.2, 0, 7);
    c.fill();
  };
  const leaf = (x, y, r, a, colour) => {
    c.fillStyle = colour;
    c.beginPath();
    c.ellipse(x, y, r, r * 0.36, a, 0, 7);
    c.fill();
  };
  /** Border of alternating diamonds between two lines, as painted along every lorry. */
  const border = (x, y, w, h, back, a, b) => {
    c.fillStyle = back;
    c.fillRect(x, y, w, h);
    const across = w > h;
    const size = Math.min(w, h);
    const n = Math.round(Math.max(w, h) / size);
    const pitch = Math.max(w, h) / n;
    for (let i = 0; i < n; i++) {
      const [cx, cy] = across ? [x + (i + 0.5) * pitch, y + h / 2] : [x + w / 2, y + (i + 0.5) * pitch];
      c.fillStyle = i % 2 ? a : b;
      c.beginPath();
      c.moveTo(cx - size * 0.4, cy);
      c.lineTo(cx, cy - size * 0.4);
      c.lineTo(cx + size * 0.4, cy);
      c.lineTo(cx, cy + size * 0.4);
      c.fill();
    }
  };
  const mountains = (x, y, w, h) => {
    const sky = c.createLinearGradient(0, y, 0, y + h);
    sky.addColorStop(0, '#f2a03c');
    sky.addColorStop(0.6, '#f8d58a');
    sky.addColorStop(1, '#5da7c4');
    c.fillStyle = sky;
    c.fillRect(x, y, w, h);
    c.fillStyle = '#d8402c';
    c.beginPath();
    c.arc(x + w * 0.5, y + h * 0.42, h * 0.16, 0, 7);
    c.fill();
    for (const [base, tall, colour] of [[0.78, 0.5, '#5673a8'], [0.9, 0.34, '#2f6a4d']]) {
      for (let i = 0; i < 4; i++) {
        const cx = x + ((i + 0.4) / 3.6) * w;
        c.fillStyle = colour;
        c.beginPath();
        c.moveTo(cx - w * 0.2, y + h * base);
        c.lineTo(cx, y + h * (base - tall));
        c.lineTo(cx + w * 0.2, y + h * base);
        c.fill();
        if (tall < 0.4) continue;
        c.fillStyle = '#fff';
        c.beginPath();
        c.moveTo(cx - w * 0.055, y + h * (base - tall * 0.72));
        c.lineTo(cx, y + h * (base - tall));
        c.lineTo(cx + w * 0.055, y + h * (base - tall * 0.72));
        c.fill();
      }
    }
    c.fillStyle = '#2f6a4d';
    c.fillRect(x, y + h * 0.88, w, h * 0.12);
  };
  const peacock = (x, y, s, flip) => {
    c.save();
    c.translate(x, y);
    c.scale(flip * s, s);
    for (let i = 0; i < 9; i++) {
      const a = -2.9 + i * 0.17;
      const [px, py] = [Math.cos(a) * 62, Math.sin(a) * 62];
      c.strokeStyle = '#1e8a58';
      c.lineWidth = 5;
      c.beginPath();
      c.moveTo(0, 8);
      c.lineTo(px, py);
      c.stroke();
      for (const [r, colour] of [[11, '#1e8a58'], [7.5, '#f0b429'], [4.5, '#14306f']]) {
        c.fillStyle = colour;
        c.beginPath();
        c.arc(px, py, r, 0, 7);
        c.fill();
      }
    }
    c.fillStyle = '#38c6e0';
    c.beginPath();
    c.ellipse(4, 12, 24, 14, -0.3, 0, 7);
    c.fill();
    c.lineWidth = 11;
    c.lineCap = 'round';
    c.strokeStyle = '#38c6e0';
    c.beginPath();
    c.moveTo(20, 6);
    c.quadraticCurveTo(38, -8, 30, -34);
    c.stroke();
    c.beginPath();
    c.arc(31, -38, 8.5, 0, 7);
    c.fill();
    c.fillStyle = '#f0b429';
    c.beginPath();
    c.moveTo(38, -41);
    c.lineTo(52, -36);
    c.lineTo(38, -34);
    c.fill();
    c.restore();
  };
  const wear = (w, h, count = 500) => speckle(c, w, h, count, '120,100,70', 0.12);

  on('lorrySide', (w, h) => {
    fill(c, '#c8321f', 0, 0, w, h);
    border(0, 0, w, 26, '#173f8f', '#f6c431', '#ffffff');
    border(0, h - 26, w, 26, '#173f8f', '#f6c431', '#ffffff');
    const n = 6;
    for (let i = 0; i < n; i++) {
      const [x, wide] = [(i * w) / n, w / n];
      const [cx, cy] = [x + wide / 2, h / 2];
      c.fillStyle = ['#f6c431', '#1d7d53', '#1c4fae'][i % 3];
      c.beginPath();
      c.roundRect(x + 10, 36, wide - 20, h - 72, 18);
      c.fill();
      c.strokeStyle = '#fff';
      c.lineWidth = 4;
      c.stroke();
      if (i % 3 === 1) {
        c.save();
        c.beginPath();
        c.roundRect(x + 18, 44, wide - 36, h - 88, 12);
        c.clip();
        mountains(x + 18, 44, wide - 36, h - 88);
        c.restore();
      } else if (i % 3 === 0) {
        for (const s of [-1, 1]) for (const k of [-1, 1]) leaf(cx + s * 38, cy + k * 34, 24, s * k * 0.8, '#1d7d53');
        flower(cx, cy, 50, 8, '#d81e5b', '#ff8fb1', '#fff3c4');
      } else peacock(cx, cy + 22, 0.92, i > 3 ? -1 : 1);
      fill(c, '#7a1a10', x - 2.5, 26, 5, h - 52);
    }
    wear(w, h);
  });
  on('lorryTail', (w, h) => {
    fill(c, '#1b4a9e', 0, 0, w, h);
    border(0, 0, w, 28, '#c8321f', '#f6c431', '#ffffff');
    border(0, h - 28, w, 28, '#c8321f', '#f6c431', '#ffffff');
    border(0, 28, 24, h - 56, '#c8321f', '#f6c431', '#ffffff');
    border(w - 24, 28, 24, h - 56, '#c8321f', '#f6c431', '#ffffff');
    text('HORN', w * 0.27, 84, 84, '#f6c431', { width: 190, shadow: '#0a1d44' });
    text('PLEASE', w * 0.73, 84, 84, '#f6c431', { width: 190, shadow: '#0a1d44' });
    c.fillStyle = '#c8321f';
    c.beginPath();
    c.arc(w / 2, 178, 48, 0, 7);
    c.fill();
    c.strokeStyle = '#fff';
    c.lineWidth = 5;
    c.stroke();
    text('OK', w / 2, 182, 66, '#fff', { shadow: '#5c0f08' });
    peacock(w * 0.2, 196, 0.8, 1);
    peacock(w * 0.8, 196, 0.8, -1);
    text('फिर मिलेंगे', w / 2, 266, 48, '#fff', { font: HINDI, width: 330, shadow: '#0a1d44' });
    text('USE DIPPER AT NIGHT', w / 2, 322, 34, '#f6c431', { width: 380 });
    wear(w, h);
  });
  on('lorryCrown', (w, h) => {
    fill(c, '#f3b11f', 0, 0, w, h);
    border(0, h - 20, w, 20, '#1d7d53', '#fff', '#c8321f');
    flower(56, 52, 40, 8, '#d81e5b', '#ff9dbb', '#fff3c4');
    flower(w - 56, 52, 40, 8, '#d81e5b', '#ff9dbb', '#fff3c4');
    text('पहाड़ों का राजा', w / 2, 56, 68, '#b3200f', { font: HINDI, width: 300, outline: '#fff' });
  });
  on('lorryNose', (w, h) => {
    fill(c, '#e0681c', 0, 0, w, h);
    border(0, 0, w, 22, '#173f8f', '#f6c431', '#fff');
    for (const s of [-1, 1]) {
      flower(w / 2 + s * 180, 140, 52, 9, '#fff', '#f6c431', '#c8321f');
      for (const k of [-1, 1]) leaf(w / 2 + s * 116, 140 + k * 30, 26, s * k * 0.6, '#1d7d53');
    }
  });
  on('busSide', (w, h) => {
    fill(c, '#f1ead6', 0, 0, w, h);
    fill(c, '#d9641e', 0, h * 0.74, w, h * 0.1);
    text('हिमसागर परिवहन', w * 0.24, h * 0.36, 62, '#1b5a3a', { font: HINDI, width: 420 });
    text('HIMSAGAR ROADWAYS', w * 0.74, h * 0.38, 56, '#1b5a3a', { width: 460 });
  });
  on('busFront', (w, h) => {
    fill(c, '#15120c', 0, 0, w, h);
    text('देवताल – सरोत', w * 0.5, h * 0.52, 66, '#ffc234', { font: HINDI, width: w - 40 });
  });
  on('busRear', (w, h) => {
    fill(c, '#f1ead6', 0, 0, w, h);
    text('कृपया दूरी बनाए रखें', w / 2, h * 0.32, 38, '#b3200f', { font: HINDI, width: w - 40 });
    text('KEEP DISTANCE', w / 2, h * 0.75, 38, '#1b5a3a', { width: w - 60 });
  });
  on('taxi', (w, h) => {
    fill(c, '#f5c518', 0, 0, w, h);
    text('TAXI  टैक्सी', w / 2, h / 2 + 2, 46, '#111', { font: `"Avenir Next Condensed", ${HINDI}`, width: w - 20 });
  });
  on('pickupTail', (w, h) => {
    fill(c, '#fff', 0, 0, w, h);
    text('ताज़ा सेब  FRESH APPLES', w / 2, h / 2 + 2, 44, '#b3200f', { font: `"Avenir Next Condensed", ${HINDI}`, width: w - 30 });
  });
  on('horn', (w, h) => {
    fill(c, '#fff', 0, 0, w, h);
    text('BLOW HORN', w / 2, h / 2 + 2, 46, '#b3200f', { width: w - 20 });
  });
  for (const [i, [number, yellow]] of [['SW 07 T 4127', true], ['SW 12 A 0963', false], ['SW 03 G 7750', true], ['SW 21 C 5318', false]].entries()) {
    on(`plate${i}`, (w, h) => {
      fill(c, yellow ? '#f2c11d' : '#f4f4ef', 0, 0, w, h);
      c.strokeStyle = '#111';
      c.lineWidth = 4;
      c.strokeRect(4, 4, w - 8, h - 8);
      text(number, w / 2, h / 2 + 2, 46, '#111', { width: w - 24 });
    });
  }
  on('dhaba', (w, h) => {
    fill(c, '#d8261c', 0, 0, w, h);
    c.strokeStyle = '#ffd23c';
    c.lineWidth = 10;
    c.strokeRect(10, 10, w - 20, h - 20);
    text('शेर-ए-पहाड़ ढाबा', w / 2, 82, 104, '#ffe04a', { font: HINDI, width: w - 120, shadow: '#5c0b06' });
    text('RAJMA CHAWAL  •  SIDDU  •  PARATHA  •  CHAI', w / 2, 176, 50, '#fff', { width: w - 80 });
    wear(w, h, 900);
  });
  on('tea', (w, h) => {
    fill(c, '#14614a', 0, 0, w, h);
    c.strokeStyle = '#f7e9c0';
    c.lineWidth = 6;
    c.strokeRect(8, 8, w - 16, h - 16);
    text('गरम चाय', w * 0.32, h * 0.5, 84, '#ffe9ab', { font: HINDI, width: w * 0.52 });
    text('TEA STALL', w * 0.79, h * 0.38, 46, '#fff', { width: w * 0.32 });
    text('MOMOS • NOODLES', w * 0.79, h * 0.68, 26, '#fff', { width: w * 0.34 });
    wear(w, h);
  });
  on('village', (w, h) => {
    fill(c, '#0f6b3c', 0, 0, w, h);
    c.strokeStyle = '#fff';
    c.lineWidth = 6;
    c.strokeRect(10, 10, w - 20, h - 20);
    text('देवताल', w / 2, 76, 92, '#fff', { font: HINDI });
    text('DEVTAAL', w / 2, 146, 54, '#fff');
    text('ऊँचाई ELEVATION 2,486 m', w / 2, 192, 28, '#fff', { font: `"Avenir Next Condensed", ${HINDI}`, width: w - 60 });
  });
  on('bridge', (w, h) => {
    fill(c, '#f5c518', 0, 0, w, h);
    text('भार सीमा  LOAD LIMIT 18 T', w / 2, h / 2 + 2, 42, '#111', { font: `"Avenir Next Condensed", ${HINDI}`, width: w - 30 });
  });

  on('tunnel', (w, h) => {
    fill(c, '#0f6b3c', 0, 0, w, h);
    c.strokeStyle = '#fff';
    c.lineWidth = 5;
    c.strokeRect(8, 8, w - 16, h - 16);
    text('सरोत सुरंग', w * 0.3, h * 0.52, 64, '#fff', { font: HINDI, width: w * 0.5 });
    text('SAROT TUNNEL', w * 0.77, h * 0.38, 42, '#fff', { width: w * 0.38 });
    text('HEADLIGHTS ON', w * 0.77, h * 0.72, 30, '#f5c518', { width: w * 0.38 });
  });

  /** Red-edged warning triangle with a pictogram. */
  const warning = (name, draw) => on(name, (w, h) => {
    fill(c, '#f3f0e6', 0, 0, w, h);
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(w / 2, 26);
    c.lineTo(w - 22, h - 34);
    c.lineTo(22, h - 34);
    c.closePath();
    c.fillStyle = '#fff';
    c.fill();
    c.strokeStyle = '#cf1f1a';
    c.lineWidth = 20;
    c.stroke();
    c.strokeStyle = c.fillStyle = '#151515';
    c.lineWidth = 11;
    c.lineCap = 'round';
    draw(w, h);
  });
  const bend = (s) => (w, h) => {
    c.save();
    c.translate(w / 2, 0);
    c.scale(s, 1);
    c.beginPath();
    c.moveTo(22, h - 58);
    c.lineTo(22, 112);
    c.arc(0, 112, 22, 0, Math.PI, true);
    c.lineTo(-22, 138);
    c.stroke();
    c.beginPath();
    c.moveTo(-42, 134);
    c.lineTo(-2, 134);
    c.lineTo(-22, 162);
    c.fill();
    c.restore();
  };
  warning('hairpinLeft', bend(1));
  warning('hairpinRight', bend(-1));
  warning('steep', (w, h) => {
    c.beginPath();
    c.moveTo(58, h - 56);
    c.lineTo(w - 58, h - 56);
    c.lineTo(w - 58, 112);
    c.closePath();
    c.fill();
  });
  warning('rocks', (w, h) => {
    c.beginPath();
    c.moveTo(62, h - 54);
    c.lineTo(62, 134);
    c.lineTo(100, 100);
    c.lineTo(108, 136);
    c.lineTo(128, h - 54);
    c.fill();
    for (const [x, y, r] of [[134, 118, 8], [150, 142, 10], [146, 164, 7]]) {
      c.beginPath();
      c.arc(x, y, r, 0, 7);
      c.fill();
    }
  });
  warning('cattle', (w, h) => {
    c.beginPath();
    c.ellipse(w / 2 - 4, 140, 34, 17, 0, 0, 7);
    c.fill();
    c.beginPath();
    c.ellipse(w / 2 + 38, 124, 13, 9, 0.5, 0, 7);
    c.fill();
    c.lineWidth = 7;
    for (const x of [-30, -20, 14, 24]) {
      c.beginPath();
      c.moveTo(w / 2 + x, 146);
      c.lineTo(w / 2 + x, h - 52);
      c.stroke();
    }
  });
  on('hornSign', (w, h) => {
    fill(c, '#f5c518', 0, 0, w, h);
    c.strokeStyle = '#111';
    c.lineWidth = 8;
    c.strokeRect(10, 10, w - 20, h - 20);
    text('हॉर्न दें', w / 2, 78, 62, '#111', { font: HINDI, width: w - 44 });
    text('BLOW', w / 2, 136, 46, '#111');
    text('HORN', w / 2, 180, 46, '#111');
  });
  const slogan = (name, hindi, a, b) => on(name, (w, h) => {
    fill(c, '#f5c518', 0, 0, w, h);
    c.strokeStyle = '#111';
    c.lineWidth = 7;
    c.strokeRect(9, 9, w - 18, h - 18);
    text(hindi, w / 2, 66, 48, '#111', { font: HINDI, width: w - 44 });
    text(a, w / 2, 130, 44, '#111', { width: w - 44 });
    text(b, w / 2, 178, 44, '#111', { width: w - 44 });
  });
  slogan('slogan0', 'धीरे चलें, घर पहुँचें', 'SLOW DOWN.', 'THE VIEW WILL WAIT');
  slogan('slogan1', 'मोड़ पर ध्यान दें', 'BENDS AHEAD:', 'BEND YOUR SPEED');
  slogan('slogan2', 'पहाड़ से होड़ नहीं', 'THE MOUNTAIN ALWAYS', 'HAS RIGHT OF WAY');
  slogan('slogan3', 'आगे तीखा मोड़ है', 'CHAI IS HOT,', 'KEEP YOUR HEAD COOL');
  for (const [i, km] of [3, 11, 27].entries()) {
    on(`mile${i}`, (w, h) => {
      fill(c, '#f2efe4', 0, 0, w, h);
      fill(c, '#f0b71c', 0, 0, w, h * 0.34);
      text(i === 2 ? 'सरोत' : 'देवताल', w / 2, h * 0.5, 40, '#111', { font: HINDI, width: w - 16 });
      text(String(km), w / 2, h * 0.76, 66, '#111');
      stains(c, w, h, 6, 'rgba(90,80,50,0.2)', 40);
    });
  }
  on('shutter', (w, h) => {
    fill(c, '#3b7f95', 0, 0, w, h);
    for (let y = 0; y < h; y += 14) {
      fill(c, 'rgba(0,0,0,0.3)', 0, y, w, 4);
      fill(c, 'rgba(255,255,255,0.18)', 0, y + 5, w, 3);
    }
    wear(w, h, 700);
  });
  on('poster', (w, h) => {
    mountains(0, 0, w, h);
    text('VISIT DEVTAAL', w / 2, h - 26, 32, '#fff', { width: w - 20, shadow: '#123' });
  });
  on('door', (w, h) => {
    fill(c, '#5a3018', 0, 0, w, h);
    for (const x of [8, w / 2 + 4]) for (const y of [10, h / 2 + 4]) {
      fill(c, '#2c1509', x, y, w / 2 - 12, h / 2 - 14);
      fill(c, '#7a4524', x + 8, y + 8, w / 2 - 28, h / 2 - 30);
    }
    fill(c, '#1b0c05', w / 2 - 1.5, 0, 3, h);
    c.fillStyle = '#c9a24a';
    c.beginPath();
    c.arc(w / 2 - 12, h / 2, 5, 0, 7);
    c.arc(w / 2 + 12, h / 2, 5, 0, 7);
    c.fill();
  });
  on('window', (w, h) => {
    fill(c, '#2b6f86', 0, 0, w, h);
    fill(c, '#0f1417', 16, 16, w - 32, h - 32);
    const q = c.createLinearGradient(0, 0, w, h);
    q.addColorStop(0, 'rgba(150,180,200,0.5)');
    q.addColorStop(0.6, 'rgba(60,70,80,0.1)');
    c.fillStyle = q;
    c.fillRect(16, 16, w - 32, h - 32);
    fill(c, '#2b6f86', w / 2 - 6, 0, 12, h);
    fill(c, '#2b6f86', 0, h * 0.42, w, 10);
    for (let x = 34; x < w - 20; x += 22) fill(c, 'rgba(20,20,20,0.85)', x, 16, 3, h - 32);
  });
  on('chevron', (w, h) => {
    fill(c, '#f5c518', 0, 0, w, h);
    c.fillStyle = '#111';
    c.beginPath();
    for (const [x, y] of [[36, 16], [94, 16], [156, 96], [94, 176], [36, 176], [98, 96]]) c.lineTo(x, y);
    c.fill();
  });
  on('rug', (w, h) => {
    // A Kullu shawl.
    fill(c, '#7d1f28', 0, 0, w, h);
    for (const [y, a] of [[12, '#e8c04a'], [h - 44, '#e8c04a']]) border(0, y, w, 32, '#20344f', a, '#d9e3da');
    for (let x = 16; x < w; x += 32) flower(x, h / 2, 13, 6, '#e8c04a', '#d9e3da', '#20344f');
  });
  on('flags', (w, h) => {
    const colours = ['#2a5fae', '#f0ece0', '#c23127', '#2f8248', '#eab92c'];
    for (let i = 0; i < 5; i++) {
      const [x, wide] = [(i * w) / 5, w / 5];
      fill(c, colours[i], x, 0, wide, h);
      for (let y = 18; y < h - 8; y += 9) {
        for (let k = x + 12; k < x + wide - 12;) {
          const len = between(3, 11);
          fill(c, i === 1 ? 'rgba(40,40,60,0.55)' : 'rgba(20,16,20,0.4)', k, y, len, 3);
          k += len + 3;
        }
      }
    }
  });
  return canvas.toDataURL('image/webp', 0.86);
}

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
const url = await page.evaluate(paint, { SIZE, PAD, RECTS });
await browser.close();
const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
writeFileSync(at('../../apps/client/public/models/atlas.webp'), bytes);
writeFileSync(at('./atlas.json'), `${JSON.stringify({ size: SIZE, pad: PAD, rects: RECTS })}\n`);
console.log(`[atlas] atlas.webp: ${(bytes.length / 1e6).toFixed(2)} MB`);
