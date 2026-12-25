import * as THREE from 'three/webgpu';

export type BackendName = 'WebGPU' | 'WebGL 2';

export interface RendererHandle {
  readonly renderer: THREE.WebGPURenderer;
  readonly backend: BackendName;
  /** True when `?backend=webgl2` was requested. */
  readonly forced: boolean;
  resize(): void;
}

/** Exposure in the open. Tunnels darken it. */
export const EXPOSURE = 1.05;
/** Retina displays render at most this many pixels. */
const MAX_PIXELS = 1600 * 900;

export async function createRenderer(canvas: HTMLCanvasElement, onLost: (reason: string) => void): Promise<RendererHandle> {
  const forced = new URLSearchParams(location.search).get('backend') === 'webgl2';
  // Soft edges of leaves leave the canvas partly clear, and the page must not show through.
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false, forceWebGL: forced, powerPreference: 'high-performance' });
  renderer.onDeviceLost = (info) => onLost(info.message || 'The graphics device was lost.');
  await renderer.init();

  const webgpu = 'isWebGPUBackend' in renderer.backend && renderer.backend.isWebGPUBackend === true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const resize = (): void => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (w * h))));
    renderer.setSize(w, h, false);
  };
  resize();
  return { renderer, backend: webgpu ? 'WebGPU' : 'WebGL 2', forced, resize };
}
