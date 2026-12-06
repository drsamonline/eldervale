import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeStorage } from './helpers';
import { SaveSystem, SAVE_VERSION, slotKey } from '../game/src/core/SaveSystem';

installFakeStorage();

const v3 = (over: Record<string, unknown> = {}) => ({
  version: 3,
  timestamp: 1700000000000,
  player: {
    pos: [1, 2, 3],
    hp: 77,
    stamina: 55,
    level: 4,
    xp: 30,
    inventory: [{ id: 'rusty_sword', count: 1 }],
    equipped: 'rusty_sword',
  },
  quests: { active: [{ id: 'q_goblins', progress: [2] }], completed: ['q_word'] },
  world: { timeOfDay: 0.4, enemiesKilled: ['goblin_0'], herbsCollected: ['herb_1'] },
  settings: { volume: 0.5, sensitivity: 1, invertY: false, quality: 'medium', bindings: {} },
  ...over,
});

describe('SaveSystem.migrate', () => {
  beforeEach(() => localStorage.clear());

  it('upgrades a v1 save to v3 with defaults', () => {
    const out = SaveSystem.migrate({
      version: 1,
      timestamp: 1,
      player: { pos: [5, 1, 5], hp: 60, level: 2, xp: 12, inventory: [{ id: 'herb', count: 3 }], equipped: null },
      quests: { active: ['q_herbs'], completed: [] },
      timeOfDay: 0.25,
    });
    expect(out).not.toBeNull();
    expect(out!.version).toBe(SAVE_VERSION);
    expect(out!.player.stamina).toBe(100);
    expect(out!.player.hp).toBe(60);
    expect(out!.quests.active).toEqual([{ id: 'q_herbs', progress: [] }]);
    expect(out!.world.timeOfDay).toBe(0.25);
    expect(out!.settings.quality).toBe('medium');
  });

  it('upgrades a v2 save and keeps quests, dropping their counters', () => {
    const out = SaveSystem.migrate({
      version: 2,
      timestamp: 2,
      player: { pos: [0, 0, 0], hp: 80, stamina: 90, level: 3, xp: 5, inventory: [], equipped: null },
      quests: { active: ['q_goblins'], completed: ['q_word'] },
      world: { timeOfDay: 0.5, enemiesKilled: ['goblin_2'], herbsCollected: [] },
      settings: { volume: 0.3, sensitivity: 1.5, invertY: true, quality: 'high', bindings: { jump: ['KeyZ'] } },
    });
    expect(out!.quests.active).toEqual([{ id: 'q_goblins', progress: [] }]);
    expect(out!.quests.completed).toEqual(['q_word']);
    expect(out!.world.enemiesKilled).toEqual(['goblin_2']);
    expect(out!.settings.quality).toBe('high');
    expect(out!.settings.bindings.jump).toEqual(['KeyZ']);
  });

  it('keeps a v3 save intact', () => {
    const out = SaveSystem.migrate(v3());
    expect(out!.quests.active).toEqual([{ id: 'q_goblins', progress: [2] }]);
    expect(out!.player.hp).toBe(77);
  });

  it('returns null for junk instead of throwing', () => {
    expect(SaveSystem.migrate(null)).toBeNull();
    expect(SaveSystem.migrate('nope')).toBeNull();
    expect(SaveSystem.migrate({ version: 99 })).toBeNull();
    expect(SaveSystem.migrate({ version: 3 })).toBeNull();
  });

  it('clamps nonsense numbers rather than trusting them', () => {
    const out = SaveSystem.migrate(
      v3({ player: { pos: ['x', 1, 2], hp: -5, level: 0, xp: NaN, inventory: [{ id: 7 }], equipped: 3 } }),
    );
    expect(out!.player.pos).toEqual([0, 0, 0]);
    expect(out!.player.level).toBe(1);
    expect(out!.player.xp).toBe(0);
    expect(out!.player.inventory).toEqual([]);
    expect(out!.player.equipped).toBeNull();
  });
});

describe('SaveSystem slots', () => {
  beforeEach(() => localStorage.clear());

  it('keeps slot 1 on the legacy key', () => {
    expect(slotKey(1)).toBe('eldervale.save');
    expect(slotKey(2)).toBe('eldervale.save.slot2');
    expect(slotKey(9)).toBe('eldervale.save.slot3');
  });

  it('writes, reads and summarises a slot', () => {
    expect(SaveSystem.hasSlot(2)).toBe(false);
    expect(SaveSystem.summary(2).empty).toBe(true);

    SaveSystem.writeSlot(2, v3() as never);
    const summary = SaveSystem.summary(2);
    expect(summary.empty).toBe(false);
    expect(summary.level).toBe(4);
    expect(summary.hp).toBe(77);
    expect(summary.quests).toBe(1);

    const loaded = SaveSystem.readSlot(2);
    expect(loaded!.player.hp).toBe(77);
    expect(loaded!.quests.active[0]!.progress).toEqual([2]);
  });

  it('reports the newest slot and clears one', () => {
    SaveSystem.writeSlot(1, v3() as never);
    localStorage.setItem(slotKey(3), JSON.stringify({ ...v3(), timestamp: Date.now() + 5000 }));
    expect(SaveSystem.latestSlot()).toBe(3);
    expect(SaveSystem.hasSave()).toBe(true);

    SaveSystem.clearSlot(3);
    expect(SaveSystem.hasSlot(3)).toBe(false);
    expect(SaveSystem.latestSlot()).toBe(1);
  });

  it('round-trips the fields added after v3: gold, stash, hints, standing', () => {
    const save = v3() as Record<string, unknown>;
    (save.player as Record<string, unknown>).gold = 137;
    (save as Record<string, unknown>).stash = [{ id: 'herb', count: 4 }];
    (save as Record<string, unknown>).hints = ['attack', 'dodge'];
    ((save.quests as Record<string, unknown>).reputation) = [['village', 3]];

    SaveSystem.writeSlot(1, save as never);
    const read = SaveSystem.readSlot(1)!;
    expect(read.player.gold).toBe(137);
    expect(read.stash?.[0]).toEqual({ id: 'herb', count: 4 });
    expect(read.hints).toEqual(['attack', 'dodge']);
    expect(read.quests.reputation).toEqual([['village', 3]]);
  });

  it('defaults the newer fields when an older save omits them', () => {
    // A v3 save from before gold, stash, hints or standing existed.
    const legacy = v3() as Record<string, unknown>;
    delete (legacy.player as Record<string, unknown>).gold;
    delete (legacy as Record<string, unknown>).stash;
    delete (legacy as Record<string, unknown>).hints;
    SaveSystem.writeSlot(2, legacy as never);

    const read = SaveSystem.readSlot(2)!;
    expect(read.player.gold).toBe(0);
    expect(read.stash).toEqual([]);
    expect(read.hints).toEqual([]);
    expect(read.quests.reputation).toEqual([]);
  });

  it('carries the run seed, so a load rebuilds the same layout', () => {
    const save = v3() as Record<string, unknown>;
    (save.world as Record<string, unknown>).seed = 'zeta';
    SaveSystem.writeSlot(2, save as never);
    expect(SaveSystem.readSlot(2)!.world.seed).toBe('zeta');
  });

  it('leaves the seed undefined for a save written before seeding', () => {
    // The field is additive: an older save must still load, with no seed.
    const legacy = v3() as Record<string, unknown>;
    delete (legacy.world as Record<string, unknown>).seed;
    SaveSystem.writeSlot(2, legacy as never);
    expect(SaveSystem.readSlot(2)!.world.seed).toBeUndefined();
  });

  it('recovers the previous save when a slot is corrupt', () => {
    // A good save, then a second one so a backup exists, then corruption.
    const first = v3() as Record<string, unknown>;
    (first.player as Record<string, unknown>).hp = 91;
    SaveSystem.writeSlot(3, first as never);

    const second = v3() as Record<string, unknown>;
    (second.player as Record<string, unknown>).hp = 42;
    SaveSystem.writeSlot(3, second as never);

    expect(SaveSystem.readSlot(3)!.player.hp).toBe(42);

    // Simulate a write that died halfway: the primary is now garbage.
    localStorage.setItem('eldervale.save.slot3', '{"player":{"hp":');
    const recovered = SaveSystem.readSlot(3);
    expect(recovered).not.toBeNull();
    expect(recovered!.player.hp).toBe(91);
  });

  it('returns null when both the slot and its backup are unreadable', () => {
    // Slots clamp to 1..3, so 2 is the second real slot.
    SaveSystem.writeSlot(2, v3() as never);
    localStorage.setItem(slotKey(2), 'not json');
    localStorage.setItem(`${slotKey(2)}.bak`, 'also not json');
    expect(SaveSystem.readSlot(2)).toBeNull();
  });

  it('exports a slot as JSON that can be imported back', () => {
    SaveSystem.writeSlot(2, v3() as never);
    const json = SaveSystem.exportSlot(2);
    expect(json).toBeTruthy();
    expect(JSON.parse(json!).version).toBe(SAVE_VERSION);

    localStorage.clear();
    expect(SaveSystem.hasSlot(2)).toBe(false);
    expect(SaveSystem.importToSlot(2, json!)).toBe(true);
    expect(SaveSystem.readSlot(2)!.player.hp).toBe(77);
  });

  it('migrates an old file on import', () => {
    const v1 = JSON.stringify({
      version: 1,
      timestamp: 1,
      player: { pos: [1, 2, 3], hp: 42, level: 3, xp: 0, inventory: [], equipped: null },
      quests: { active: ['q_goblin'], completed: [] },
      timeOfDay: 0.5,
    });
    expect(SaveSystem.importToSlot(3, v1)).toBe(true);
    const loaded = SaveSystem.readSlot(3)!;
    expect(loaded.version).toBe(SAVE_VERSION);
    expect(loaded.player.hp).toBe(42);
    expect(loaded.quests.active[0]).toEqual({ id: 'q_goblin', progress: [] });
  });

  it('refuses junk on import', () => {
    expect(SaveSystem.importToSlot(1, 'not json')).toBe(false);
    expect(SaveSystem.importToSlot(1, '{"version":9}')).toBe(false);
    expect(SaveSystem.hasSlot(1)).toBe(false);
  });

  it('flags a corrupt slot as unreadable and returns null', () => {
    localStorage.setItem(slotKey(2), '{not json');
    expect(SaveSystem.readSlot(2)).toBeNull();
    expect(SaveSystem.lastLoadFailed).toBe(true);
  });
});
