import { hash2, valueNoise, type Vec3 } from '@switchback/world';
import * as THREE from 'three/webgpu';
import { color, dot, exp, float, fog, max, mix, mx_fractal_noise_float, normalize, positionLocal, positionWorld, pow, smoothstep, vec2, vec3 } from 'three/tsl';
import { SUN } from '../valley/ground-maps.ts';
import { eye } from '../valley/scatter.ts';
import { SHADOW_LAYER } from './detailed-truck.ts';
import { PALETTE } from './palette.ts';

const SUN_DIRECTION = new THREE.Vector3(SUN.x, SUN.y, SUN.z);
const SHADOW_SPAN = 36;
const SHADOW_SIZE = 2048;

/** Sky, haze, distant ridges and a sun whose shadow follows the truck. */
export class Environment {
  private readonly sun: THREE.DirectionalLight;
  private readonly backdrop = new THREE.Group();
  private readonly lightBasis = new THREE.Matrix4();
  private readonly scratch = new THREE.Vector3();

  /** `density` is how quickly haze builds up per metre. Painted ridges stand in where there is no land beyond the map. */
  constructor(scene: THREE.Scene, density: number, paintedRidges: boolean) {
    // Haze glows toward the sun and turns blue away from it, which sets distant ridges back.
    const gaze = positionWorld.sub(eye);
    const thickness = gaze.length().mul(density);
    const towardSun = max(dot(normalize(gaze), vec3(SUN.x, SUN.y, SUN.z)), float(0));
    scene.fogNode = fog(mix(color(PALETTE.hazeCool), color(PALETTE.haze), pow(towardSun, 2).mul(0.85).add(0.15)), exp(pow(thickness, 1.25).negate()).oneMinus().mul(0.94));
    scene.add(new THREE.HemisphereLight(0xb0cae8, 0x75614a, 1.85));

    this.sun = new THREE.DirectionalLight(PALETTE.sun, 4.3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    Object.assign(this.sun.shadow.camera, {
      left: -SHADOW_SPAN, right: SHADOW_SPAN, top: SHADOW_SPAN, bottom: -SHADOW_SPAN, near: 1, far: 200,
    });
    this.sun.shadow.camera.layers.enable(SHADOW_LAYER);
    scene.add(this.sun, this.sun.target);
    this.lightBasis.lookAt(SUN_DIRECTION, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));

    this.backdrop.add(createSky());
    if (paintedRidges) this.backdrop.add(createRidge(760, 95, PALETTE.ridgeFar, 71), createRidge(560, 58, PALETTE.ridgeNear, 23));
    scene.add(this.backdrop);
  }

  follow(focus: Vec3, camera: THREE.Vector3): void {
    eye.value.copy(camera);
    this.backdrop.position.set(camera.x, 0, camera.z);
    // Snap to shadow texels in light space so that edges do not shimmer while driving.
    const texel = (SHADOW_SPAN * 2) / SHADOW_SIZE;
    const p = this.scratch.copy(focus).applyMatrix4(this.inverseBasis);
    p.x = Math.round(p.x / texel) * texel;
    p.y = Math.round(p.y / texel) * texel;
    p.applyMatrix4(this.lightBasis);
    this.sun.target.position.copy(p);
    this.sun.position.copy(p).addScaledVector(SUN_DIRECTION, 100);
  }

  private get inverseBasis(): THREE.Matrix4 {
    return INVERSE.copy(this.lightBasis).transpose();
  }
}

const INVERSE = new THREE.Matrix4();

/** Prefiltered sky and ground for reflections on paint, glass and metal. */
export function createReflections(renderer: THREE.WebGPURenderer): THREE.Texture {
  const scene = new THREE.Scene();
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(1300, 32).rotateX(-Math.PI / 2).translate(0, -40, 0),
    new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(PALETTE.gravel).multiplyScalar(0.55), fog: false }),
  );
  scene.add(createSky(), createRidge(560, 58, PALETTE.ridgeNear, 23), ground);
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.01, 0.5, 6000);
  generator.dispose();
  return target.texture;
}

function createSky(): THREE.Mesh {
  const direction = normalize(positionLocal);
  const height = max(direction.y, float(0));
  const gradient = mix(color(PALETTE.skyHorizon), color(PALETTE.skyTop), smoothstep(0, 0.55, pow(height, 0.75)));
  const towardSun = max(dot(direction, vec3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z)), float(0));
  const glow = pow(towardSun, 7).mul(0.3).add(pow(towardSun, 900).mul(6));
  // Thin high cloud, seen as a flat sheet overhead.
  const sheet = direction.xz.div(height.add(0.12));
  const wisps = smoothstep(0.08, 0.85, mx_fractal_noise_float(vec3(vec2(sheet.x.mul(1.3), sheet.y.mul(3.1)), 0.5), 5).add(0.08)).mul(smoothstep(0.03, 0.25, height)).mul(0.55);
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  material.colorNode = mix(gradient, color(0xfff1dd), wisps).add(color(PALETTE.sun).mul(glow));
  const sky = new THREE.Mesh(new THREE.SphereGeometry(5200, 32, 20), material);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}

function createRidge(radius: number, height: number, tint: number, seed: number): THREE.Mesh {
  const segments = 180;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const k = i % segments;
    // Sample noise around a circle so that the ends of the strip meet.
    const nx = Math.cos(a);
    const nz = Math.sin(a);
    const broad = valueNoise(nx * 3 + 10, nz * 3 + 10, seed);
    const fine = valueNoise(nx * 11 + 40, nz * 11 + 40, seed + 1);
    const top = height * (0.35 + broad * 0.75 + fine * 0.22 + hash2(k, 0, seed) * 0.05);
    positions.push(nx * radius, -30, nz * radius, nx * radius, top, nz * radius);
    if (i < segments) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  const material = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
  material.colorNode = mix(color(PALETTE.haze), color(tint), smoothstep(-10, height, positionLocal.y));
  const ridge = new THREE.Mesh(geometry, material);
  ridge.frustumCulled = false;
  return ridge;
}
