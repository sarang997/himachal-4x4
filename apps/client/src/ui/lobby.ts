import { MAX_CALLSIGN, RECONNECT_SECONDS, type RosterEntry } from '@switchback/protocol';
import type { ExpeditionState } from '@switchback/netcode';
import type { JoinFailure } from '../net/session.ts';

const CONTROLS: readonly [string, string][] = [
  ['W S', 'Throttle, brake and reverse'], ['A D', 'Steer'], ['Space', 'Handbrake'], ['L', 'Low range'],
  ['Mouse', 'Click, then look around'], ['Wheel', 'Zoom'], ['C', 'Camera distance'], ['R', 'Hold to recover'],
  ['G X', 'Ask for a winch, let go'], ['Enter', 'Start a timed run'],
];

const FAILURES: Readonly<Record<JoinFailure, { title: string; detail: string; action: string }>> = {
  full: { title: 'This drive is full', detail: 'All four seats are taken. Ask your friends to tell you when one opens up.', action: 'Try again' },
  ended: { title: 'This drive has ended', detail: 'Everyone left, so the invite no longer works. You can start a new drive and invite them back.', action: '' },
  invite: { title: 'This invite does not work', detail: 'Part of the link may be missing. Ask for it to be sent again.', action: '' },
  version: { title: 'Reload to join', detail: 'This page is a different version from the drive.', action: 'Reload' },
  busy: { title: 'No room for another drive', detail: 'The server is running as many drives as it can. Try again in a few minutes.', action: 'Try again' },
  offline: { title: 'The server is not answering', detail: 'Check your connection. Solo practice still works.', action: 'Try again' },
};

/** The clipboard API only exists on https and localhost, so a drive over Wi-Fi needs the older way. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.cssText = 'position: fixed; opacity: 0';
    const focused = document.activeElement;
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (focused instanceof HTMLElement) focused.focus();
    return copied;
  }
}

export interface LobbyActions {
  create(callsign: string): void;
  join(callsign: string): void;
  leave(): void;
}

const CALLSIGN_KEY = 'switchback.callsign';

/** The opening card, the roster of a shared drive, and every message about joining and leaving. */
export class Lobby {
  private readonly card: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly list: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly open: HTMLButtonElement;
  private readonly callsign: HTMLInputElement;
  private readonly start: HTMLButtonElement;
  private readonly invited: boolean;
  private readonly actions: LobbyActions;
  private invite = '';
  private toastTimer = 0;
  private countdown = 0;

  constructor(root: HTMLElement, invited: boolean, colours: readonly number[], actions: LobbyActions) {
    this.actions = actions;
    this.invited = invited;
    colours.forEach((c, i) => root.style.setProperty(`--truck-${i}`, `#${c.toString(16).padStart(6, '0')}`));
    root.insertAdjacentHTML('beforeend', `
      <section class="card" data-hud="controls" aria-label="Start">
        <h1>Switchback</h1>
        <dl>${CONTROLS.map(([k, v]) => `<div><dt>${k.split(' ').map((c) => `<kbd>${c}</kbd>`).join('')}</dt><dd>${v}</dd></div>`).join('')}</dl>
        <form>
          <label for="callsign">Callsign</label>
          <input id="callsign" maxlength="${MAX_CALLSIGN}" autocomplete="nickname" spellcheck="false" placeholder="Shown over your truck" />
          <button data-lobby="start">${invited ? 'Join the drive' : 'Drive with friends'}</button>
        </form>
        <p>${invited ? 'Or press' : 'Press'} <kbd>W</kbd> to practise solo</p>
      </section>
      <p class="toast" role="status" data-lobby="toast"></p>
      <div class="overlay" role="alert" data-lobby="overlay" hidden><h2></h2><p></p><div></div></div>`);
    // Shares the corner with the timed run.
    root.querySelector('.side')!.insertAdjacentHTML('afterbegin', `
      <button class="open" data-lobby="open" hidden>${invited ? 'Join the drive' : 'Drive with friends'}</button>
      <section class="roster" data-lobby="roster" aria-label="Drivers" hidden>
        <ul></ul>
        <button data-lobby="copy">Copy invite link</button>
        <button data-lobby="leave" class="quiet">Leave</button>
      </section>`);
    const get = <T extends HTMLElement>(name: string): T => root.querySelector<T>(`[data-lobby="${name}"]`)!;
    this.card = root.querySelector<HTMLElement>('.card')!;
    this.panel = get('roster');
    this.list = this.panel.querySelector('ul')!;
    this.toast = get('toast');
    this.overlay = get('overlay');
    this.open = get('open');
    this.start = get('start');
    this.callsign = root.querySelector<HTMLInputElement>('#callsign')!;
    this.callsign.value = localStorage.getItem(CALLSIGN_KEY) ?? '';

    this.card.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submit();
    });
    this.open.addEventListener('click', () => this.showCard());
    get('copy').addEventListener('click', () => void this.copyInvite());
    get('leave').addEventListener('click', () => actions.leave());
  }

  /** Puts the card away once the player drives off. */
  dismiss(): void {
    this.card.classList.add('gone');
    this.card.inert = true;
    this.open.hidden = !this.panel.hidden;
  }

  setBusy(busy: boolean): void {
    this.start.disabled = busy;
    this.start.textContent = busy ? 'Connecting' : this.invited ? 'Join the drive' : 'Drive with friends';
  }

  enter(invite: string): void {
    this.invite = invite;
    this.panel.hidden = false;
    this.overlay.hidden = true;
    this.setBusy(false);
    this.dismiss();
    // Hand the keyboard back to the truck.
    (document.activeElement as HTMLElement | null)?.blur();
  }

  exit(message: string): void {
    this.panel.hidden = true;
    this.open.hidden = false;
    this.connected();
    this.say(message);
  }

  setRoster(roster: readonly RosterEntry[], own: number): void {
    this.list.replaceChildren(...roster.map((r) => {
      const item = document.createElement('li');
      item.dataset.slot = String(r.slot);
      item.style.setProperty('--dot', `var(--truck-${r.slot})`);
      item.textContent = r.callsign + (r.slot === own ? ' (you)' : r.connected ? '' : ' (reconnecting)');
      return item;
    }));
  }

  /** Shows how each driver stands in the timed run beside their name. */
  setProgress(state: ExpeditionState, checkpoints: number): void {
    for (const item of this.list.children as unknown as Iterable<HTMLElement>) {
      const slot = Number(item.dataset.slot);
      const run = state.roster.find((d) => d.slot === slot);
      const status = state.phase === 'lobby' ? (state.ready.includes(slot) ? 'ready' : '')
        : !run ? 'helping' : run.finish !== null ? 'at the top' : `${run.checkpoint} of ${checkpoints}`;
      if (item.dataset.status !== status) item.dataset.status = status;
    }
  }

  say(message: string): void {
    this.toast.textContent = message;
    this.toast.classList.add('shown');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('shown'), 4000);
  }

  async copyInvite(): Promise<void> {
    const link = `${location.origin}/${this.invite}`;
    this.say(await copyText(link) ? 'Invite link copied' : 'Copy the link from the address bar to invite friends');
  }

  refused(reason: JoinFailure): void {
    this.setBusy(false);
    const { title, detail, action } = FAILURES[reason];
    const retry = (): void => {
      if (reason === 'version') location.reload();
      else this.submit();
    };
    this.show(title, detail, [...(action ? [[action, retry] as const] : []), ['Practise solo', () => undefined]]);
  }

  /** Shown while the server holds the seat for this driver. */
  reconnecting(): void {
    let left = RECONNECT_SECONDS;
    const line = (): string => `Your truck is waiting. Trying again for ${left} s.`;
    this.show('Connection lost', line(), []);
    window.clearInterval(this.countdown);
    this.countdown = window.setInterval(() => {
      left = Math.max(0, left - 1);
      this.overlay.querySelector('p')!.textContent = line();
    }, 1000);
  }

  connected(): void {
    window.clearInterval(this.countdown);
    this.overlay.hidden = true;
  }

  private submit(): void {
    const callsign = this.callsign.value.trim();
    if (callsign) localStorage.setItem(CALLSIGN_KEY, callsign);
    this.overlay.hidden = true;
    this.setBusy(true);
    if (this.invited) this.actions.join(callsign);
    else this.actions.create(callsign);
  }

  private showCard(): void {
    this.card.classList.remove('gone');
    this.card.inert = false;
    this.open.hidden = true;
    this.callsign.focus();
  }

  private show(title: string, detail: string, buttons: readonly (readonly [string, () => void])[]): void {
    this.overlay.querySelector('h2')!.textContent = title;
    this.overlay.querySelector('p')!.textContent = detail;
    this.overlay.querySelector('div')!.replaceChildren(...buttons.map(([label, act], i) => {
      const button = document.createElement('button');
      button.textContent = label;
      if (i > 0 || buttons.length === 1) button.className = 'quiet';
      button.addEventListener('click', () => {
        button.blur();
        this.overlay.hidden = true;
        act();
      });
      return button;
    }));
    this.overlay.hidden = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }
}
