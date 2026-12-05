import type { EventBus } from '../core/EventBus';
import type { InventorySlot } from '../systems/InventorySystem';

/** Small DOM helper shared by the UI modules. */
export function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`[UI] missing element #${id}`);
  return node as T;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface TrackerEntry {
  title: string;
  detail: string;
  done: boolean;
}

/**
 * Heads-up display: vitals, quest tracker, hotbar, prompts, toasts, damage
 * vignette and the F3 renderer overlay.
 */
export class HUD {
  private readonly root = el('hud');
  private readonly hpFill = el('hp-fill');
  private readonly stamFill = el('stam-fill');
  private readonly xpFill = el('xp-fill');
  private readonly levelBadge = el('level-badge');
  private readonly prompt = el('prompt');
  private readonly toasts = el('toasts');
  private readonly hotbar = el('hotbar');
  private readonly tracker = el('quest-tracker');
  private readonly trackerList = el('quest-tracker-list');
  private readonly stats = el('stats');
  private readonly vignette = el('vignette');
  private readonly skillPip = el('skill-pip');
  private readonly saveFlash = el('save-flash');
  private saveFlashTimer = 0;

  private vignetteTimer = 0;
  private lastHotbarKey = '';
  private lastVitals = '';

  constructor(private readonly bus: EventBus) {
    bus.on('player:damaged', (p) => {
      this.setVitals(p.hp, p.maxHp, null, null, null, null, null);
      this.flashDamage();
    });
    bus.on('toast', (p) => this.toast(p.text, p.kind));
    bus.on('player:exhausted', () => {
      this.stamFill.classList.add('exhausted');
      window.setTimeout(() => this.stamFill.classList.remove('exhausted'), 2500);
    });
    bus.on('game:saved', () => {
      this.saveFlash.classList.remove('hidden');
      this.saveFlashTimer = 2.2;
    });
    bus.on('skills:changed', (p) => {
      this.skillPip.classList.toggle('hidden', p.points <= 0);
    });
    bus.on('inventory:changed', (p) => this.setHotbar(p.slots, p.equipped));
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  setVitals(
    hp: number | null,
    maxHp: number | null,
    stamina: number | null,
    maxStamina: number | null,
    xp: number | null,
    xpNext: number | null,
    level: number | null,
  ): void {
    // Called several times per frame; skip the DOM writes when nothing moved so
    // the browser never has to re-run layout mid-frame.
    const key = `${hp}/${maxHp}/${stamina}/${maxStamina}/${xp}/${xpNext}/${level}`;
    if (key === this.lastVitals) return;
    this.lastVitals = key;

    if (hp !== null && maxHp) this.hpFill.style.width = `${Math.max(0, (hp / maxHp) * 100)}%`;
    if (stamina !== null && maxStamina) {
      this.stamFill.style.width = `${Math.max(0, (stamina / maxStamina) * 100)}%`;
    }
    if (xp !== null && xpNext) this.xpFill.style.width = `${Math.max(0, Math.min(100, (xp / xpNext) * 100))}%`;
    if (level !== null) this.levelBadge.textContent = `LV ${level}`;
  }

  setPrompt(text: string | null): void {
    if (!text) {
      this.prompt.classList.add('hidden');
      return;
    }
    this.prompt.classList.remove('hidden');
    this.prompt.innerHTML = text;
  }

  toast(text: string, kind: 'info' | 'good' | 'bad' = 'info'): void {
    const node = document.createElement('div');
    node.className = `toast ${kind}`;
    node.textContent = text;
    this.toasts.appendChild(node);
    // Keep the stack short so toasts cannot cover the play area.
    while (this.toasts.children.length > 4) this.toasts.removeChild(this.toasts.firstChild!);
    window.setTimeout(() => {
      node.style.transition = 'opacity 0.4s';
      node.style.opacity = '0';
      window.setTimeout(() => node.remove(), 420);
    }, 2600);
  }

  /**
   * A single subtitle line for what the nearest enemy just said. One element,
   * replaced rather than stacked, so a pack cannot fill the screen.
   */
  bark(text: string): void {
    let node = document.getElementById('bark-line');
    if (!node) {
      node = document.createElement('div');
      node.id = 'bark-line';
      document.body.appendChild(node);
    }
    node.textContent = text;
    node.classList.add('show');
    window.clearTimeout(this.barkTimer);
    this.barkTimer = window.setTimeout(() => node?.classList.remove('show'), 2400);
  }

  private barkTimer = 0;

  flashDamage(): void {
    this.vignetteTimer = 0.45;
    this.vignette.style.opacity = '1';
  }

  update(dt: number): void {
    if (this.saveFlashTimer > 0) {
      this.saveFlashTimer -= dt;
      if (this.saveFlashTimer <= 0) this.saveFlash.classList.add('hidden');
    }
    if (this.vignetteTimer > 0) {
      this.vignetteTimer -= dt;
      if (this.vignetteTimer <= 0) this.vignette.style.opacity = '0';
    }
  }

  setQuestTracker(entries: TrackerEntry[]): void {
    if (entries.length === 0) {
      this.tracker.classList.add('hidden');
      return;
    }
    this.tracker.classList.remove('hidden');
    this.trackerList.innerHTML = '';
    for (const entry of entries) {
      const li = document.createElement('li');
      if (entry.done) li.className = 'done';
      li.innerHTML = `<b>${escapeHtml(entry.title)}</b><br />${escapeHtml(entry.detail)}`;
      this.trackerList.appendChild(li);
    }
  }

  /** Hotbar shows the first four slots; the key hint doubles as slot numbering. */
  setHotbar(slots: InventorySlot[], equipped: string | null): void {
    const key = JSON.stringify({ slots: slots.slice(0, 4), equipped });
    if (key === this.lastHotbarKey) return;
    this.lastHotbarKey = key;

    this.hotbar.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const slot = slots[i];
      const node = document.createElement('div');
      node.className = 'slot';
      if (slot && equipped === slot.id) node.classList.add('equipped');
      const keyHint = document.createElement('span');
      keyHint.className = 'key';
      keyHint.textContent = String(i + 1);
      node.appendChild(keyHint);
      if (slot) {
        const label = document.createElement('span');
        label.textContent = slot.id.replace(/_/g, ' ').slice(0, 9);
        node.appendChild(label);
        if (slot.count > 1) {
          const count = document.createElement('span');
          count.className = 'count';
          count.textContent = String(slot.count);
          node.appendChild(count);
        }
      }
      this.hotbar.appendChild(node);
    }
  }

  setStatsText(text: string): void {
    this.stats.textContent = text;
  }

  /** Returns true when the overlay is now visible. */
  toggleStats(): boolean {
    const hidden = this.stats.classList.toggle('hidden');
    return !hidden;
  }

  showStats(visible: boolean): void {
    this.stats.classList.toggle('hidden', !visible);
  }
}
