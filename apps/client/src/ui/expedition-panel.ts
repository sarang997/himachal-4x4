import type { Drive, ExpeditionState, RunResult } from '@switchback/netcode';
import { TICK_RATE, type ActionBody } from '@switchback/protocol';

type Names = ReadonlyMap<number, string>;

/** Minutes and seconds, with tenths where they matter. */
export function formatTime(ticks: number, tenths = false): string {
  const total = Math.max(0, ticks) / TICK_RATE;
  const seconds = tenths ? (Math.floor(total * 10) / 10) % 60 : Math.floor(total) % 60;
  const shown = tenths ? seconds.toFixed(1).padStart(4, '0') : String(seconds).padStart(2, '0');
  return `${Math.floor(total / 60)}:${shown}`;
}

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const list = (names: readonly string[]): string => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);

/** The start of a timed run, its countdown and its result. */
export class ExpeditionPanel {
  private readonly act: (action: ActionBody) => void;
  private readonly button: HTMLButtonElement;
  private readonly note: HTMLElement;
  private readonly count: HTMLElement;
  private readonly result: HTMLElement;
  private readonly again: HTMLButtonElement;
  private state: ExpeditionState | null = null;
  private slot = 0;
  /** Start tick of the run whose result has been put away. */
  private dismissed = -1;
  private goUntil = 0;

  constructor(root: HTMLElement, act: (action: ActionBody) => void) {
    this.act = act;
    root.insertAdjacentHTML('beforeend', `
      <div class="side"><div class="run" data-run="panel"><button data-run="button" hidden></button><p data-run="note" role="status"></p></div></div>
      <output class="count" data-run="count" hidden></output>
      <section class="result" data-run="result" aria-label="Result" hidden>
        <h2>Summit reached</h2>
        <p class="time" data-run="time"></p>
        <p data-run="recoveries"></p>
        <ol></ol>
        <div><button data-run="again">Drive it again</button><button class="quiet" data-run="close">Keep exploring</button></div>
      </section>`);
    const get = <T extends HTMLElement>(name: string): T => root.querySelector<T>(`[data-run="${name}"]`)!;
    this.button = get('button');
    this.note = get('note');
    this.count = get('count');
    this.result = get('result');
    this.again = get('again');
    const press = (button: HTMLButtonElement, does: () => void): void => button.addEventListener('click', () => {
      // Hand the keyboard back to the truck.
      button.blur();
      does();
    });
    press(this.button, () => {
      if (this.state?.phase === 'lobby') this.toggleReady();
      else this.act({ kind: 'withdraw' });
    });
    press(this.again, () => this.toggleReady());
    press(get('close'), () => { this.dismissed = this.state?.start ?? -1; });
  }

  /** Says that this driver is ready to go, or takes it back. */
  toggleReady(): void {
    if (this.state?.phase === 'lobby') this.act({ kind: 'ready', ready: !this.state.ready.includes(this.slot) });
  }

  update(drive: Drive, names: Names, now: number): void {
    const { expedition: state, slot, tick, actors } = drive;
    this.state = state;
    this.slot = slot;
    const nameOf = (s: number): string => names.get(s) ?? `Driver ${s + 1}`;
    const mine = state.roster.find((d) => d.slot === slot);
    const shared = actors.size > 1;
    const ready = state.ready.includes(slot);

    let label = '';
    let note = '';
    let quiet = false;
    if (state.phase === 'lobby') {
      const waiting = [...actors.keys()].filter((s) => s !== slot && !state.ready.includes(s)).map(nameOf);
      // Journeys have no trail to be timed on.
      label = drive.sim.map.roaming ? '' : !shared ? 'Start a timed run' : ready ? 'Not ready after all' : 'Ready for a timed run';
      quiet = ready;
      if (ready && waiting.length > 0) note = `Waiting for ${list(waiting)}`;
      else if (state.ready.length > 0) note = `${list(state.ready.filter((s) => s !== slot).map(nameOf))} ${state.ready.length === 1 ? 'is' : 'are'} ready`;
    } else if (!mine) {
      note = 'You are helping. The next run includes you.';
    } else if (mine.finish !== null) {
      note = `You are at the top. Waiting for ${list(state.roster.filter((d) => d.finish === null).map((d) => nameOf(d.slot)))}`;
    } else if (state.phase === 'running') {
      label = 'Leave this run';
      quiet = true;
    }
    const { result } = state;
    const visible = result !== null && state.phase === 'lobby' && this.dismissed !== state.start;
    set(this.button, label);
    // The result has the same button.
    this.button.hidden = label === '' || visible;
    this.button.classList.toggle('quiet', quiet);
    this.button.setAttribute('aria-pressed', String(ready));
    set(this.note, note);
    this.note.hidden = note === '';

    if (state.phase === 'countdown' && mine) {
      set(this.count, String(Math.max(1, Math.ceil((state.start - tick) / TICK_RATE))));
      this.goUntil = now + 1.1;
    } else if (now < this.goUntil) {
      set(this.count, 'Go');
    }
    this.count.hidden = now >= this.goUntil;

    if (visible && this.result.dataset.start !== String(state.start)) {
      this.result.dataset.start = String(state.start);
      this.fill(result);
      if (document.pointerLockElement) document.exitPointerLock();
    }
    if (visible) set(this.again, ready ? 'Not ready after all' : 'Drive it again');
    this.result.hidden = !visible;
  }

  private fill(result: RunResult): void {
    const get = (name: string): HTMLElement => this.result.querySelector<HTMLElement>(`[data-run="${name}"]`)!;
    set(get('time'), formatTime(result.ticks, true));
    set(get('recoveries'), result.recoveries === 0 ? 'No recoveries' : plural(result.recoveries, 'recovery', 'recoveries'));
    const table = this.result.querySelector('ol')!;
    table.hidden = result.drivers.length < 2;
    table.replaceChildren(...[...result.drivers].sort((a, b) => a.finish! - b.finish!).map((d) => {
      const row = document.createElement('li');
      row.style.setProperty('--dot', `var(--truck-${d.slot})`);
      const who = document.createElement('span');
      who.textContent = d.callsign;
      const time = document.createElement('b');
      time.textContent = formatTime(d.finish!, true);
      row.append(who, time);
      return row;
    }));
  }
}

function set(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
