// @vitest-environment node
import { describe, expect, it } from 'vitest';
import questsJson from '../game/src/data/quests.json';
import enemiesJson from '../game/src/data/enemies.json';
import spawnsJson from '../game/src/data/spawns.json';
import worldJson from '../game/src/data/world.json';

/**
 * A quest you cannot finish is worse than no quest.
 *
 * Two shipped that way: A Salve for the Burn asked for six moonpetal when the
 * map grew five, and Lamps Along the Bank asked for three cultists when the map
 * spawned two. Neither failed a type check, a unit test or the E2E — the game
 * simply had quests that could never complete.
 *
 * These tests compare what the quests ask for against what the world contains.
 * They read the data rather than importing the builders, so they stay fast and
 * need no WebGL.
 */

interface Quest {
  id: string;
  objectives: Array<{ type: string; targetId: string; count: number }>;
}

const quests = (questsJson as { quests: Quest[] }).quests;

/** Read from the same file the world builder reads, not kept by hand. */
const HERB_SITES = (worldJson as { herbs: unknown[] }).herbs.length;

/**
 * Counts read from the spawn data, not kept by hand.
 *
 * The hand-kept version of this table drifted once already — a change to an
 * enemy's type left a quest targeting something the world no longer spawned, and
 * the table said otherwise. Reading the same file the builder reads removes the
 * class of bug rather than this instance of it.
 */
const spawns = spawnsJson as {
  zones: Array<{ type: string; count: number }>;
  bosses: Array<{ type: string }>;
};

const WORLD_COUNTS: Record<string, number> = (() => {
  const counts: Record<string, number> = {};
  for (const zone of spawns.zones) {
    counts[zone.type] = (counts[zone.type] ?? 0) + zone.count;
  }
  for (const boss of spawns.bosses) {
    counts[boss.type] = (counts[boss.type] ?? 0) + 1;
  }
  // The barrow adds two seeded keepers beside its boss.
  counts.keeper = (counts.keeper ?? 0) + 2;
  return counts;
})();

describe('every quest can be finished', () => {
  it('never asks for more moonpetal than the map grows', () => {
    const worst = Math.max(
      ...quests
        .flatMap((q) => q.objectives)
        .filter((o) => o.type === 'collect' && o.targetId === 'herb')
        .map((o) => o.count),
      0,
    );
    expect(worst).toBeLessThanOrEqual(HERB_SITES);
  });

  it('never asks for more of an enemy than the map spawns', () => {
    const short: string[] = [];
    for (const quest of quests) {
      for (const objective of quest.objectives) {
        if (objective.type !== 'kill') continue;
        const available = WORLD_COUNTS[objective.targetId] ?? 0;
        if (available < objective.count) {
          short.push(`${quest.id} needs ${objective.count} ${objective.targetId}, world has ${available}`);
        }
      }
    }
    expect(short).toEqual([]);
  });

  it('only targets enemies that exist', () => {
    const known = new Set(Object.keys(enemiesJson as Record<string, unknown>));
    const unknown: string[] = [];
    for (const quest of quests) {
      for (const objective of quest.objectives) {
        if (objective.type === 'kill' && !known.has(objective.targetId)) {
          unknown.push(`${quest.id} -> ${objective.targetId}`);
        }
      }
    }
    expect(unknown).toEqual([]);
  });

  it('places every NPC a quest can ask you to talk to', () => {
    // A talk objective pointing at someone who is not in the world is the same
    // class of bug as a kill objective with no target.
    const placed = new Set((worldJson as { npcs: Array<{ id: string }> }).npcs.map((n) => n.id));
    const missing: string[] = [];
    for (const quest of quests) {
      for (const objective of quest.objectives) {
        if (objective.type === 'talk' && !placed.has(objective.targetId)) {
          missing.push(`${quest.id} -> ${objective.targetId}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('counts every spawn zone the world actually has', () => {
    const total = Object.values(WORLD_COUNTS).reduce((sum, n) => sum + n, 0);
    expect(total).toBeGreaterThan(20);
  });

  it('spawns only enemies that exist in the enemy data', () => {
    const known = new Set(Object.keys(enemiesJson as Record<string, unknown>));
    const unknown = [
      ...spawns.zones.map((z) => z.type),
      ...spawns.bosses.map((b) => b.type),
    ].filter((type) => !known.has(type));
    expect(unknown).toEqual([]);
  });
});
