import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeStorage } from './helpers';
import { EventBus } from '../game/src/core/EventBus';
import { InventorySystem } from '../game/src/systems/InventorySystem';

installFakeStorage();

const ITEMS = {
  items: [
    // The real Trophy Kit pair, so the test exercises the shipped set table.
    { id: 'leather_vest', name: 'Vest', type: 'armor' as const, stack: 1, icon: 'V', desc: '', set: 'trophy', stats: { hp: 15, reduction: 0.12 } },
    { id: 'tooth_charm', name: 'Charm', type: 'trinket' as const, stack: 1, icon: 'C', desc: '', set: 'trophy', stats: { damage: 3 } },
    { id: 'rusty_sword', name: 'Rusty Sword', type: 'weapon' as const, damage: 12, stack: 1, icon: 'SW', desc: '' },
    { id: 'iron_sword', name: 'Iron Sword', type: 'weapon' as const, damage: 20, stack: 1, icon: 'IS', desc: '' },
    { id: 'health_potion', name: 'Potion', type: 'consumable' as const, heal: 40, stack: 10, icon: 'HP', desc: '' },
    { id: 'herb', name: 'Herb', type: 'material' as const, stack: 20, icon: 'MP', desc: '' },
  ],
};

function make() {
  const bus = new EventBus();
  const healed = vi.fn();
  const inventory = new InventorySystem(bus, ITEMS, healed);
  return { bus, inventory, healed };
}

describe('InventorySystem', () => {
  beforeEach(() => localStorage.clear());

  it('auto-equips the first weapon it sees', () => {
    const { inventory } = make();
    inventory.add('rusty_sword', 1);
    expect(inventory.equipped).toBe('rusty_sword');
  });

  it('stacks up to the item cap and spills into a new slot', () => {
    const { inventory } = make();
    inventory.add('health_potion', 12);
    expect(inventory.slots[0]).toEqual({ id: 'health_potion', count: 10 });
    expect(inventory.slots[1]).toEqual({ id: 'health_potion', count: 2 });
    expect(inventory.countOf('health_potion')).toBe(12);
  });

  it('stops at 20 slots instead of overrunning', () => {
    const { inventory } = make();
    const added = inventory.add('rusty_sword', 25);
    expect(added).toBe(20);
    expect(inventory.slots.filter(Boolean)).toHaveLength(20);
  });

  it('removes from the back and clears empty slots', () => {
    const { inventory } = make();
    inventory.add('health_potion', 3);
    expect(inventory.remove('health_potion', 2)).toBe(2);
    expect(inventory.countOf('health_potion')).toBe(1);
    inventory.remove('health_potion', 5);
    expect(inventory.countOf('health_potion')).toBe(0);
    expect(inventory.slots[0]).toBeNull();
  });

  it('uses a potion, heals and consumes one', () => {
    const { inventory, healed } = make();
    inventory.add('health_potion', 2);
    const index = inventory.slots.findIndex((s) => s?.id === 'health_potion');
    expect(inventory.use(index)).toBe(true);
    expect(healed).toHaveBeenCalledWith(40);
    expect(inventory.countOf('health_potion')).toBe(1);
  });

  it('refuses to use a material and equips a weapon instead', () => {
    const { inventory } = make();
    inventory.add('herb', 1);
    inventory.add('rusty_sword', 1);
    inventory.add('iron_sword', 1);
    const herbIndex = inventory.slots.findIndex((s) => s?.id === 'herb');
    expect(inventory.use(herbIndex)).toBe(false);

    const ironIndex = inventory.slots.findIndex((s) => s?.id === 'iron_sword');
    expect(inventory.use(ironIndex)).toBe(true);
    expect(inventory.equipped).toBe('iron_sword');
  });

  it('round-trips through save data and drops unknown ids', () => {
    const { inventory } = make();
    inventory.add('herb', 4);
    inventory.add('rusty_sword', 1);
    const saved = inventory.toSave();

    const { inventory: restored } = make();
    restored.fromSave([...saved, { id: 'deleted_item', count: 1 }], 'rusty_sword');
    expect(restored.countOf('herb')).toBe(4);
    expect(restored.equipped).toBe('rusty_sword');
    expect(restored.slots.filter(Boolean)).toHaveLength(2);
  });

  it('emits inventory:changed with a snapshot', () => {
    const { bus, inventory } = make();
    const seen: number[] = [];
    bus.on('inventory:changed', (p) => seen.push(p.slots.length));
    inventory.add('herb', 1);
    inventory.remove('herb', 1);
    expect(seen).toEqual([1, 0]);
  });

  it('adds the set bonus only once every piece is worn', () => {
    const { inventory } = make();
    // Rolls are random at drop time; pin them so the assertion is about the set.
    inventory.add('leather_vest', 1, 1);
    inventory.add('tooth_charm', 1, 1);
    const vestIndex = inventory.slots.findIndex((s) => s?.id === 'leather_vest');
    const charmIndex = inventory.slots.findIndex((s) => s?.id === 'tooth_charm');

    inventory.use(vestIndex);
    const partial = inventory.bonuses();
    expect(partial.damage).toBe(0);

    inventory.use(charmIndex);
    const complete = inventory.bonuses();
    // Charm's own +3 plus the Trophy Kit's +4 damage.
    expect(complete.damage).toBe(7);
    expect(complete.maxHp).toBe(15);
  });

  it('rolls a stat multiplier from the rarity tier on a real drop', () => {
    const { inventory } = make();
    inventory.add('tooth_charm', 1); // uncommon: 0.95 - 1.15
    const slot = inventory.slots.find((s) => s?.id === 'tooth_charm');
    expect(slot?.roll).toBeDefined();
    expect(slot!.roll!).toBeGreaterThanOrEqual(0.94);
    expect(slot!.roll!).toBeLessThanOrEqual(1.16);
  });

  it('reports zero for an unknown item instead of adding it', () => {
    const { inventory } = make();
    expect(inventory.add('nope', 1)).toBe(0);
  });
});
