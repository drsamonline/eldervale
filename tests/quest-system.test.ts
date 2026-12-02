import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeStorage } from './helpers';
import { EventBus } from '../game/src/core/EventBus';
import { QuestSystem, type QuestDef } from '../game/src/systems/QuestSystem';

installFakeStorage();

const QUESTS: QuestDef[] = [
  {
    id: 'q_kill',
    title: 'Kill three',
    description: '',
    giver: 'elder',
    objectives: [{ type: 'kill', targetId: 'goblin', count: 3 }],
    rewards: { xp: 120, items: [{ id: 'iron_sword', count: 1 }] },
  },
  {
    id: 'q_collect',
    title: 'Gather two',
    description: '',
    giver: 'villager_b',
    objectives: [{ type: 'collect', targetId: 'herb', count: 2 }],
    rewards: { xp: 40, items: [] },
  },
  {
    id: 'q_burn',
    title: 'Burn',
    description: '',
    giver: 'villager_c',
    excludes: ['q_spare'],
    objectives: [{ type: 'kill', targetId: 'archer', count: 1 }],
    rewards: { xp: 1, items: [] },
  },
  {
    id: 'q_spare',
    title: 'Spare',
    description: '',
    giver: 'villager_d',
    excludes: ['q_burn'],
    objectives: [{ type: 'kill', targetId: 'hound', count: 1 }],
    rewards: { xp: 1, items: [] },
  },
  {
    id: 'q_talk',
    title: 'Speak',
    description: '',
    giver: 'villager_a',
    objectives: [{ type: 'talk', targetId: 'elder', count: 1 }],
    rewards: { xp: 10, items: [] },
  },
];

function make() {
  const bus = new EventBus();
  const giveXp = vi.fn();
  const giveItem = vi.fn();
  const quests = new QuestSystem(bus, { quests: QUESTS }, { giveXp, giveItem });
  return { bus, quests, giveXp, giveItem };
}

describe('QuestSystem', () => {
  beforeEach(() => localStorage.clear());

  it('starts no quests and offers them per giver', () => {
    const { quests } = make();
    expect(quests.active).toHaveLength(0);
    expect(quests.questForGiver('elder')).toBe('q_kill');
    expect(quests.questForGiver('nobody')).toBeNull();
  });

  it('advances a kill objective only for the matching enemy type', () => {
    const { bus, quests } = make();
    quests.accept('q_kill');
    bus.emit('enemy:killed', { id: 'g1', type: 'hound', xp: 10 });
    expect(quests.active[0]!.progress).toEqual([0]);
    bus.emit('enemy:killed', { id: 'g2', type: 'goblin', xp: 10 });
    expect(quests.active[0]!.progress).toEqual([1]);
  });

  it('completes, pays out once and moves to completed', () => {
    const { bus, quests, giveXp, giveItem } = make();
    quests.accept('q_kill');
    for (let i = 0; i < 5; i++) bus.emit('enemy:killed', { id: `g${i}`, type: 'goblin', xp: 10 });

    expect(quests.isCompleted('q_kill')).toBe(true);
    expect(quests.active).toHaveLength(0);
    expect(giveXp).toHaveBeenCalledTimes(1);
    expect(giveXp).toHaveBeenCalledWith(120);
    expect(giveItem).toHaveBeenCalledWith('iron_sword', 1);
  });

  it('closes the other side of a branching pair', () => {
    const { quests } = make();
    expect(quests.isAvailable('q_burn')).toBe(true);
    expect(quests.isAvailable('q_spare')).toBe(true);

    expect(quests.accept('q_burn')).toBe(true);
    expect(quests.isAvailable('q_spare')).toBe(false);
    expect(quests.accept('q_spare')).toBe(false);
  });

  it('cannot be accepted twice', () => {
    const { quests } = make();
    expect(quests.accept('q_kill')).toBe(true);
    expect(quests.accept('q_kill')).toBe(false);
  });

  it('tracks collect and talk objectives through the bus', () => {
    const { bus, quests } = make();
    quests.accept('q_collect');
    bus.emit('item:collected', { id: 'herb', count: 2 });
    expect(quests.isCompleted('q_collect')).toBe(true);

    quests.accept('q_talk');
    bus.emit('npc:talked', { id: 'villager_c' });
    expect(quests.isActive('q_talk')).toBe(true);
    bus.emit('npc:talked', { id: 'elder' });
    expect(quests.isCompleted('q_talk')).toBe(true);
  });

  it('round-trips progress through save data', () => {
    const { bus, quests } = make();
    quests.accept('q_kill');
    bus.emit('enemy:killed', { id: 'g1', type: 'goblin', xp: 1 });
    const saved = quests.toSave();
    expect(saved.active).toEqual([{ id: 'q_kill', progress: [1] }]);

    const { quests: restored } = make();
    restored.fromSave(saved);
    expect(restored.active[0]!.progress).toEqual([1]);
  });

  it('clamps restored counters so a hand-edited save cannot finish a quest', () => {
    const { quests } = make();
    quests.fromSave({ active: [{ id: 'q_kill', progress: [999] }], completed: [] });
    expect(quests.active[0]!.progress).toEqual([3]);
  });

  it('restores v2-style bare id strings at zero', () => {
    const { quests } = make();
    quests.fromSave({ active: ['q_kill'], completed: [] });
    expect(quests.active[0]!.progress).toEqual([0]);
  });

  it('ignores completed quests in the active list', () => {
    const { quests } = make();
    quests.fromSave({ active: ['q_kill'], completed: ['q_kill'] });
    expect(quests.isActive('q_kill')).toBe(false);
    expect(quests.isCompleted('q_kill')).toBe(true);
  });
});
