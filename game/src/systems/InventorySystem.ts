import type { EventBus } from '../core/EventBus';

export interface ItemDef {
  id: string;
  name: string;
  type: 'weapon' | 'consumable' | 'material';
  damage?: number;
  heal?: number;
  stack?: number;
  icon: string;
  desc: string;
}

export interface InventorySlot {
  id: string;
  count: number;
}

interface ItemsFile {
  items: ItemDef[];
}

export interface Recipe {
  id: string;
  name: string;
  desc: string;
  inputs: Array<{ id: string; count: number }>;
  output: { id: string; count: number };
}

export const INVENTORY_SIZE = 20;

/**
 * 20-slot inventory with stacking, weapon equipping and potion use.
 * Every mutation emits "inventory:changed" so the HUD and quest log stay in sync.
 */
export class InventorySystem {
  readonly slots: Array<InventorySlot | null> = new Array(INVENTORY_SIZE).fill(null);
  equipped: string | null = null;

  private readonly defs = new Map<string, ItemDef>();
  private readonly bus: EventBus;
  private readonly onUsePotion: (heal: number) => void;

  constructor(bus: EventBus, data: ItemsFile, onUsePotion: (heal: number) => void) {
    this.bus = bus;
    this.onUsePotion = onUsePotion;
    for (const def of data.items) this.defs.set(def.id, def);
  }

  getDef(id: string): ItemDef | undefined {
    return this.defs.get(id);
  }

  /** Adds items, filling partial stacks first. Returns the count actually stored. */
  add(id: string, count = 1): number {
    const def = this.defs.get(id);
    if (!def) {
      console.warn(`[Inventory] unknown item id "${id}"`);
      return 0;
    }
    const maxStack = def.stack ?? 1;
    let remaining = count;

    if (maxStack > 1) {
      for (const slot of this.slots) {
        if (remaining <= 0) break;
        if (slot && slot.id === id && slot.count < maxStack) {
          const room = maxStack - slot.count;
          const moved = Math.min(room, remaining);
          slot.count += moved;
          remaining -= moved;
        }
      }
    }

    while (remaining > 0) {
      const index = this.slots.findIndex((s) => s === null);
      if (index < 0) break; // inventory full
      const moved = Math.min(maxStack, remaining);
      this.slots[index] = { id, count: moved };
      remaining -= moved;
    }

    const added = count - remaining;
    if (added > 0) {
      if (def.type === 'weapon' && this.equipped === null) this.equipped = id;
      this.changed();
    }
    return added;
  }

  countOf(id: string): number {
    return this.slots.reduce((sum, slot) => (slot && slot.id === id ? sum + slot.count : sum), 0);
  }

  /** Removes up to `count`; returns how many were removed. */
  remove(id: string, count = 1): number {
    let remaining = count;
    for (let i = this.slots.length - 1; i >= 0 && remaining > 0; i--) {
      const slot = this.slots[i];
      if (!slot || slot.id !== id) continue;
      const moved = Math.min(slot.count, remaining);
      slot.count -= moved;
      remaining -= moved;
      if (slot.count <= 0) this.slots[i] = null;
    }
    const removed = count - remaining;
    if (removed > 0) {
      if (this.equipped === id && this.countOf(id) === 0) this.equipped = null;
      this.changed();
    }
    return removed;
  }

  equip(index: number): boolean {
    const slot = this.slots[index];
    if (!slot) return false;
    const def = this.defs.get(slot.id);
    if (!def || def.type !== 'weapon') return false;
    this.equipped = slot.id;
    this.changed();
    return true;
  }

  use(index: number): boolean {
    const slot = this.slots[index];
    if (!slot) return false;
    const def = this.defs.get(slot.id);
    if (!def) return false;

    if (def.type === 'consumable' && def.heal) {
      this.onUsePotion(def.heal);
      this.bus.emit('item:used', { id: slot.id });
      slot.count -= 1;
      if (slot.count <= 0) this.slots[index] = null;
      this.changed();
      return true;
    }
    if (def.type === 'weapon') return this.equip(index);
    return false;
  }

  /** True when every input is present. */
  canCraft(recipe: Recipe): boolean {
    return recipe.inputs.every((input) => this.countOf(input.id) >= input.count);
  }

  /**
   * Consumes the inputs and stores the output. Returns false (and changes
   * nothing) if the inputs are missing or the output will not fit.
   */
  craft(recipe: Recipe): boolean {
    if (!this.canCraft(recipe)) return false;
    // Check space first: remove-then-fail would eat the materials.
    const def = this.defs.get(recipe.output.id);
    if (!def) return false;
    const maxStack = def.stack ?? 1;
    const freeSlots = this.slots.filter((slot) => slot === null).length;
    const partialRoom = this.slots.reduce((sum, slot) => {
      if (!slot || slot.id !== recipe.output.id) return sum;
      return sum + Math.max(0, maxStack - slot.count);
    }, 0);
    if (partialRoom + freeSlots * maxStack < recipe.output.count) return false;

    for (const input of recipe.inputs) this.remove(input.id, input.count);
    this.add(recipe.output.id, recipe.output.count);
    this.bus.emit('item:used', { id: recipe.id });
    return true;
  }

  toSave(): InventorySlot[] {
    const out: InventorySlot[] = [];
    for (const slot of this.slots) if (slot) out.push({ id: slot.id, count: slot.count });
    return out;
  }

  fromSave(saved: InventorySlot[], equipped: string | null): void {
    this.slots.fill(null);
    let index = 0;
    for (const entry of saved) {
      if (index >= INVENTORY_SIZE) break;
      if (!this.defs.has(entry.id)) continue; // item removed from the game data
      this.slots[index++] = { id: entry.id, count: Math.max(1, entry.count) };
    }
    this.equipped = equipped && this.defs.has(equipped) ? equipped : null;
    this.changed();
  }

  reset(): void {
    this.slots.fill(null);
    this.equipped = null;
    this.changed();
  }

  private changed(): void {
    const snapshot: InventorySlot[] = [];
    for (const slot of this.slots) if (slot) snapshot.push({ id: slot.id, count: slot.count });
    this.bus.emit('inventory:changed', { slots: snapshot, equipped: this.equipped });
  }
}
