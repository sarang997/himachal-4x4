import type { AudioSettings, GameAudio } from '../audio/game-audio.ts';

const WAVES = '<path d="M15.5 8.5a5 5 0 0 1 0 7M18.3 5.7a9 9 0 0 1 0 12.6" />';
const CROSS = '<path d="m16 9.5 5 5m0-5-5 5" />';
const icon = (marks: string): string => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />${marks}</svg>`;

/** A speaker button with a slider that opens beside it. */
export class SoundControl {
  private readonly button: HTMLButtonElement;
  private readonly slider: HTMLInputElement;

  constructor(root: HTMLElement, audio: GameAudio, say: (message: string) => void) {
    root.insertAdjacentHTML('beforeend', `
      <div class="sound"><button type="button" title="Sound (M)"></button><input type="range" min="0" max="100" aria-label="Volume" /></div>`);
    this.button = root.querySelector<HTMLButtonElement>('.sound button')!;
    this.slider = root.querySelector<HTMLInputElement>('.sound input')!;
    this.button.addEventListener('click', () => {
      audio.toggleMute();
      // Space and Enter belong to the truck again.
      this.button.blur();
    });
    this.slider.addEventListener('input', () => audio.setVolume(Number(this.slider.value) / 100));
    this.slider.addEventListener('change', () => this.slider.blur());
    let { muted } = audio.settings;
    audio.onChange = (settings) => {
      this.show(settings);
      if (settings.muted !== muted) say(settings.muted ? 'Sound off' : 'Sound on');
      muted = settings.muted;
    };
    this.show(audio.settings);
  }

  private show({ volume, muted }: Readonly<AudioSettings>): void {
    this.button.innerHTML = icon(muted ? CROSS : WAVES);
    this.button.setAttribute('aria-label', muted ? 'Turn sound on' : 'Turn sound off');
    this.button.setAttribute('aria-pressed', String(muted));
    this.slider.value = String(Math.round((muted ? 0 : volume) * 100));
  }
}
