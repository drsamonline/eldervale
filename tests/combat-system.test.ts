// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CombatSystem } from '../game/src/systems/CombatSystem';
import { EventBus } from '../game/src/core/EventBus';

/**
 * The swing path is where damage types meet resistances, so it is worth testing
 * without a browser. CombatSystem builds canvas-backed damage numbers, so jsdom
 * needs a stand-in 2D context — every call is a no-op here.
 */
beforeAll(() => {
  const noop = new Proxy(
    {},
    {
      get: () => () => undefined,
      set: () => true,
    },
  );
  HTMLCanvasElement.prototype.getContext = (() => noop) as never;
});
function makeCombat() {
  const scene = new THREE.Scene();
  const bus = new EventBus();
  const audio = { play: vi.fn() } as never;
  const combat = new CombatSystem(scene, bus, audio);
  return { combat, scene, bus };
}

/** Minimal enemy: only the members the swing path touches. */
function makeEnemy(overrides: Record<string, unknown> = {}) {
  return {
    isDead: false,
    radius: 0.4,
    position: new THREE.Vector3(0, 0, 1.2),
    root: new THREE.Object3D(),
    hp: 100,
    stats: { hp: 100, attackRange: 2, windup: 0.5 },
    damageMultiplier: (type: string) => (type === 'fire' ? 1.5 : type === 'frost' ? 0.5 : 1),
    guardMultiplier: () => 1,
    applyPoise: vi.fn(),
    takeDamage: vi.fn(() => true),
    applyBurn: vi.fn(),
    applySlow: vi.fn(),
    ...overrides,
  } as never;
}

const forward = new THREE.Vector3(0, 0, 1);

describe('CombatSystem', () => {
  it('hits an enemy inside the arc and misses one behind', () => {
    const { combat } = makeCombat();
    const near = makeEnemy();
    const behind = makeEnemy({ position: new THREE.Vector3(0, 0, -1.2) });
    combat.setEnemies([near, behind] as never);

    const hits = combat.playerSwing({
      origin: new THREE.Vector3(0, 0, 0),
      forward,
      range: 2.4,
      halfAngle: 0.9,
      damage: 10,
      knockback: 0,
      damageType: 'physical',
    });

    expect(hits).toBe(1);
    expect((near as unknown as { takeDamage: ReturnType<typeof vi.fn> }).takeDamage).toHaveBeenCalled();
    expect((behind as unknown as { takeDamage: ReturnType<typeof vi.fn> }).takeDamage).not.toHaveBeenCalled();
  });

  it('scales damage by the enemy resistance before the hit lands', () => {
    const { combat } = makeCombat();
    const weak = makeEnemy();
    combat.setEnemies([weak] as never);

    combat.playerSwing({
      origin: new THREE.Vector3(0, 0, 0),
      forward,
      range: 2.4,
      halfAngle: 0.9,
      damage: 10,
      knockback: 0,
      damageType: 'fire',
    });

    // 10 base x 1.5 weakness = 15, and never below 1.
    expect((weak as unknown as { takeDamage: ReturnType<typeof vi.fn> }).takeDamage).toHaveBeenCalledWith(
      15, 0, 0, 0,
    );
  });

  it('applies the burn rider for fire and the slow rider for frost', () => {
    const { combat } = makeCombat();
    const target = makeEnemy();
    combat.setEnemies([target] as never);

    const swing = (damageType: 'fire' | 'frost') =>
      combat.playerSwing({
        origin: new THREE.Vector3(0, 0, 0),
        forward,
        range: 2.4,
        halfAngle: 0.9,
        damage: 10,
        knockback: 0,
        damageType,
      });

    swing('fire');
    expect((target as unknown as { applyBurn: ReturnType<typeof vi.fn> }).applyBurn).toHaveBeenCalled();
    expect((target as unknown as { applySlow: ReturnType<typeof vi.fn> }).applySlow).not.toHaveBeenCalled();

    swing('frost');
    expect((target as unknown as { applySlow: ReturnType<typeof vi.fn> }).applySlow).toHaveBeenCalled();
  });

  it('never lets resistance take a hit below one point', () => {
    const { combat } = makeCombat();
    const armoured = makeEnemy({ damageMultiplier: () => 0.01 });
    combat.setEnemies([armoured] as never);

    combat.playerSwing({
      origin: new THREE.Vector3(0, 0, 0),
      forward,
      range: 2.4,
      halfAngle: 0.9,
      damage: 10,
      knockback: 0,
      damageType: 'fire',
    });

    expect((armoured as unknown as { takeDamage: ReturnType<typeof vi.fn> }).takeDamage).toHaveBeenCalledWith(
      1, 0, 0, 0,
    );
  });

  it('cuts a shielded hit to a tenth', () => {
    const { combat } = makeCombat();
    const knight = makeEnemy({ guardMultiplier: () => 0.1 });
    combat.setEnemies([knight] as never);

    combat.playerSwing({
      origin: new THREE.Vector3(0, 0, 0),
      forward,
      range: 2.4,
      halfAngle: 0.9,
      damage: 20,
      knockback: 0,
      damageType: 'physical',
    });

    expect((knight as unknown as { takeDamage: ReturnType<typeof vi.fn> }).takeDamage).toHaveBeenCalledWith(
      2, 0, 0, 0,
    );
  });

  it('chips poise on a light swing and breaks it on a heavy one', () => {
    const { combat } = makeCombat();
    const target = makeEnemy();
    combat.setEnemies([target] as never);
    const poise = (target as unknown as { applyPoise: ReturnType<typeof vi.fn> }).applyPoise;

    combat.playerSwing({
      origin: new THREE.Vector3(0, 0, 0),
      forward,
      range: 2.4,
      halfAngle: 0.9,
      damage: 10,
      knockback: 0,
      damageType: 'physical',
    });
    expect(poise).toHaveBeenLastCalledWith(9);

    combat.playerSwing({
      origin: new THREE.Vector3(0, 0, 0),
      forward,
      range: 2.4,
      halfAngle: 0.9,
      damage: 10,
      knockback: 0,
      damageType: 'physical',
      heavy: true,
    });
    expect(poise).toHaveBeenLastCalledWith(26);
  });

  it('skips dead enemies', () => {
    const { combat } = makeCombat();
    const dead = makeEnemy({ isDead: true });
    combat.setEnemies([dead] as never);

    const hits = combat.playerSwing({
      origin: new THREE.Vector3(0, 0, 0),
      forward,
      range: 2.4,
      halfAngle: 0.9,
      damage: 10,
      knockback: 0,
      damageType: 'physical',
    });

    expect(hits).toBe(0);
  });
});
