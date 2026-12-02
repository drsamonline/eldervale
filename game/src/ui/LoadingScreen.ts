import { el } from './HUD';

const TIPS = [
  'Tip: sprinting drains stamina — it regenerates one second after you stop.',
  'Tip: heavy attacks cost more stamina but knock enemies back.',
  'Tip: the lever inside the stone shelf opens the sealed door.',
  'Tip: moonpetal herbs glow faintly. Sena pays well for five of them.',
  'Tip: press F3 to watch draw calls and triangle counts against budget.',
  'Tip: attacks chain — press attack again during the first swing for a combo.',
];

/** Loading screen with a progress bar, percentage and rotating tip. */
export class LoadingScreen {
  private readonly root = el('loading');
  private readonly bar = el('loading-bar');
  private readonly pct = el('loading-pct');
  private readonly tip = el('loading-tip');
  private tipTimer = 0;
  private tipIndex = 0;

  constructor() {
    this.tipIndex = Math.floor(Math.random() * TIPS.length);
    this.tip.textContent = TIPS[this.tipIndex] ?? TIPS[0]!;
  }

  setProgress(fraction: number, label?: string): void {
    const clamped = Math.max(0, Math.min(1, fraction));
    this.bar.style.width = `${(clamped * 100).toFixed(0)}%`;
    this.pct.textContent = `${Math.round(clamped * 100)}%${label ? ` · ${label}` : ''}`;
  }

  update(dt: number): void {
    this.tipTimer += dt;
    if (this.tipTimer > 4) {
      this.tipTimer = 0;
      this.tipIndex = (this.tipIndex + 1) % TIPS.length;
      this.tip.textContent = TIPS[this.tipIndex] ?? TIPS[0]!;
    }
  }

  show(): void {
    this.root.classList.remove('hidden');
    this.setProgress(0);
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
