import type { EventBus } from '../core/EventBus';

export type SkillEffectKind =
  | 'damage'
  | 'heavyDamage'
  | 'staminaMax'
  | 'reduction'
  | 'parryWindow'
  | 'moveSpeed'
  | 'staminaRegen'
  | 'dodgeCooldown';

export interface SkillEffect {
  kind: SkillEffectKind;
  value: number;
}

export interface SkillNode {
  id: string;
  branch: string;
  tier: number;
  name: string;
  desc: string;
  requires?: string;
  effects: SkillEffect[];
}

export interface SkillBranch {
  id: string;
  name: string;
  colour: string;
}

export interface SkillsFile {
  branches: SkillBranch[];
  nodes: SkillNode[];
}

/** Everything the player needs to know, summed across unlocked nodes. */
export interface SkillModifiers {
  damage: number;
  heavyDamage: number;
  staminaMax: number;
  reduction: number;
  parryWindow: number;
  moveSpeed: number;
  staminaRegen: number;
  dodgeCooldown: number;
}

export const EMPTY_MODIFIERS: SkillModifiers = {
  damage: 0,
  heavyDamage: 0,
  staminaMax: 0,
  reduction: 0,
  parryWindow: 0,
  moveSpeed: 0,
  staminaRegen: 0,
  dodgeCooldown: 0,
};

/**
 * Three-branch skill tree.
 *
 * One point per level, spent on a node whose prerequisite is already unlocked.
 * The tree never touches the player directly — it publishes summed modifiers and
 * the player applies them next to its equipment bonuses.
 */
export class SkillSystem {
  readonly unlocked = new Set<string>();
  points = 1;

  private readonly nodes = new Map<string, SkillNode>();
  private readonly branches: SkillBranch[];
  private readonly bus: EventBus;

  constructor(bus: EventBus, data: SkillsFile) {
    this.bus = bus;
    this.branches = data.branches;
    for (const node of data.nodes) this.nodes.set(node.id, node);
    bus.on('level:up', () => this.grantPoint(1));
  }

  get allBranches(): SkillBranch[] {
    return this.branches;
  }

  nodesFor(branch: string): SkillNode[] {
    return [...this.nodes.values()]
      .filter((node) => node.branch === branch)
      .sort((a, b) => a.tier - b.tier);
  }

  getNode(id: string): SkillNode | undefined {
    return this.nodes.get(id);
  }

  isUnlocked(id: string): boolean {
    return this.unlocked.has(id);
  }

  /** Unlocked, affordable and prerequisite met. */
  canUnlock(id: string): boolean {
    const node = this.nodes.get(id);
    if (!node) return false;
    if (this.unlocked.has(id)) return false;
    if (this.points < 1) return false;
    return !node.requires || this.unlocked.has(node.requires);
  }

  unlock(id: string): boolean {
    if (!this.canUnlock(id)) return false;
    this.unlocked.add(id);
    this.points -= 1;
    const node = this.nodes.get(id)!;
    this.bus.emit('toast', { text: `Skill: ${node.name}`, kind: 'good' });
    this.bus.emit('skills:changed', { points: this.points });
    return true;
  }

  grantPoint(amount = 1): void {
    this.points += amount;
    this.bus.emit('skills:changed', { points: this.points });
  }

  modifiers(): SkillModifiers {
    const out: SkillModifiers = { ...EMPTY_MODIFIERS };
    for (const id of this.unlocked) {
      const node = this.nodes.get(id);
      if (!node) continue;
      for (const effect of node.effects) out[effect.kind] += effect.value;
    }
    return out;
  }

  toSave(): { points: number; unlocked: string[] } {
    return { points: this.points, unlocked: [...this.unlocked] };
  }

  fromSave(data: { points?: number; unlocked?: string[] }): void {
    this.unlocked.clear();
    this.points = Math.max(0, Math.floor(data.points ?? 0));
    for (const id of data.unlocked ?? []) {
      if (this.nodes.has(id)) this.unlocked.add(id);
    }
    this.bus.emit('skills:changed', { points: this.points });
  }

  /** Refunds every spent point. Free in this build — there is no gold yet. */
  respec(): number {
    const refunded = this.unlocked.size;
    this.points += refunded;
    this.unlocked.clear();
    this.bus.emit('skills:changed', { points: this.points });
    return refunded;
  }

  get spent(): number {
    return this.unlocked.size;
  }

  reset(): void {
    this.unlocked.clear();
    this.points = 1;
    this.bus.emit('skills:changed', { points: this.points });
  }
}
