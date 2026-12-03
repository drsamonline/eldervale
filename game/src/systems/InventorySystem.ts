import type { EventBus } from '../core/EventBus';

export type EquipSlot = 'weapon' | 'armor' | 'trinket';

export interface ItemStats {
  hp?: number;
  damage?: number;
  reduction?: number;
  stamina?: number;
}

export interface ItemDef {
  id: string;
  name: string;
  type: 'weapon' | 'consumable' | 'material' | 'armor' | 'trinket';
  /** Riders on a weapon: fire burns, frost slows, physical hits hardest. */
  damageType?: 'physical' | 'slash' | 'blunt' | 'fire' | 'frost';
  /** Drop tier; decides the roll range and the bag's tint. */
  rarity?: Rarity;
  /** Swing profile: light is fast and short, heavy is slow and long. */
  weaponClass?: 'light' | 'medium' | 'heavy';
  /** Which gear set this piece belongs to. */
  set?: string;
  stats?: ItemStats;
  damage?: number;
  heal?: number;
  stack?: number;
  icon: string;
  desc: string;
}

export interface InventorySlot {
  id: string;
  count: number;
  /** Per-drop stat multiplier between 0.9 and 1.15; absent means 1. */
  roll?: number;
}

export type Rarity = 'common' | 'uncommon' | 'rare';

/** How far a drop's stats can roll, and how the bag tints it. */
export const RARITY_TIERS: Record<Rarity, { min: number; max: number; label: string }> = {
  common: { min: 0.95, max: 1.05, label: 'Common' },
  uncommon: { min: 0.95, max: 1.15, label: 'Uncommon' },
  rare: { min: 1.0, max: 1.2, label: 'Rare' },
};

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
export interface Equipment {
  weapon: string | null;
  armor: string | null;
  trinket: string | null;
}

export interface Bonuses {
  maxHp: number;
  damage: number;
  reduction: number;
  stamina: number;
}

export interface GearSet {
  id: string;
  name: string;
  pieces: string[];
  bonus: { hp?: number; damage?: number; reduction?: number; stamina?: number };
}

/** Wearing every piece of a set adds its bonus on top of the piece stats. */
export const GEAR_SETS: GearSet[] = [
  {
    id: 'trophy',
    name: 'Trophy Kit',
    pieces: ['leather_vest', 'tooth_charm'],
    bonus: { damage: 4, stamina: 0.15 },
  },
  {
    id: 'drowned',
    name: 'Drowned Regalia',
    pieces: ['warden_plate', 'bog_heart'],
    bonus: { hp: 25, reduction: 0.05 },
  },
  {
    id: 'river',
    name: "River's Debt",
    pieces: ['river_mail', 'debt_scale'],
    bonus: { hp: 40, damage: 8, stamina: 0.1 },
  },
];

export class InventorySystem {
  readonly slots: Array<InventorySlot | null> = new Array(INVENTORY_SIZE).fill(null);
  /** Coin, spent at the trader. */
  gold = 0;
  /** Weapon slot; kept as `equipped` because the HUD and saves already use it. */
  equipped: string | null = null;
  armor: string | null = null;
  trinket: string | null = null;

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
  /** Rolls a drop's stat multiplier from its rarity tier. */
  private rollFor(id: string): number | undefined {
    const def = this.getDef(id);
    if (!def?.stats) return undefined;
    const tier = RARITY_TIERS[def.rarity ?? 'common'];
    const roll = tier.min + Math.random() * (tier.max - tier.min);
    return Math.round(roll * 100) / 100;
  }

  /** `roll` is only passed by tests, to take the randomness out of a stat check. */
  add(id: string, count = 1, roll?: number): number {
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
      const stamped = roll ?? this.rollFor(id);
      this.slots[index] = stamped === undefined ? { id, count: moved } : { id, count: moved, roll: stamped };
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
  addGold(amount: number): void {
    this.gold = Math.max(0, this.gold + amount);
    this.changed();
  }

  /** Spends gold if there is enough; returns whether the purchase went through. */
  spendGold(amount: number): boolean {
    if (amount > this.gold) return false;
    this.gold -= amount;
    this.changed();
    return true;
  }

  /** Swaps two slots; used by drag-and-drop. Either side may be empty. */
  swap(a: number, b: number): boolean {
    if (a === b) return false;
    const first = this.slots[a] ?? null;
    const second = this.slots[b] ?? null;
    if (!first && !second) return false;
    // Never let a swap break an equipped item out of its slot silently.
    this.slots[a] = second;
    this.slots[b] = first;
    this.changed();
    return true;
  }

  /** Takes `count` from one specific slot — used when a stack moves wholesale. */
  removeAt(index: number, count: number): number {
    const slot = this.slots[index];
    if (!slot) return 0;
    const taken = Math.min(count, slot.count);
    slot.count -= taken;
    if (slot.count <= 0) this.slots[index] = null;
    this.changed();
    return taken;
  }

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

  /** Routes by item type: weapons, armour and trinkets each have one slot. */
  equip(index: number): boolean {
    const slot = this.slots[index];
    if (!slot) return false;
    const def = this.defs.get(slot.id);
    if (!def) return false;
    if (def.type === 'weapon') this.equipped = slot.id;
    else if (def.type === 'armor') this.armor = slot.id;
    else if (def.type === 'trinket') this.trinket = slot.id;
    else return false;
    this.changed();
    return true;
  }

  getEquipment(): Equipment {
    return { weapon: this.equipped, armor: this.armor, trinket: this.trinket };
  }

  setEquipment(eq: Partial<Equipment>): void {
    if (eq.weapon !== undefined) this.equipped = eq.weapon && this.defs.has(eq.weapon) ? eq.weapon : null;
    if (eq.armor !== undefined) this.armor = eq.armor && this.defs.has(eq.armor) ? eq.armor : null;
    if (eq.trinket !== undefined) this.trinket = eq.trinket && this.defs.has(eq.trinket) ? eq.trinket : null;
    this.changed();
  }

  /** Swing profile of the equipped weapon, defaulting to medium. */
  weaponProfile(): { windup: number; total: number; range: number; damageScale: number } {
    const cls = this.equipped ? this.defs.get(this.equipped)?.weaponClass : undefined;
    if (cls === 'light') return { windup: 0.08, total: 0.34, range: 2.0, damageScale: 0.85 };
    if (cls === 'heavy') return { windup: 0.2, total: 0.72, range: 2.9, damageScale: 1.25 };
    return { windup: 0.12, total: 0.5, range: 2.3, damageScale: 1 };
  }

  /**
   * Damage of the equipped weapon, roll included. Zero when the weapon has no
   * stats, so the player can fall back to its built-in table.
   */
  weaponDamage(): number {
    if (!this.equipped) return 0;
    const stats = this.defs.get(this.equipped)?.stats;
    if (!stats?.damage) return 0;
    return Math.round(stats.damage * this.rollOf(this.equipped));
  }

  /** What is worn in the armour and trinket slots, for the player's visuals. */
  equippedArmourId(): string | null {
    return this.armor;
  }

  equippedTrinketId(): string | null {
    return this.trinket;
  }

  /** Set id → how many of its pieces are equipped. */
  setProgress(): Array<{ set: GearSet; worn: number; complete: boolean }> {
    const worn = [this.equipped, this.armor, this.trinket].filter(Boolean) as string[];
    return GEAR_SETS.map((set) => {
      const count = set.pieces.filter((piece) => worn.includes(piece)).length;
      return { set, worn: count, complete: count === set.pieces.length };
    });
  }

  /** Totals from every equipped piece, for the player to apply. */
  /** Stat multiplier of an equipped slot, defaulting to 1. */
  private rollOf(id: string | null): number {
    if (!id) return 1;
    const slot = this.slots.find((s) => s?.id === id);
    return slot?.roll ?? 1;
  }

  bonuses(): Bonuses {
    const out: Bonuses = { maxHp: 0, damage: 0, reduction: 0, stamina: 0 };
    for (const id of [this.equipped, this.armor, this.trinket]) {
      if (!id) continue;
      const stats = this.defs.get(id)?.stats;
      if (!stats) continue;
      // Each piece rolls its own multiplier, so two iron swords differ.
      const roll = this.rollOf(id);
      out.maxHp += (stats.hp ?? 0) * roll;
      out.damage += (stats.damage ?? 0) * roll;
      out.reduction += (stats.reduction ?? 0) * roll;
      out.stamina += (stats.stamina ?? 0) * roll;
    }
    // Complete sets add their bonus on top.
    for (const { set, complete } of this.setProgress()) {
      if (!complete) continue;
      out.maxHp += set.bonus.hp ?? 0;
      out.damage += set.bonus.damage ?? 0;
      out.reduction += set.bonus.reduction ?? 0;
      out.stamina += set.bonus.stamina ?? 0;
    }

    // Never let stacked armour make the player untouchable.
    out.reduction = Math.min(0.6, out.reduction);
    return out;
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
    if (def.type === 'weapon' || def.type === 'armor' || def.type === 'trinket') return this.equip(index);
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

  fromSave(saved: InventorySlot[], equipped: string | null, armor: string | null = null, trinket: string | null = null): void {
    this.slots.fill(null);
    let index = 0;
    for (const entry of saved) {
      if (index >= INVENTORY_SIZE) break;
      if (!this.defs.has(entry.id)) continue; // item removed from the game data
      this.slots[index++] = { id: entry.id, count: Math.max(1, entry.count) };
    }
    this.equipped = equipped && this.defs.has(equipped) ? equipped : null;
    this.armor = armor && this.defs.has(armor) ? armor : null;
    this.trinket = trinket && this.defs.has(trinket) ? trinket : null;
    this.changed();
  }

  reset(): void {
    this.slots.fill(null);
    this.equipped = null;
    this.armor = null;
    this.trinket = null;
    this.changed();
  }

  private changed(): void {
    const snapshot: InventorySlot[] = [];
    for (const slot of this.slots) if (slot) snapshot.push({ id: slot.id, count: slot.count });
    this.bus.emit('inventory:changed', {
      slots: snapshot,
      equipped: this.equipped,
      armor: this.armor,
      trinket: this.trinket,
    });
  }
}
