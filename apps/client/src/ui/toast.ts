/** One short message at a time, near the top of the screen. */
export class Toast {
  private readonly line: HTMLElement;
  private timer = 0;

  constructor(root: HTMLElement) {
    root.insertAdjacentHTML('beforeend', '<p class="toast" role="status" data-lobby="toast"></p>');
    this.line = root.querySelector<HTMLElement>('.toast')!;
  }

  say(message: string): void {
    this.line.textContent = message;
    this.line.classList.add('shown');
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.line.classList.remove('shown'), 4000);
  }
}
