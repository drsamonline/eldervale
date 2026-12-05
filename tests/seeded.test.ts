// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { hashSeed, pickSeeded, scatter, seededRandom } from '../game/src/world/seeded';

/**
 * Seeded placement. The rule under test is the one that makes a seed worth
 * having: the same seed produces the same room, and no generator touches a
 * global RNG (which would give a different room on every reload).
 */

describe('seeded random', () => {
  it('produces the same sequence for the same seed', () => {
    const a = seededRandom(1234);
    const b = seededRandom(1234);
    for (let i = 0; i < 20; i++) expect(a()).toBe(b());
  });

  it('produces different sequences for different seeds', () => {
    const a = seededRandom(1);
    const b = seededRandom(2);
    const same = Array.from({ length: 10 }, () => a() === b()).every(Boolean);
    expect(same).toBe(false);
  });

  it('stays inside 0..1', () => {
    const random = seededRandom(99);
    for (let i = 0; i < 500; i++) {
      const value = random();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('hashes a string to a stable number', () => {
    expect(hashSeed('eldervale')).toBe(hashSeed('eldervale'));
    expect(hashSeed('eldervale')).not.toBe(hashSeed('elderval3'));
    expect(Number.isInteger(hashSeed('x'))).toBe(true);
  });
});

describe('scatter', () => {
  const options = { cx: 116, cz: 20, halfX: 4.4, halfZ: 4.4, spacing: 2.6, count: 3 };

  it('is reproducible for a seed', () => {
    const first = scatter(hashSeed('a'), options);
    const second = scatter(hashSeed('a'), options);
    expect(second).toEqual(first);
  });

  it('changes with the seed', () => {
    const first = scatter(hashSeed('a'), options);
    const second = scatter(hashSeed('b'), options);
    expect(second).not.toEqual(first);
  });

  it('keeps the requested spacing', () => {
    const points = scatter(hashSeed('spacing'), { ...options, count: 4, spacing: 1.5 });
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i]!;
        const b = points[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(1.5);
      }
    }
  });

  it('stays inside the box, with a margin', () => {
    const points = scatter(hashSeed('box'), options);
    for (const point of points) {
      expect(point.x).toBeGreaterThanOrEqual(116 - 4.4);
      expect(point.x).toBeLessThanOrEqual(116 + 4.4);
      expect(point.z).toBeGreaterThanOrEqual(20 - 4.4);
      expect(point.z).toBeLessThanOrEqual(20 + 4.4);
    }
  });

  it('returns short rather than looping when the box cannot fit them', () => {
    // Twelve points with a 2 m spacing in a 1 m box is impossible.
    const points = scatter(hashSeed('tight'), { cx: 0, cz: 0, halfX: 0.5, halfZ: 0.5, spacing: 2, count: 12 });
    expect(points.length).toBeLessThan(12);
  });
});

describe('pickSeeded', () => {
  it('picks the same entries for the same seed', () => {
    const list = ['a', 'b', 'c', 'd', 'e'];
    expect(pickSeeded(7, list, 3)).toEqual(pickSeeded(7, list, 3));
  });

  it('never repeats an entry', () => {
    const list = ['a', 'b', 'c', 'd', 'e'];
    const picked = pickSeeded(3, list, 4);
    expect(new Set(picked).size).toBe(picked.length);
  });

  it('returns what it can when asked for more than exists', () => {
    expect(pickSeeded(1, ['a', 'b'], 5)).toHaveLength(2);
  });
});
