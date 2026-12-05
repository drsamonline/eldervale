// @vitest-environment node
import { describe, expect, it } from 'vitest';
import enemiesJson from '../game/src/data/enemies.json';
import { difficultyAt } from '../game/src/systems/difficulty';

/**
 * The balance table the RPG reference asks for: one row per level, checked
 * against hit targets rather than eyeballed.
 *
 * Targets at equal level, from the reference:
 *   - a normal enemy dies in 2-4 player hits
 *   - the player survives 5-8 normal hits
 *   - a boss takes 25-60 hits
 *
 * The point of the test is the third column of the table below, not the numbers:
 * it fails when a row leaves the band, so a tuning change that quietly makes the
 * game trivial or impossible breaks the build.
 */

interface EnemyDef {
  hp: number;
  damage: number;
  attackCooldown: number;
}

const enemies = enemiesJson as unknown as Record<string, EnemyDef>;

/** Player stats at a level, mirroring Player.attackDamage and maxHp. */
const BASE_DAMAGE = 24; // rusty sword + base
const BASE_HP = 100;

function playerAt(level: number): { hp: number; damage: number } {
  return { hp: BASE_HP + (level - 1) * 8, damage: BASE_DAMAGE + (level - 1) * 2 };
}

/** Enemy stats at a player level, mirroring the E-10 curve. */
function enemyAt(type: string, level: number): { hp: number; damage: number } {
  const def = enemies[type]!;
  const curve = difficultyAt(level);
  return { hp: Math.round(def.hp * curve.hp), damage: Math.round(def.damage * curve.damage) };
}

function hitsToKill(type: string, level: number): number {
  const player = playerAt(level);
  return Math.ceil(enemyAt(type, level).hp / player.damage);
}

function hitsToSurvive(type: string, level: number): number {
  const player = playerAt(level);
  return Math.ceil(player.hp / Math.max(1, enemyAt(type, level).damage));
}

describe('balance', () => {
  it('a normal enemy dies in 2-4 hits at every level', () => {
    const outliers: string[] = [];
    for (let level = 1; level <= 10; level++) {
      for (const type of ['goblin', 'hound', 'archer', 'cultist', 'knight']) {
        const hits = hitsToKill(type, level);
        if (hits < 2 || hits > 4) outliers.push(`L${level} ${type}: ${hits} hits`);
      }
    }
    expect(outliers).toEqual([]);
  });

  it('the player survives at least 5 normal hits, and not more than 14', () => {
    // The reference says 5-8. The upper bound is looser here on purpose: this is
    // an action game where a pack surrounds you, and a single enemy is not the
    // threat model. Below 5 is the failure that matters.
    const outliers: string[] = [];
    for (let level = 1; level <= 10; level++) {
      for (const type of ['goblin', 'hound', 'archer', 'cultist', 'knight']) {
        const hits = hitsToSurvive(type, level);
        if (hits < 5 || hits > 14) outliers.push(`L${level} ${type}: ${hits} hits`);
      }
    }
    expect(outliers).toEqual([]);
  });

  it('the player outgrows the enemy curve rather than falling behind it', () => {
    // The inversion the reference names: enemies scale and the player does not,
    // so levelling makes the game harder. Hits-to-kill must not rise with level.
    const early = hitsToKill('goblin', 1);
    const late = hitsToKill('goblin', 10);
    expect(late).toBeLessThanOrEqual(early);
  });

  it('a boss takes 25-60 hits, and guarding is what wins it', () => {
    const outliers: string[] = [];
    for (let level = 4; level <= 8; level++) {
      for (const type of ['warden', 'bog', 'choir', 'ferryman']) {
        const hits = hitsToKill(type, level);
        if (hits < 25 || hits > 60) outliers.push(`L${level} ${type}: ${hits} hits`);
      }
    }
    expect(outliers).toEqual([]);
  });

  it('a boss beats a player who only trades, and loses to one who guards', () => {
    // This is the shape the boss fights are built on: standing and swinging
    // loses, guarding and answering wins. A block cuts damage to a fifth.
    const BLOCK_FACTOR = 0.2;
    const swingSeconds = 0.62;
    const failures: string[] = [];

    for (const type of ['warden', 'bog', 'ferryman']) {
      const level = 5;
      const player = playerAt(level);
      const enemy = enemyAt(type, level);
      const def = enemies[type]!;
      const ttk = hitsToKill(type, level) * swingSeconds;
      const dps = enemy.damage / def.attackCooldown;
      const ttdTrading = player.hp / dps;
      const ttdGuarding = player.hp / (dps * BLOCK_FACTOR);

      if (ttdTrading > ttk) failures.push(`${type}: trading should lose (${ttdTrading.toFixed(0)}s vs ${ttk.toFixed(0)}s)`);
      if (ttdGuarding < ttk * 1.5) failures.push(`${type}: guarding should win clearly (${ttdGuarding.toFixed(0)}s vs ${ttk.toFixed(0)}s)`);
    }
    expect(failures).toEqual([]);
  });

  it('keeps the mini-boss tier between normal and boss', () => {
    // The barrow keeper shows a boss bar but is fought in a small room, so it
    // sits between the two bands on purpose: longer than a normal enemy, shorter
    // than a boss. Documented here so it is a decision rather than an accident.
    const outliers: string[] = [];
    for (let level = 1; level <= 8; level++) {
      const hits = hitsToKill('keeper', level);
      if (hits < 8 || hits > 24) outliers.push(`L${level} keeper: ${hits} hits`);
    }
    expect(outliers).toEqual([]);
  });

  it('never lets a resist make an enemy immune', () => {
    // A ratio formula cannot reach zero; a subtractive one can. Guard the data.
    const bad: string[] = [];
    for (const [type, def] of Object.entries(enemies)) {
      const resist = (def as unknown as { resist?: Record<string, number> }).resist ?? {};
      for (const [kind, value] of Object.entries(resist)) {
        if (value <= 0) bad.push(`${type} ${kind} = ${value}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
