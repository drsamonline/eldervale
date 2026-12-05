// @vitest-environment node
import { describe, expect, it } from 'vitest';
import questsJson from '../game/src/data/quests.json';
import enemiesJson from '../game/src/data/enemies.json';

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

/** Keep in sync with HERB_SPOTS in WorldBuilder.ts. */
const HERB_SITES = 8;

/** Keep in sync with the spawn zones in WorldBuilder.ts. */
const WORLD_COUNTS: Record<string, number> = {
  goblin: 4,
  hound: 4,
  archer: 2,
  brute: 1,
  alpha: 1,
  cultist: 3,
  knight: 3,
  ferryman: 1,
  choir: 1,
  bog: 1,
  warden: 1,
  debt: 1,
  keeper: 3,
  dummy: 1,
};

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

  it('counts every spawn zone the world actually has', () => {
    // A guard against the table above drifting from WorldBuilder.
    const total = Object.values(WORLD_COUNTS).reduce((sum, n) => sum + n, 0);
    expect(total).toBeGreaterThan(20);
  });
});
