import type { ChaseCamera } from './chase-camera.ts';

const RADIANS_PER_PIXEL = 0.0032;
/** Browsers occasionally report one huge jump as the pointer is captured. */
const MAX_STEP = 160;

const clamp = (v: number): number => Math.max(-MAX_STEP, Math.min(MAX_STEP, v));

/**
 * Click the view to capture the mouse and look around freely. Where capture is refused, and on
 * touch screens, dragging does the same.
 */
export function attachMouseLook(canvas: HTMLCanvasElement, chase: ChaseCamera): void {
  let dragging: number | null = null;
  const turn = (e: PointerEvent): void => {
    chase.turn(-clamp(e.movementX) * RADIANS_PER_PIXEL, clamp(e.movementY) * RADIANS_PER_PIXEL);
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (document.pointerLockElement === canvas) return;
    canvas.focus();
    dragging = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse' && e.button === 0) {
      // Older browsers return nothing here, and a refusal just leaves dragging in place.
      void Promise.resolve(canvas.requestPointerLock()).catch(() => undefined);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (document.pointerLockElement === canvas || dragging === e.pointerId) turn(e);
  });
  for (const type of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(type, () => { dragging = null; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const pixels = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
    chase.zoomBy(Math.exp(Math.max(-120, Math.min(120, pixels)) * 0.0012));
  }, { passive: false });
  document.addEventListener('pointerlockchange', () => {
    canvas.classList.toggle('looking', document.pointerLockElement === canvas);
  });
}
