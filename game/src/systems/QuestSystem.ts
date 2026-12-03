import type { EventBus } from '../core/EventBus';
import { t } from '../core/i18n';
import type { SaveQuest } from '../core/SaveSystem';

export type ObjectiveType =
  | 'kill'
  | 'collect'
  | 'talk'
  | 'block'
  | 'parry'
  | 'riposte'
  | 'dodge'
  | 'lockon';

export interface QuestObjective {
  type: ObjectiveType;
  targetId: string;
  count: number;
}

export interface QuestRewardItem {
  id: string;
  count: number;
}

export interface QuestDef {
  id: string;
  title: string;
  description: string;
  giver: string;
  /** Quest ids that must be completed before this one is offered. */
  requires?: string[];
  /** Mutually exclusive quests: taking one closes the other for good. */
  excludes?: string[];
  /** One line written into the journal when the quest is completed. */
  journalNote?: string;
  /** Faction that gains standing when this quest completes. */
  faction?: string;
  /** Seconds allowed from accepting; the quest fails when it runs out. */
  timeLimit?: number;
  objectives: QuestObjective[];
  rewards: { xp: number; items: QuestRewardItem[] };
}

export interface QuestsFile {
  quests: QuestDef[];
}

export interface QuestRuntime {
  def: QuestDef;
  progress: number[];
}

export interface QuestDeps {
  giveXp: (amount: number) => void;
  giveItem: (id: string, count: number) => void;
}

/**
 * Data-driven quests.
 *
 * The system never imports enemies or items: it listens on the bus for
 * "enemy:killed", "item:collected" and "npc:talked", advances the matching
 * objective counters, and fires rewards when every objective is satisfied.
 */
export class QuestSystem {
  readonly completed = new Set<string>();
  /** Completed quests in the order they were finished, with the branch taken. */
  readonly journal: Array<{ id: string; at: number; note?: string; skipped?: string[] }> = [];
  /** Quests that ran out of time; they cannot be turned in. */
  readonly failed = new Set<string>();
  /** Standing per faction; completing a faction quest adds one. */
  readonly reputation = new Map<string, number>();
  /** Remaining seconds per timed quest, keyed by quest id. */
  private readonly deadlines = new Map<string, number>();
  /** The one quest the HUD pins and the minimap points at. */
  tracked: string | null = null;
  readonly acknowledged = new Set<string>();

  private readonly defs = new Map<string, QuestDef>();
  private readonly runtime = new Map<string, QuestRuntime>();
  private readonly bus: EventBus;
  private readonly deps: QuestDeps;

  constructor(bus: EventBus, data: QuestsFile, deps: QuestDeps) {
    this.bus = bus;
    this.deps = deps;
    for (const def of data.quests) this.defs.set(def.id, def);

    this.bus.on('enemy:killed', (payload) => this.advance('kill', payload.type, 1));
    this.bus.on('item:collected', (payload) => this.advance('collect', payload.id, payload.count));
    this.bus.on('npc:talked', (payload) => this.advance('talk', payload.id, 1));
    // Objectives that ask the player to use a defensive verb.
    this.bus.on('player:blocked', (payload) =>
      this.advance(payload.parried ? 'parry' : 'block', 'any', 1),
    );
    this.bus.on('player:riposte', () => this.advance('riposte', 'any', 1));
    this.bus.on('player:dodged', () => this.advance('dodge', 'any', 1));
    this.bus.on('player:locked', () => this.advance('lockon', 'any', 1));
  }

  getDef(id: string): QuestDef | undefined {
    return this.defs.get(id);
  }

  get active(): QuestRuntime[] {
    return [...this.runtime.values()];
  }

  isActive(id: string): boolean {
    return this.runtime.has(id);
  }

  isCompleted(id: string): boolean {
    return this.completed.has(id);
  }

  /** True when the quest exists, is not started, not finished, and unlocked. */
  isAvailable(id: string): boolean {
    const def = this.defs.get(id);
    if (!def) return false;
    if (this.runtime.has(id) || this.completed.has(id)) return false;
    if (!(def.requires ?? []).every((req) => this.completed.has(req))) return false;
    // A branching pair: once the other side is taken, this one is gone.
    return !(def.excludes ?? []).some((other) => this.runtime.has(other) || this.completed.has(other));
  }

  /** Human-readable reason a quest is locked, or null when it is open. */
  lockReason(id: string): string | null {
    const def = this.defs.get(id);
    if (!def || !def.requires) return null;
    const missing = def.requires.filter((req) => !this.completed.has(req));
    if (missing.length === 0) return null;
    return missing.map((req) => this.defs.get(req)?.title ?? req).join(', ');
  }

  setTracked(id: string | null): void {
    if (id !== null && !this.runtime.has(id)) return;
    this.tracked = id;
    this.bus.emit('quest:updated', { id: id ?? '' });
  }

  /** The tracked quest's first unfinished objective, or null. */
  trackedObjective(): { questId: string; type: ObjectiveType; targetId: string } | null {
    if (!this.tracked) return null;
    const quest = this.runtime.get(this.tracked);
    if (!quest) return null;
    const index = quest.def.objectives.findIndex((objective, i) => (quest.progress[i] ?? 0) < objective.count);
    if (index < 0) return null;
    const objective = quest.def.objectives[index]!;
    return { questId: quest.def.id, type: objective.type, targetId: objective.targetId };
  }

  accept(id: string): boolean {
    if (!this.isAvailable(id)) return false;
    const def = this.defs.get(id)!;
    this.runtime.set(id, { def, progress: def.objectives.map(() => 0) });
    if (def.timeLimit) this.deadlines.set(id, def.timeLimit);
    if (!this.tracked) this.tracked = id;
    this.bus.emit('quest:accepted', { id, title: def.title });
    this.bus.emit('toast', { text: `Quest accepted: ${def.title}`, kind: 'info' });
    this.bus.emit('quest:updated', { id });
    return true;
  }

  /** Which quest, if any, this NPC currently offers. */
  questForGiver(npcId: string): string | null {
    for (const def of this.defs.values()) {
      if (def.giver === npcId && this.isAvailable(def.id)) return def.id;
    }
    return null;
  }

  /** Which completed-but-unacknowledged quest this NPC is waiting on. */
  turnInForGiver(npcId: string): string | null {
    for (const def of this.defs.values()) {
      if (def.giver === npcId && this.completed.has(def.id) && !this.acknowledged.has(def.id)) return def.id;
    }
    return null;
  }

  acknowledge(id: string): void {
    if (this.completed.has(id)) this.acknowledged.add(id);
  }

  private advance(type: ObjectiveType, targetId: string, amount: number): void {
    for (const quest of this.runtime.values()) {
      let touched = false;
      quest.def.objectives.forEach((objective, index) => {
        if (objective.type !== type || objective.targetId !== targetId) return;
        const before = quest.progress[index] ?? 0;
        if (before >= objective.count) return;
        quest.progress[index] = Math.min(objective.count, before + amount);
        touched = true;
      });
      if (!touched) continue;
      this.bus.emit('quest:updated', { id: quest.def.id });
      this.checkCompletion(quest);
    }
  }

  private checkCompletion(quest: QuestRuntime): void {
    const done = quest.def.objectives.every(
      (objective, index) => (quest.progress[index] ?? 0) >= objective.count,
    );
    if (!done) return;

    this.runtime.delete(quest.def.id);
    this.completed.add(quest.def.id);
    if (quest.def.faction) {
      const next = (this.reputation.get(quest.def.faction) ?? 0) + 1;
      this.reputation.set(quest.def.faction, next);
      this.bus.emit('reputation:changed', { faction: quest.def.faction, value: next });
    }
    this.journal.push({
      id: quest.def.id,
      at: Date.now(),
      note: quest.def.journalNote,
      skipped: this.branchNotes(quest.def.id),
    });
    this.bus.emit('quest:completed', { id: quest.def.id, title: quest.def.title });
    this.bus.emit('toast', { text: t('toast.questComplete', { title: quest.def.title }), kind: 'good' });

    this.deps.giveXp(quest.def.rewards.xp);
    for (const item of quest.def.rewards.items) this.deps.giveItem(item.id, item.count);
  }

  /** Ticks the timers; a quest that runs out is failed and removed. */
  update(dt: number): void {
    if (this.deadlines.size === 0) return;
    for (const [id, remaining] of [...this.deadlines]) {
      const left = remaining - dt;
      if (left <= 0) {
        this.deadlines.delete(id);
        this.failQuest(id);
        continue;
      }
      this.deadlines.set(id, left);
    }
  }

  /** Seconds left on a timed quest, or null when it has no limit. */
  timeLeft(id: string): number | null {
    const left = this.deadlines.get(id);
    return left === undefined ? null : Math.max(0, left);
  }

  private failQuest(id: string): void {
    const quest = this.runtime.get(id);
    if (!quest) return;
    this.runtime.delete(id);
    this.failed.add(id);
    if (this.tracked === id) this.tracked = null;
    this.bus.emit('quest:failed', { id, title: quest.def.title });
    this.bus.emit('toast', { text: `Failed: ${quest.def.title}`, kind: 'bad' });
  }

  /** Standing with a faction, 0 when untouched. */
  standing(faction: string): number {
    return this.reputation.get(faction) ?? 0;
  }

  progressText(quest: QuestRuntime): string {
    return quest.def.objectives
      .map((objective, index) => {
        const have = Math.min(objective.count, quest.progress[index] ?? 0);
        const verb =
          objective.type === 'kill' ? 'Slay' : objective.type === 'collect' ? 'Gather' : 'Speak to';
        return `${verb} ${prettify(objective.targetId)} ${have}/${objective.count}`;
      })
      .join(' · ');
  }

  /** Branch lines for the journal: which of a quest's alternatives went untaken. */
  private branchNotes(id: string): string[] {
    const def = this.defs.get(id);
    if (!def?.excludes?.length) return [];
    return def.excludes
      .filter((other) => !this.completed.has(other) && !this.runtime.has(other))
      .map((other) => this.defs.get(other)?.title ?? other);
  }

  toSave(): {
    active: SaveQuest[];
    completed: string[];
    tracked?: string | null;
    journal?: Array<{ id: string; at: number }>;
    reputation?: Array<[string, number]>;
  } {
    const active: SaveQuest[] = [];
    for (const quest of this.runtime.values()) {
      active.push({ id: quest.def.id, progress: [...quest.progress] });
    }
    return {
      active,
      completed: [...this.completed],
      tracked: this.tracked,
      journal: this.journal.map((entry) => ({ id: entry.id, at: entry.at })),
      reputation: [...this.reputation.entries()],
    };
  }

  /** Accepts v3 `{id, progress}` entries; a bare id string restores at zero. */
  fromSave(data: {
    active: Array<SaveQuest | string>;
    completed: string[];
    tracked?: string | null;
  }): void {
    this.runtime.clear();
    this.completed.clear();
    this.acknowledged.clear();
    this.tracked = null;
    for (const id of data.completed) if (this.defs.has(id)) this.completed.add(id);
    for (const entry of data.active) {
      const id = typeof entry === 'string' ? entry : entry.id;
      const saved = typeof entry === 'string' ? [] : entry.progress;
      const def = this.defs.get(id);
      if (!def || this.completed.has(id)) continue;
      // Clamp every counter to its objective so a hand-edited save cannot
      // complete a quest by claiming 999 kills.
      const progress = def.objectives.map((objective, index) =>
        Math.min(objective.count, Math.max(0, Math.floor(saved[index] ?? 0))),
      );
      this.runtime.set(id, { def, progress });
    }
    // Rebuild the journal from the save, oldest first, filling in the notes.
    this.journal.length = 0;
    const saved = (data as { journal?: Array<{ id: string; at: number }> }).journal ?? [];
    const ordered = [...saved].sort((a, b) => a.at - b.at);
    for (const entry of ordered) {
      const def = this.defs.get(entry.id);
      if (!def) continue;
      this.journal.push({ id: entry.id, at: entry.at, note: def.journalNote });
    }
    this.reputation.clear();
    for (const [faction, value] of (data as { reputation?: Array<[string, number]> }).reputation ?? []) {
      if (typeof faction === 'string' && Number.isFinite(value)) this.reputation.set(faction, value);
    }
    if (data.tracked && this.runtime.has(data.tracked)) this.tracked = data.tracked;
    else this.tracked = this.runtime.keys().next().value ?? null;
  }

  reset(): void {
    this.runtime.clear();
    this.completed.clear();
    this.acknowledged.clear();
    this.tracked = null;
  }
}

function prettify(id: string): string {
  return id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
