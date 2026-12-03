import { el, escapeHtml } from './HUD';
import type { EventBus } from '../core/EventBus';
import type { InventorySystem, ItemDef } from '../systems/InventorySystem';
import type { AudioManager } from '../audio/AudioManager';

/** 5×4 inventory grid with selection, equip and use. */
export class InventoryUI {
  private readonly root = el('inventory');
  private readonly grid = el('inv-grid');
  private readonly equipment = el('inv-equipment');
  private readonly detail = el('inv-detail');
  private dragFrom: number | null = null;
  private readonly useButton = el<HTMLButtonElement>('inv-use');
  private readonly closeButton = el<HTMLButtonElement>('inv-close');
  private readonly craftButton = el<HTMLButtonElement>('inv-craft');

  private selected = -1;

  constructor(
    private readonly inventory: InventorySystem,
    private readonly bus: EventBus,
    private readonly audio: AudioManager,
    private readonly onEquip: (itemId: string | null) => void,
    private readonly onCraft: () => void = () => undefined,
  ) {
    this.closeButton.addEventListener('click', () => this.close());
    this.useButton.addEventListener('click', () => this.useSelected());
    this.craftButton.addEventListener('click', () => this.onCraft());
    this.bus.on('inventory:changed', () => {
      if (this.isOpen) this.render();
    });
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    this.root.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  private useSelected(): void {
    if (this.selected < 0) return;
    const slot = this.inventory.slots[this.selected];
    if (!slot) return;
    const used = this.inventory.use(this.selected);
    if (used) {
      this.audio.play('pickup');
      const def = this.inventory.getDef(slot.id);
      if (def && def.type !== 'consumable' && def.type !== 'material') {
        this.onEquip(this.inventory.equipped);
      }
    }
    this.render();
  }

  private renderEquipment(): void {
    const rows: Array<[string, string | null]> = [
      ['Weapon', this.inventory.equipped],
      ['Armour', this.inventory.armor],
      ['Trinket', this.inventory.trinket],
    ];
    this.equipment.innerHTML = '';
    for (const [label, id] of rows) {
      const def = id ? this.inventory.getDef(id) : undefined;
      const node = document.createElement('div');
      node.className = def ? 'eq' : 'eq empty';
      node.innerHTML = `<b>${label}</b><span>${def ? escapeHtml(def.name) : '—'}</span>`;
      this.equipment.appendChild(node);
    }

    // Set progress, only for sets the player is part-way into.
    for (const { set, worn, complete } of this.inventory.setProgress()) {
      if (worn === 0) continue;
      const node = document.createElement('div');
      node.className = complete ? 'eq set complete' : 'eq set';
      node.innerHTML =
        `<b>${complete ? 'Set complete' : 'Set'}</b>` +
        `<span>${escapeHtml(set.name)} · ${worn}/${set.pieces.length}${complete ? ' · bonus active' : ''}</span>`;
      this.equipment.appendChild(node);
    }
  }

  /** Difference between this item and the one in its slot, as ± lines. */
  private compare(def: ItemDef, isEquipped: boolean): string {
    if (isEquipped) return '';
    const slotId =
      def.type === 'weapon'
        ? this.inventory.equipped
        : def.type === 'armor'
          ? this.inventory.armor
          : def.type === 'trinket'
            ? this.inventory.trinket
            : null;
    if (!slotId) return '';
    const current = this.inventory.getDef(slotId);
    if (!current) return '';

    const pairs: Array<[string, number, number]> = [
      ['damage', def.stats?.damage ?? def.damage ?? 0, current.stats?.damage ?? current.damage ?? 0],
      ['health', def.stats?.hp ?? 0, current.stats?.hp ?? 0],
      ['% less damage', (def.stats?.reduction ?? 0) * 100, (current.stats?.reduction ?? 0) * 100],
      ['% stamina', (def.stats?.stamina ?? 0) * 100, (current.stats?.stamina ?? 0) * 100],
    ];
    const lines = pairs
      .map(([label, mine, theirs]) => {
        const delta = Math.round((mine - theirs) * 10) / 10;
        if (delta === 0) return '';
        const sign = delta > 0 ? '+' : '';
        const cls = delta > 0 ? 'up' : 'down';
        return `<span class="${cls}">${sign}${delta} ${label}</span>`;
      })
      .filter(Boolean);
    if (lines.length === 0) return '<div class="compare">Same as equipped</div>';
    return `<div class="compare">vs ${escapeHtml(current.name)}: ${lines.join(' · ')}</div>`;
  }

  render(): void {
    this.renderEquipment();
    this.grid.innerHTML = '';
    for (let i = 0; i < this.inventory.slots.length; i++) {
      const slot = this.inventory.slots[i];
      const node = document.createElement('div');
      node.className = 'inv-slot';
      if (i === this.selected) node.classList.add('selected');
      if (slot && this.inventory.equipped === slot.id) node.classList.add('equipped');

      if (slot) {
        const def = this.inventory.getDef(slot.id);
        // Rarity tints the slot; the roll is in the tooltip.
        node.dataset.rarity = def?.rarity ?? 'common';
        if (slot.roll && Math.abs(slot.roll - 1) > 0.02) {
          node.title = `${slot.roll > 1 ? '+' : ''}${Math.round((slot.roll - 1) * 100)}% roll`;
        }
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
      }

      node.addEventListener('click', () => {
        this.selected = i;
        this.audio.play('ui');
        this.render();
      });
      node.addEventListener('dblclick', () => {
        this.selected = i;
        this.useSelected();
      });
      this.grid.appendChild(node);
    }

    this.renderDetail();
  }

  private renderDetail(): void {
    const slot = this.selected >= 0 ? this.inventory.slots[this.selected] : null;
    if (!slot) {
      this.detail.innerHTML =
        '<h4>Nothing selected</h4><p>Click an item to inspect it. Weapons can be equipped, potions used.</p>';
      this.useButton.disabled = true;
      this.useButton.textContent = 'Use / Equip';
      return;
    }
    const def = this.inventory.getDef(slot.id);
    if (!def) {
      this.detail.innerHTML = '<h4>Unknown item</h4>';
      this.useButton.disabled = true;
      return;
    }

    const isEquipped =
      this.inventory.equipped === slot.id ||
      this.inventory.armor === slot.id ||
      this.inventory.trinket === slot.id;
    let stat: string;
    if (def.type === 'weapon') {
      stat = `<div class="stat">Damage ${def.damage ?? 0}${isEquipped ? ' · equipped' : ''}</div>`;
    } else if (def.type === 'armor' || def.type === 'trinket') {
      const bits: string[] = [];
      if (def.stats?.hp) bits.push(`+${def.stats.hp} health`);
      if (def.stats?.damage) bits.push(`+${def.stats.damage} damage`);
      if (def.stats?.reduction) bits.push(`${Math.round(def.stats.reduction * 100)}% less damage`);
      if (def.stats?.stamina) bits.push(`+${Math.round(def.stats.stamina * 100)}% stamina regen`);
      stat = `<div class="stat">${bits.join(' · ')}${isEquipped ? ' · equipped' : ''}</div>`;
    } else if (def.heal) {
      stat = `<div class="stat">Restores ${def.heal} health</div>`;
    } else {
      stat = '<div class="stat">Material</div>';
    }

    // I-08: compare against whatever is already in that slot.
    const comparison = this.compare(def, isEquipped);
    this.detail.innerHTML =
      `<h4>${escapeHtml(def.name)}</h4>${stat}${comparison}` +
      `<p>${escapeHtml(def.desc)}</p><p>Owned: ${slot.count}</p>`;
    const equippable = def.type === 'weapon' || def.type === 'armor' || def.type === 'trinket';
    this.useButton.disabled = def.type === 'material';
    this.useButton.textContent = equippable ? (isEquipped ? 'Equipped' : 'Equip') : 'Use';
  }
}
