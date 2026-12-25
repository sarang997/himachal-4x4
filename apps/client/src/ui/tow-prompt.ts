import type { Actor, Drive, TowNotice } from '@switchback/netcode';
import { closestBumpers, stateSpeed, TUNING, WHEEL_STRIDE, X } from '@switchback/sim';

/** Wheels dug in this far mean that a truck needs help. */
const DUG_IN = 0.09;

type Names = ReadonlyMap<number, string>;
const nameOf = (names: Names, slot: number): string => names.get(slot) ?? `Driver ${slot + 1}`;

/** The nearest truck that a cable could reach. */
export function towPartner(drive: Drive): Actor | null {
  const own = drive.actors.get(drive.slot);
  let best: Actor | null = null;
  let nearest: number = TUNING.winch.reach;
  for (const actor of drive.actors.values()) {
    if (!own || actor.local || !actor.connected) continue;
    const { distance } = closestBumpers(own.pose, actor.pose);
    if (distance > nearest) continue;
    nearest = distance;
    best = actor;
  }
  return best;
}

const bogged = ({ state }: Actor): boolean =>
  Math.abs(stateSpeed(state)) < 1 && [0, 1, 2, 3].some((i) => state[X.wheels + i * WHEEL_STRIDE + 6]! > DUG_IN);

/** What to tell a driver about a tow that they are part of. */
export function describeNotice({ code, towed, puller, by }: TowNotice, own: number, names: Names): string {
  const partner = nameOf(names, own === towed ? puller : towed);
  const mine = by === own;
  switch (code) {
    case 'attached': return `Winch attached to ${partner}`;
    case 'released': return mine ? 'You released the winch' : `${partner} released the winch`;
    case 'declined': return mine ? 'You declined the winch' : `${partner} declined the winch`;
    case 'cancelled': return mine ? 'You cancelled the request' : `${partner} cancelled the request`;
    case 'unanswered': return own === towed ? `${partner} did not answer` : `The request from ${partner} ran out`;
    case 'far': return `Get within ${TUNING.winch.reach} m of ${partner} first`;
    case 'blocked': return `Something is in the way between you and ${partner}`;
    case 'busy': return 'The winch is already in use';
    // Both are told, but only one of them declined.
    case 'cooldown': return own === towed ? `${partner} just declined. Give them a moment` : `${partner} asked again, right after you declined`;
    case 'obstructed': return 'The winch let go because something blocked the cable';
    case 'stretched': return 'The winch let go because you were too far apart';
    case 'moved': return 'The winch let go because a truck was recovered';
    case 'lost': return `${partner} lost connection, so the winch is off`;
  }
}

/** Who is asking for a winch, who is attached, and which key does what about it. */
export class TowPrompt {
  private readonly box: HTMLElement;
  private readonly text: HTMLElement;
  private readonly keys: HTMLElement;
  private readonly load: HTMLElement;
  private readonly bar: HTMLElement;

  constructor(root: HTMLElement) {
    root.querySelector('.hints')!.insertAdjacentHTML('afterbegin', `
      <div class="tow" data-hud="tow" role="status" hidden><p></p><div class="load" aria-hidden="true"><span></span></div><p class="keys"></p></div>`);
    this.box = root.querySelector<HTMLElement>('[data-hud="tow"]')!;
    this.text = this.box.querySelector('p')!;
    this.keys = this.box.querySelector('.keys')!;
    this.load = this.box.querySelector('.load')!;
    this.bar = this.load.querySelector('span')!;
  }

  update(drive: Drive, names: Names): void {
    const { tow, slot } = drive;
    if (tow && (tow.towed === slot || tow.puller === slot)) {
      const partner = nameOf(names, tow.towed === slot ? tow.puller : tow.towed);
      if (tow.attached) {
        this.show(`Winch attached to ${partner}, ${tow.length.toFixed(0)} m`, [['X', 'Release']]);
        this.load.hidden = false;
        this.bar.style.transform = `scaleX(${Math.min(1, tow.tension / TUNING.winch.maxForce).toFixed(2)})`;
      } else if (tow.puller === slot) {
        this.show(`${partner} asks for a winch`, [['G', 'Attach'], ['X', 'Decline']]);
      } else {
        this.show(`Waiting for ${partner} to accept`, [['X', 'Cancel']]);
      }
      return;
    }
    const partner = tow ? null : towPartner(drive);
    const own = drive.actors.get(slot);
    if (partner && own && (bogged(own) || bogged(partner))) this.show(bogged(own) ? `${nameOf(names, partner.slot)} can pull you out` : `${nameOf(names, partner.slot)} is stuck`, [['G', 'Ask to attach a winch']]);
    else this.box.hidden = true;
  }

  private show(text: string, keys: readonly (readonly [string, string])[]): void {
    this.load.hidden = true;
    const line = keys.map(([key, does]) => `<span><kbd>${key}</kbd> ${does}</span>`).join('');
    if (this.text.textContent !== text) this.text.textContent = text;
    if (this.keys.innerHTML !== line) this.keys.innerHTML = line;
    this.box.hidden = false;
  }
}
