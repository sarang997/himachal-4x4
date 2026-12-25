import type { ControlInput } from '@switchback/sim';

export type InputAction = 'camera' | 'diagnostics' | 'range' | 'ready' | 'tow' | 'release' | 'sound';

const RECOVER_TICKS = 120;
const DRIVING_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyH', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);
const ACTIONS: Readonly<Record<string, InputAction>> = {
  KeyC: 'camera', KeyL: 'range', F3: 'diagnostics', Enter: 'ready', KeyG: 'tow', KeyX: 'release', KeyM: 'sound',
};

/** Keyboard state sampled once per simulation tick. Steering is smoothed inside the simulation. */
export class KeyboardInput {
  private readonly held = new Set<string>();
  private recoverTicks = 0;
  lowRange = false;
  /** True once the player has driven, which dismisses the controls card. */
  used = false;

  constructor(onAction: (action: InputAction) => void) {
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Typing a callsign must not drive the truck, and Space and Enter must still press a focused button.
      const focus = e.target instanceof Element ? e.target : null;
      if (focus?.closest('input, select') || ((e.code === 'Space' || e.code === 'Enter') && focus?.closest('button, a, summary'))) return;
      const action = ACTIONS[e.code];
      if (action) {
        e.preventDefault();
        if (e.repeat) return;
        if (action === 'range') this.lowRange = !this.lowRange;
        onAction(action);
      } else if (DRIVING_KEYS.has(e.code)) {
        e.preventDefault();
        this.held.add(e.code);
        if (e.code !== 'KeyH') this.used = true;
      }
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clear(); });
  }

  clear(): void {
    this.held.clear();
    this.recoverTicks = 0;
  }

  sample(): ControlInput {
    const on = (a: string, b: string): number => (this.held.has(a) || this.held.has(b) ? 1 : 0);
    return {
      throttle: on('KeyW', 'ArrowUp'),
      brake: on('KeyS', 'ArrowDown'),
      steer: on('KeyA', 'ArrowLeft') - on('KeyD', 'ArrowRight'),
      handbrake: this.held.has('Space'),
      lowRange: this.lowRange,
    };
  }

  get horn(): boolean {
    return this.held.has('KeyH');
  }

  get handbrake(): boolean {
    return this.held.has('Space');
  }

  /** Call once per tick. Returns true on the tick that R has been held for two seconds. */
  tickRecovery(): boolean {
    if (!this.held.has('KeyR')) {
      this.recoverTicks = 0;
      return false;
    }
    // Counting past the threshold means one hold triggers exactly one recovery.
    return ++this.recoverTicks === RECOVER_TICKS;
  }

  get recoverProgress(): number {
    return this.recoverTicks > RECOVER_TICKS ? 0 : this.recoverTicks / RECOVER_TICKS;
  }
}
