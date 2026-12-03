import { el } from './HUD';
import type { EventBus } from '../core/EventBus';
import type { InventorySystem } from '../systems/InventorySystem';
import { applyI18n } from '../core/i18n';

export interface StashSlot {
  id: string;
  count: number;
  roll?: number;
}

const STASH_SIZE = 24;

/**
 * The village stash: a second bag that lives at the well. Clicking a bag item
 * moves it into the chest and vice versa — whole stacks, since splitting needs a
 * drag gesture the rest of the UI does not have.
 */
export class StashUI {
  private readonly panel = el('stash');
  private readonly bagEl = el('stash-bag');
  private readonly chestEl = el('stash-chest');
  private readonly closeButton = el('stash-close');

  readonly slots: Array<StashSlot | null> = new Array(STASH_SIZE).fill(null);
  isOpen = false;

  constructor(
    private readonly inventory: InventorySystem,
    private readonly bus: EventBus,
    private readonly onChange: () => void,
  ) {
    this.closeButton.addEventListener('click', () => this.close());
  }

  open(): void {
    this.isOpen = true;
    applyI18n(this.panel);
    this.panel.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.isOpen = false;
    this.panel.classList.add('hidden');
  }

  toSave(): StashSlot[] {
    return this.slots.filter((slot): slot is StashSlot => slot !== null);
  }

  fromSave(saved: StashSlot[]): void {
    this.slots.fill(null);
    saved.slice(0, STASH_SIZE).forEach((slot, index) => {
      if (!slot?.id) return;
      this.slots[index] = { id: slot.id, count: Math.max(1, slot.count), ...(slot.roll ? { roll: slot.roll } : {}) };
    });
    if (this.isOpen) this.render();
  }

  /** Bag → chest. */
  private deposit(index: number): void {
    const slot = this.inventory.slots[index];
    if (!slot) return;
    const free = this.slots.findIndex((s) => s === null);
    if (free < 0) return;
    this.slots[free] = { id: slot.id, count: slot.count, ...(slot.roll ? { roll: slot.roll } : {}) };
    this.inventory.removeAt(index, slot.count);
    this.afterMove();
  }

  /** Chest → bag. */
  private withdraw(index: number): void {
    const slot = this.slots[index];
    if (!slot) return;
    const added = this.inventory.add(slot.id, slot.count, slot.roll);
    if (added <= 0) return;
    if (added >= slot.count) this.slots[index] = null;
    else slot.count -= added;
    this.afterMove();
  }

  private afterMove(): void {
    // The inventory emits its own change event on add/remove; the stash only
    // needs to refresh the HUD and re-render.
    this.onChange();
    this.render();
  }

  private render(): void {
    this.renderGrid(this.bagEl, this.inventory.slots.length, (index) => this.inventory.slots[index] ?? null, (index) =>
      this.deposit(index),
    );
    this.renderGrid(this.chestEl, STASH_SIZE, (index) => this.slots[index] ?? null, (index) => this.withdraw(index));
  }

  private renderGrid(
    root: HTMLElement,
    size: number,
    read: (index: number) => StashSlot | null,
    onPick: (index: number) => void,
  ): void {
    root.innerHTML = '';
    for (let i = 0; i < size; i++) {
      const slot = read(i);
      const node = document.createElement('div');
      node.className = 'inv-slot';
      if (slot) {
        const def = this.inventory.getDef(slot.id);
        node.dataset.rarity = def?.rarity ?? 'common';
        const name = document.createElement('span');
        name.className = 'nm';
        name.textContent = def?.name ?? slot.id;
        node.appendChild(name);
        if (slot.count > 1) {
          const count = document.createElement('span');
          count.className = 'ct';
          count.textContent = String(slot.count);
          node.appendChild(count);
        }
        node.addEventListener('click', () => onPick(i));
      }
      root.appendChild(node);
    }
  }
}
