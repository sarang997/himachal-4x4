import type { Actor } from '@switchback/netcode';
import * as THREE from 'three/webgpu';

const RANGE = 180;

/** Callsigns floating over the other trucks. */
export class Labels {
  private readonly root: HTMLElement;
  private readonly tags = new Map<number, HTMLElement>();
  private readonly p = new THREE.Vector3();

  constructor(root: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'labels';
    this.root.setAttribute('aria-hidden', 'true');
    root.prepend(this.root);
  }

  update(actors: ReadonlyMap<number, Actor>, names: ReadonlyMap<number, string>, camera: THREE.Camera): void {
    for (const [slot, tag] of this.tags) {
      if (actors.has(slot)) continue;
      tag.remove();
      this.tags.delete(slot);
    }
    for (const actor of actors.values()) {
      if (actor.local) continue;
      let tag = this.tags.get(actor.slot);
      if (!tag) {
        tag = document.createElement('span');
        tag.dataset.slot = String(actor.slot);
        this.root.append(tag);
        this.tags.set(actor.slot, tag);
      }
      const { x, y, z } = actor.pose.position;
      const distance = camera.position.distanceTo(this.p.set(x, y + 2.15, z));
      this.p.project(camera);
      const visible = this.p.z < 1 && Math.abs(this.p.x) < 1.1 && Math.abs(this.p.y) < 1.1 && distance < RANGE;
      tag.hidden = !visible;
      if (!visible) continue;
      const text = `${names.get(actor.slot) ?? ''}${actor.connected ? '' : ' (reconnecting)'}`;
      if (tag.textContent !== text) tag.textContent = text;
      const scale = THREE.MathUtils.clamp(14 / distance, 0.62, 1);
      tag.style.transform = `translate(${((this.p.x + 1) / 2) * window.innerWidth}px, ${((1 - this.p.y) / 2) * window.innerHeight}px) translate(-50%, -100%) scale(${scale})`;
    }
  }
}
