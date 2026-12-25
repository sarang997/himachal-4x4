import type { Sign } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, float, int, max, min, mix, normalize, positionGeometry, step, texture, uv, varying, vec3, vec4 } from 'three/tsl';
import { CUT_OUT } from '../../render/cut-out.ts';
import type { Surroundings } from '../flora/foliage.ts';
import type { Stand } from '../stand-maker.ts';
import { isCut, Painter, PICTURE, TONES } from './painter.ts';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

/** Pictures that are kept at once. Each takes half a megabyte. */
const LAYERS = 48;
const BYTES = PICTURE.wide * PICTURE.tall * 4;
/** Metres within which signs are kept when out of view, because of their shadows. */
const SHADOWS = 34;
/** What a corner belongs to: a post, the front of a board, its back, or the body and the front of a milestone. */
const FACET = { Post: 0, Front: 1, Back: 2, Body: 3, Stone: 4 } as const;
const STEEL = new THREE.Color(0.4, 0.41, 0.42);

/** Many boxes, boards or stones, each with a place, a direction, a size, a colour and a picture. */
class Bunch {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly lists: readonly THREE.InstancedBufferAttribute[];
  private readonly room: number;
  count = 0;

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, room: number) {
    this.room = room;
    this.geometry.index = shape.index;
    for (const name of Object.keys(shape.attributes)) this.geometry.setAttribute(name, shape.getAttribute(name));
    this.lists = ['spot', 'pose', 'tone'].map((name) => {
      const list = new THREE.InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute(name, list);
      return list;
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  add(x: number, y: number, z: number, layer: number, fx: number, fz: number, wide: number, tall: number, deep: number, tone: THREE.Color): void {
    if (this.count === this.room) return;
    const o = this.count++ * 4;
    const [spot, pose, look] = [this.lists[0]!.array, this.lists[1]!.array, this.lists[2]!.array];
    spot[o] = x;
    spot[o + 1] = y;
    spot[o + 2] = z;
    spot[o + 3] = layer;
    pose[o] = fx;
    pose[o + 1] = fz;
    pose[o + 2] = wide;
    pose[o + 3] = tall;
    look[o] = tone.r;
    look[o + 1] = tone.g;
    look[o + 2] = tone.b;
    look[o + 3] = deep;
  }

  finish(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count > 0) {
      for (const list of this.lists) {
        list.clearUpdateRanges();
        list.addUpdateRange(0, this.count * 4);
        list.needsUpdate = true;
      }
    }
    this.count = 0;
  }
}

/** Metres at which a sign is gone, and within which its words are worth painting. */
const lastOf = (s: Sign): number => (s.look === 'stone' ? 95 : isCut(s) ? 120 : 150 + s.tall * 130);
const readOf = (s: Sign): number => (s.look === 'stone' ? 62 : isCut(s) ? 110 : 60 + s.tall * 75);

/** Road signs, whose pictures are painted when somebody comes near enough to read them. */
export class SignsView {
  readonly group = new THREE.Group();
  private readonly painter = new Painter();
  private readonly map: THREE.DataArrayTexture;
  private readonly boards: Bunch;
  private readonly stones: Bunch;
  private readonly posts: Bunch;
  private readonly stands = new Map<Stand, readonly Sign[]>();
  private signs: Sign[] = [];
  private stale = false;
  /** Which picture each layer holds, and the frame in which it was last seen. */
  private readonly layers = new Map<string, number>();
  private readonly owners: string[] = new Array<string>(LAYERS).fill('');
  private readonly seen = new Int32Array(LAYERS).fill(-1);
  private frame = 0;
  /** Frames to wait between two pictures. WebGL 2 sends all of them to the graphics card whenever one changes. */
  private pause = 1;
  private painted = 0;
  private readonly sphere = new THREE.Sphere();
  private readonly tones = Object.fromEntries(Object.entries(TONES).map(([name, hex]) => [name, new THREE.Color(hex)])) as Record<Sign['tone'], THREE.Color>;

  constructor(around: Surroundings) {
    this.map = new THREE.DataArrayTexture(new Uint8Array(BYTES * LAYERS), PICTURE.wide, PICTURE.tall, LAYERS);
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.map.magFilter = THREE.LinearFilter;
    this.map.minFilter = THREE.LinearMipmapLinearFilter;
    this.map.generateMipmaps = true;
    this.map.anisotropy = 8;
    this.map.needsUpdate = true;
    const material = signMaterial(this.map, around);
    this.boards = new Bunch(boardShape(), material, 240);
    this.stones = new Bunch(stoneShape(), material, 80);
    this.posts = new Bunch(postShape(), material, 480);
    this.posts.mesh.onBeforeRender = (renderer) => { if ((renderer as unknown as { backend?: { isWebGLBackend?: boolean } }).backend?.isWebGLBackend) this.pause = 24; };
    this.group.add(this.boards.mesh, this.stones.mesh, this.posts.mesh);
  }

  add(stand: Stand): void {
    if (stand.signs.length === 0) return;
    this.stands.set(stand, stand.signs);
    this.stale = true;
  }

  remove(stand: Stand): void {
    if (this.stands.delete(stand)) this.stale = true;
  }

  /** Paints everything that can be read from a place at once, before anyone is there. */
  prepare(x: number, z: number): void {
    this.gather();
    const near = this.signs.map((sign) => ({ sign, away: Math.hypot(sign.x - x, sign.z - z) })).filter(({ sign, away }) => away < readOf(sign)).sort((a, b) => a.away / a.sign.tall - b.away / b.sign.tall);
    this.frame++;
    for (const { sign } of near.slice(0, LAYERS)) if (!this.layers.has(sign.key)) this.paint(sign);
  }

  update(camera: THREE.Vector3, frustum: THREE.Frustum, origin: { readonly x: number; readonly z: number }): void {
    if (this.stale) this.gather();
    this.frame++;
    let wanted: Sign | null = null;
    let most = 0;
    for (const s of this.signs) {
      const x = s.x - origin.x;
      const z = s.z - origin.z;
      const dx = camera.x - x;
      const dz = camera.z - z;
      const away = Math.sqrt(dx * dx + dz * dz);
      if (away > lastOf(s)) continue;
      if (away > SHADOWS) {
        this.sphere.center.set(x, s.y + s.up + s.tall / 2, z);
        this.sphere.radius = s.up > 5 ? 14 : s.wide;
        if (!frustum.intersectsSphere(this.sphere)) continue;
      }
      const layer = this.layers.get(s.key) ?? -1;
      const cut = isCut(s);
      if (layer >= 0) this.seen[layer] = this.frame;
      else if (away < readOf(s) && (cut || dx * s.fx + dz * s.fz > 0) && s.tall / (away + 4) > most) {
        most = s.tall / (away + 4);
        wanted = s;
      }
      if (s.look === 'stone') this.stones.add(x, s.y - 0.06, z, layer, s.fx, s.fz, s.wide, s.tall, 0.3, this.tones[s.tone]);
      else if (layer >= 0 || !cut) this.boards.add(x, s.y + s.up, z, layer, s.fx, s.fz, s.wide, s.tall, 1, this.tones[s.tone]);
      for (const [px, py, pz, hx, hy, hz] of s.struts) this.posts.add(x + s.fz * px + s.fx * pz, s.y + py - hy, z - s.fx * px + s.fz * pz, -1, s.fx, s.fz, hx * 2, hy * 2, hz * 2, STEEL);
    }
    this.boards.finish();
    this.stones.finish();
    this.posts.finish();
    // One picture a frame is quick enough, and is never felt.
    if (wanted && this.frame - this.painted >= this.pause) this.paint(wanted);
  }

  /** Draws every kind once, so that it is compiled before play. */
  reveal(): void {
    for (const bunch of [this.boards, this.stones, this.posts]) bunch.mesh.visible = true;
  }

  private gather(): void {
    this.signs = [...this.stands.values()].flat();
    this.stale = false;
  }

  /** Paints a sign into the layer that has gone unseen for longest. */
  private paint(sign: Sign): void {
    let layer = 0;
    for (let k = 1; k < LAYERS; k++) if (this.seen[k]! < this.seen[layer]!) layer = k;
    // Everything on show is closer or larger.
    if (this.seen[layer]! >= this.frame) return;
    this.painted = this.frame;
    if (this.owners[layer]) this.layers.delete(this.owners[layer]!);
    this.owners[layer] = sign.key;
    this.layers.set(sign.key, layer);
    this.seen[layer] = this.frame;
    (this.map.image.data as Uint8Array).set(this.painter.paint(sign), layer * BYTES);
    this.map.addLayerUpdate(layer);
    this.map.needsUpdate = true;
  }
}

function shape(position: number[], normal: number[], at: number[], facet: number[], index: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(at, 2));
  g.setAttribute('facet', new THREE.Float32BufferAttribute(facet, 1));
  g.setIndex(index);
  return g;
}

/** A thin board a metre wide and high, standing on its lower edge. The picture starts at its upper left corner. */
function boardShape(): THREE.BufferGeometry {
  const [position, normal, at, facet]: [number[], number[], number[], number[]] = [[], [], [], []];
  for (const [side, z] of [[1, 0.02], [-1, -0.02]] as const) {
    for (const [x, y] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const) {
      position.push(x, y, z);
      normal.push(0, 0, side);
      at.push(x + 0.5, 1 - y);
      facet.push(side === 1 ? FACET.Front : FACET.Back);
    }
  }
  return shape(position, normal, at, facet, [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
}

/** A stone with a round top, a metre wide, high and deep. */
function stoneShape(): THREE.BufferGeometry {
  const outline: [number, number][] = [[-0.5, 0]];
  for (let k = 0; k <= 12; k++) outline.push([-0.5 * Math.cos((k / 12) * Math.PI), 0.66 + 0.34 * Math.sin((k / 12) * Math.PI)]);
  outline.push([0.5, 0]);
  const [position, normal, at, facet, index]: [number[], number[], number[], number[], number[]] = [[], [], [], [], []];
  for (const [side, kind] of [[1, FACET.Stone], [-1, FACET.Body]] as const) {
    const first = position.length / 3;
    for (const [x, y] of outline) {
      position.push(x, y, side * 0.5);
      normal.push(0, 0, side);
      at.push(x + 0.5, 1 - y);
      facet.push(kind);
    }
    for (let k = 1; k + 1 < outline.length; k++) index.push(first, ...(side === 1 ? [first + k + 1, first + k] : [first + k, first + k + 1]));
  }
  for (let k = 0; k + 1 < outline.length; k++) {
    const [[ax, ay], [bx, by]] = [outline[k]!, outline[k + 1]!];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    const first = position.length / 3;
    for (const [x, y, z] of [[ax, ay, 0.5], [bx, by, 0.5], [bx, by, -0.5], [ax, ay, -0.5]] as const) {
      position.push(x, y, z);
      normal.push(-(by - ay) / l, (bx - ax) / l, 0);
      at.push(0, 0);
      facet.push(FACET.Body);
    }
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return shape(position, normal, at, facet, index);
}

/** A post or beam: a box that stands on its foot. */
function postShape(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  box.setAttribute('facet', new THREE.Float32BufferAttribute(new Array<number>(box.getAttribute('position').count).fill(FACET.Post), 1));
  return box;
}

/** Painted sheet metal that throws the light of headlamps straight back. */
function signMaterial(map: THREE.DataArrayTexture, { sky, shade, state }: Surroundings): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, alphaTest: 0.5, ...CUT_OUT });
  const spot = attribute<'vec4'>('spot', 'vec4');
  const pose = attribute<'vec4'>('pose', 'vec4');
  const tone = attribute<'vec4'>('tone', 'vec4');
  const facet = varying(attribute<'float'>('facet', 'float')) as unknown as Float;
  // Its own x runs to the right of whoever reads it.
  const about = (v: Vec3): Vec3 => vec3(v.x.mul(pose.y).add(v.z.mul(pose.x)), v.y, v.z.mul(pose.y).sub(v.x.mul(pose.x))) as unknown as Vec3;
  material.positionNode = about(positionGeometry.mul(vec3(pose.z, pose.w, tone.w)) as unknown as Vec3).add(spot.xyz);
  const normal = varying(about(attribute<'vec3'>('normal', 'vec3') as unknown as Vec3)) as unknown as Vec3;
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
  const is = (k: number): Float => step(k - 0.5, facet).mul(step(facet, float(k + 0.5))) as Float;
  const layer = varying(spot.w) as unknown as Float;
  const painted = step(-0.5, layer);
  const at = uv();
  const texel = texture(map, at).depth(int(max(layer, float(0)).add(0.5)));
  const [front, back, body, stone] = [is(FACET.Front), is(FACET.Back), is(FACET.Body), is(FACET.Stone)];
  // Without a picture a board still has its colour and the pale line around it.
  const edge = min(min(at.x, at.x.oneMinus()).mul(2), min(at.y, at.y.oneMinus()));
  const plain = mix(varying(tone.xyz), vec3(0.75, 0.75, 0.72), front.mul(step(0.03, edge)).mul(step(edge, float(0.055))));
  const banded = mix(vec3(0.78, 0.76, 0.7), varying(tone.xyz), step(0.62, varying(positionGeometry.y)));
  const blank = mix(plain, banded, body.add(stone));
  const face = mix(blank, texel.xyz, front.add(stone).mul(painted));
  const colour = mix(face, vec3(0.33, 0.34, 0.35), back).mul((state.wet as unknown as Float).mul(-0.12).add(1)) as unknown as Vec3;
  material.colorNode = vec4(colour, mix(float(1), texel.w, front.add(back).mul(painted)));
  material.roughnessNode = mix(float(0.5), float(0.85), body.add(stone));
  const bright = front.add(stone.mul(0.35)).add(0.06);
  material.emissiveNode = colour.mul(sky.beam(normal).add(sky.thrownBack(normal).mul(bright))) as unknown as Vec3;
  shade.shade(material);
  return material;
}
