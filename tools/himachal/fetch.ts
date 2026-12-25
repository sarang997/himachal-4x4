/**
 * Downloads the open map data that the Delhi to Himachal world is built from, and keeps it in `.cache/himachal`.
 * Run `node tools/himachal/fetch.ts [heights] [land] [roads]`. Nothing here runs while the game is being played.
 *
 * Heights:    Copernicus DEM GLO-90, AWS Open Data. Free use with attribution.
 * Land cover: ESA WorldCover 2021 v200, AWS Open Data. CC BY 4.0.
 * Roads, rivers, places: OpenStreetMap through the Overpass API. ODbL 1.0.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

export const CACHE = new URL('../../.cache/himachal/', import.meta.url);
const HEADERS = { 'User-Agent': 'terrain-research/1.0' };

/** Whole degrees covered, as [west, south, east, north]. */
export const REGION = [75, 28, 79, 33] as const;
/** Land cover samples kept per degree. The source has 12,000. */
export const LAND_PER_DEGREE = 750;

async function get(url: string, range?: readonly [number, number]): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    try {
      const reply = await fetch(url, { headers: range ? { ...HEADERS, Range: `bytes=${range[0]}-${range[1]}` } : HEADERS, signal: AbortSignal.timeout(120_000) });
      if (!reply.ok) throw new Error(`${reply.status} for ${url}`);
      return Buffer.from(await reply.arrayBuffer());
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((done) => setTimeout(done, attempt * 2000));
    }
  }
}

async function pool<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: width }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  }));
}

/** Just enough of TIFF to read one tiled, deflated image out of a cloud-optimised file. */
interface Image { width: number; height: number; tileWidth: number; tileHeight: number; predictor: number; bits: number; compression: number; offsets: number[]; counts: number[] }

function readDirectories(head: Buffer): Image[] {
  if (head.toString('latin1', 0, 2) !== 'II' || head.readUInt16LE(2) !== 42) throw new Error('Not a little-endian TIFF');
  const images: Image[] = [];
  const SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 12: 8, 16: 8 };
  for (let at = head.readUInt32LE(4); at !== 0;) {
    const n = head.readUInt16LE(at);
    const tags = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const p = at + 2 + i * 12;
      const [tag, type, count] = [head.readUInt16LE(p), head.readUInt16LE(p + 2), head.readUInt32LE(p + 4)];
      const size = SIZES[type] ?? 1;
      const from = size * count <= 4 ? p + 8 : head.readUInt32LE(p + 8);
      if (type !== 3 && type !== 4) continue;
      if (from + size * count > head.length) throw new RangeError('More of the file is needed');
      tags.set(tag, Array.from({ length: count }, (_, k) => (type === 3 ? head.readUInt16LE(from + k * 2) : head.readUInt32LE(from + k * 4))));
    }
    const one = (tag: number, otherwise: number): number => tags.get(tag)?.[0] ?? otherwise;
    images.push({
      width: one(256, 0), height: one(257, 0), bits: one(258, 8), compression: one(259, 1), predictor: one(317, 1), tileWidth: one(322, 0), tileHeight: one(323, 0),
      offsets: tags.get(324) ?? [], counts: tags.get(325) ?? [],
    });
    at = head.readUInt32LE(at + 2 + n * 12);
  }
  return images;
}

function unpredictFloats(tile: Buffer, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  const view = new DataView(out.buffer);
  const row = width * 4;
  for (let y = 0; y < height; y++) {
    const line = tile.subarray(y * row, (y + 1) * row);
    for (let i = 1; i < row; i++) line[i] = (line[i]! + line[i - 1]!) & 255;
    // The bytes of all numbers are stored plane by plane, most significant first.
    for (let x = 0; x < width; x++) {
      for (let b = 0; b < 4; b++) view.setUint8((y * width + x) * 4 + (3 - b), line[x + b * width]!);
    }
  }
  return out;
}

async function heights(): Promise<void> {
  const dir = new URL('heights/', CACHE);
  mkdirSync(dir, { recursive: true });
  const [west, south, east, north] = REGION;
  const cells: [number, number][] = [];
  for (let lat = south; lat < north; lat++) for (let lon = west; lon < east; lon++) cells.push([lat, lon]);
  await pool(cells, 6, async ([lat, lon]) => {
    const file = new URL(`N${lat}E${lon}.f32`, dir);
    if (existsSync(file)) return;
    const name = `Copernicus_DSM_COG_30_N${lat}_00_E${String(lon).padStart(3, '0')}_00_DEM`;
    const raw = await get(`https://copernicus-dem-90m.s3.amazonaws.com/${name}/${name}.tif`);
    const image = readDirectories(raw)[0]!;
    if (image.compression !== 8 && image.compression !== 32946) throw new Error(`Unexpected compression ${image.compression}`);
    const out = new Float32Array(image.width * image.height);
    const across = Math.ceil(image.width / image.tileWidth);
    image.offsets.forEach((offset, k) => {
      const flat = inflateSync(raw.subarray(offset, offset + image.counts[k]!));
      const tile = image.predictor === 3 ? unpredictFloats(flat, image.tileWidth, image.tileHeight) : new Float32Array(flat.buffer, flat.byteOffset, flat.length / 4);
      const [tx, ty] = [(k % across) * image.tileWidth, Math.floor(k / across) * image.tileHeight];
      for (let y = 0; y < image.tileHeight && ty + y < image.height; y++) {
        for (let x = 0; x < image.tileWidth && tx + x < image.width; x++) out[(ty + y) * image.width + tx + x] = tile[y * image.tileWidth + x]!;
      }
    });
    writeFileSync(file, Buffer.from(out.buffer));
    let [low, high] = [Infinity, -Infinity];
    for (const v of out) { low = Math.min(low, v); high = Math.max(high, v); }
    console.log(`heights N${lat}E${lon} ${image.width}x${image.height} ${low.toFixed(0)}..${high.toFixed(0)} m`);
  });
}

async function land(): Promise<void> {
  const dir = new URL('land/', CACHE);
  mkdirSync(dir, { recursive: true });
  const [west, south, east, north] = REGION;
  const cells: [number, number][] = [];
  for (let lat = Math.floor(south / 3) * 3; lat < north; lat += 3) for (let lon = Math.floor(west / 3) * 3; lon < east; lon += 3) cells.push([lat, lon]);
  await pool(cells, 3, async ([lat, lon]) => {
    const file = new URL(`N${lat}E${lon}.u8`, dir);
    if (existsSync(file)) return;
    const url = `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N${lat}E0${lon}_Map.tif`;
    let head = await get(url, [0, 1_000_000]);
    let images: Image[];
    try { images = readDirectories(head); } catch { head = await get(url, [0, 6_000_000]); images = readDirectories(head); }
    const wanted = LAND_PER_DEGREE * 3;
    const image = images.find((i) => Math.abs(i.width - wanted) <= 1);
    if (!image) throw new Error(`No overview of ${wanted}: ${images.map((i) => i.width).join()}`);
    const across = Math.ceil(image.width / image.tileWidth);
    const out = new Uint8Array(wanted * wanted);
    await pool(image.offsets.map((offset, k) => ({ offset, k })), 8, async ({ offset, k }) => {
      const flat = image.counts[k] ? inflateSync(await get(url, [offset, offset + image.counts[k]! - 1])) : Buffer.alloc(image.tileWidth * image.tileHeight);
      const [tx, ty] = [(k % across) * image.tileWidth, Math.floor(k / across) * image.tileHeight];
      for (let y = 0; y < image.tileHeight && ty + y < wanted; y++) {
        let carried = 0;
        for (let x = 0; x < image.tileWidth; x++) {
          let v = flat[y * image.tileWidth + x]!;
          if (image.predictor === 2) v = carried = (carried + v) & 255;
          if (tx + x < wanted) out[(ty + y) * wanted + tx + x] = v;
        }
      }
    });
    writeFileSync(file, out);
    const seen = new Map<number, number>();
    for (const v of out) seen.set(v, (seen.get(v) ?? 0) + 1);
    console.log(`land N${lat}E${lon}`, [...seen].sort((a, b) => b[1] - a[1]).map(([v, n]) => `${v}:${((n / out.length) * 100).toFixed(1)}%`).join(' '));
  });
}

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

async function ask(name: string, query: string): Promise<void> {
  const dir = new URL('osm/', CACHE);
  mkdirSync(dir, { recursive: true });
  const file = new URL(`${name}.json`, dir);
  if (existsSync(file)) return;
  for (let attempt = 0; attempt < 6; attempt++) {
    const reply = await fetch(SERVERS[attempt % SERVERS.length]!, {
      method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(300_000),
    }).catch((error: unknown) => ({ ok: false, status: String(error), text: async () => '' }));
    const text = reply.ok ? await reply.text() : '';
    if (text.startsWith('{')) {
      const parsed = JSON.parse(text) as { elements: unknown[]; remark?: string };
      if (!parsed.remark && parsed.elements.length > 0) {
        writeFileSync(file, text);
        console.log(`roads ${name}: ${parsed.elements.length} items, ${(text.length / 1e6).toFixed(1)} MB`);
        return;
      }
      console.log(`${name}: ${parsed.remark ?? 'nothing found'}`);
    } else console.log(`${name}: server answered ${reply.status}`);
    await new Promise((done) => setTimeout(done, 15_000));
  }
  throw new Error(`Could not fetch ${name}`);
}

async function roads(): Promise<void> {
  // One query at a time, as the servers ask.
  const area = (w: number, s: number, e: number, n: number): string => `(${s},${w},${n},${e})`;
  const mountains = area(75.9, 30.6, 78.9, 32.95);
  const plains = area(76.2, 28.4, 77.6, 30.9);
  const head = '[out:json][timeout:240][maxsize:536870912];';
  await ask('main-roads-mountains', `${head}way["highway"~"^(motorway|trunk|primary)$"]${mountains};out tags geom qt;`);
  await ask('main-roads-plains', `${head}way["highway"~"^(motorway|trunk|primary)$"]${plains};out tags geom qt;`);
  await ask('small-roads-mountains', `${head}way["highway"~"^(secondary|tertiary)$"]${mountains};out tags geom qt;`);
  await ask('places', `${head}(node["place"~"^(city|town|village|suburb)$"]["name"]${mountains};node["place"~"^(city|town)$"]["name"]${plains};);out qt;`);
  await ask('sights', `${head}(node["mountain_pass"="yes"]${mountains};node["natural"="peak"]["name"]${mountains};nwr["tourism"~"^(attraction|viewpoint)$"]["name"]${mountains};nwr["amenity"="monastery"]${mountains};nwr["amenity"="place_of_worship"]["name"]["religion"~"buddhist|sikh"]${mountains};);out tags center qt;`);
  await ask('rivers', `${head}way["waterway"="river"]${mountains};out tags geom qt;`);
  await ask('rivers-plains', `${head}way["waterway"~"^(river|canal)$"]["name"]${plains};out tags geom qt;`);
  await ask('lakes', `${head}(way["natural"="water"]["name"]${mountains};relation["natural"="water"]["name"]${mountains};);out tags geom qt;`);
  await ask('railways', `${head}way["railway"~"^(rail|narrow_gauge)$"]["service"!~"."]${area(76.4, 30.5, 77.4, 32)};out tags geom qt;`);
}

const wanted = process.argv.slice(2);
if (import.meta.url === `file://${process.argv[1]?.replaceAll(' ', '%20')}`) {
  const jobs = { heights, land, roads };
  await Promise.all(Object.entries(jobs).filter(([name]) => wanted.length === 0 || wanted.includes(name)).map(([, job]) => job()));
}
