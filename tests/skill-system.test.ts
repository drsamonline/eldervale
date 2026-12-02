import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '../game/src/core/EventBus';
import { SkillSystem, type SkillsFile } from '../game/src/systems/SkillSystem';

const DATA: SkillsFile = {
  branches: [
    { id: 'blade', name: 'Blade', colour: '#f00' },
    { id: 'guard', name: 'Guard', colour: '#0ff' },
  ],
  nodes: [
    { id: 'blade_1', branch: 'blade', tier: 1, name: 'Honed', desc: '', effects: [{ kind: 'damage', value: 0.1 }] },
    {
      id: 'blade_2',
      branch: 'blade',
      tier: 2,
      name: 'Follow',
      desc: '',
      requires: 'blade_1',
      effects: [{ kind: 'damage', value: 0.15 }],
    },
    { id: 'guard_1', branch: 'guard', tier: 1, name: 'Lungs', desc: '', effects: [{ kind: 'staminaMax', value: 20 }] },
    {
      id: 'guard_2',
      branch: 'guard',
      tier: 2,
      name: 'Braced',
      desc: '',
      requires: 'guard_1',
      effects: [
        { kind: 'reduction', value: 0.15 },
        { kind: 'parryWindow', value: 0.15 },
      ],
    },
  ],
};

function make() {
  const bus = new EventBus();
  const skills = new SkillSystem(bus, DATA);
  return { bus, skills };
}

describe('SkillSystem', () => {
  it('starts with one point and no nodes', () => {
    const { skills } = make();
    expect(skills.points).toBe(1);
    expect(skills.unlocked.size).toBe(0);
    expect(skills.modifiers().damage).toBe(0);
  });

  it('spends a point and sums the effects', () => {
    const { skills } = make();
    expect(skills.unlock('blade_1')).toBe(true);
    expect(skills.points).toBe(0);
    expect(skills.modifiers().damage).toBeCloseTo(0.1);
  });

  it('refuses a node whose prerequisite is missing', () => {
    const { skills } = make();
    skills.points = 5;
    expect(skills.canUnlock('blade_2')).toBe(false);
    expect(skills.unlock('blade_2')).toBe(false);
    skills.unlock('blade_1');
    expect(skills.canUnlock('blade_2')).toBe(true);
  });

  it('refuses to spend when out of points', () => {
    const { skills } = make();
    skills.unlock('blade_1');
    expect(skills.canUnlock('guard_1')).toBe(false);
    expect(skills.unlock('guard_1')).toBe(false);
  });

  it('never unlocks the same node twice', () => {
    const { skills } = make();
    skills.points = 3;
    expect(skills.unlock('blade_1')).toBe(true);
    expect(skills.unlock('blade_1')).toBe(false);
    expect(skills.points).toBe(2);
  });

  it('grants a point on level up', () => {
    const { bus, skills } = make();
    bus.emit('level:up', { level: 2 });
    expect(skills.points).toBe(2);
  });

  it('round-trips through save data and drops unknown ids', () => {
    const { skills } = make();
    skills.points = 4;
    skills.unlock('guard_1');
    const saved = skills.toSave();

    const { skills: restored } = make();
    restored.fromSave({ points: saved.points, unlocked: [...saved.unlocked, 'ghost_node'] });
    expect(restored.isUnlocked('guard_1')).toBe(true);
    expect(restored.isUnlocked('ghost_node')).toBe(false);
    expect(restored.points).toBe(saved.points);
  });

  it('emits skills:changed so the player can re-apply modifiers', () => {
    const { bus, skills } = make();
    const seen = vi.fn();
    bus.on('skills:changed', seen);
    skills.unlock('guard_1');
    expect(seen).toHaveBeenCalled();
    expect(skills.modifiers().staminaMax).toBe(20);
  });
});
