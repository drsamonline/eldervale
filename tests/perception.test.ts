// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { StuckDetector, hasLineOfSight, segmentHitsBox } from '../game/src/world/perception';

/**
 * Perception: an enemy that alerts on distance alone sees through walls, and one
 * that walks into geometry stands there looking alive. Both are checked here.
 */

const wall = { minX: -1, maxX: 1, minZ: -1, maxZ: 1, minY: 0, maxY: 3 };

describe('line of sight', () => {
  it('sees an unobstructed player', () => {
    expect(hasLineOfSight(0, 1.5, 5, 0, 1.5, -5, [])).toBe(true);
  });

  it('is blocked by a wall between the two', () => {
    expect(hasLineOfSight(0, 1.5, 5, 0, 1.5, -5, [wall])).toBe(false);
  });

  it('is not blocked by a wall beside the line', () => {
    expect(hasLineOfSight(4, 1.5, 5, 4, 1.5, -5, [wall])).toBe(true);
  });

  it('is not blocked by a wall shorter than the sight line', () => {
    const low = { ...wall, maxY: 1.0 };
    // Eye at 2.4 m, chest at 1.2 m: the line passes over a 1 m wall.
    expect(hasLineOfSight(0, 2.4, 5, 0, 1.2, -5, [low])).toBe(true);
  });

  it('is blocked by a wall taller than the sight line', () => {
    expect(hasLineOfSight(0, 2.4, 5, 0, 1.2, -5, [{ ...wall, maxY: 3 }])).toBe(false);
  });

  it('treats a cylinder collider as the box it fits in', () => {
    const tree = { x: 0, z: 0, r: 0.8, minY: 0, maxY: 6 };
    expect(hasLineOfSight(0, 1.5, 5, 0, 1.5, -5, [tree])).toBe(false);
  });

  it('handles a segment parallel to a slab', () => {
    // Vertical segment, box far to the side: no intersection.
    expect(segmentHitsBox(5, 0, 0, 5, 10, 0, wall)).toBe(false);
    // Vertical segment inside the box's X/Z footprint: intersects.
    expect(segmentHitsBox(0, 0, 0, 0, 10, 0, wall)).toBe(true);
  });
});

describe('stuck detector', () => {
  it('does not fire while the body is moving', () => {
    const watch = new StuckDetector();
    watch.reset(0, 0);
    let x = 0;
    let fired = false;
    for (let i = 0; i < 120; i++) {
      x += 3 * (1 / 60);
      fired = watch.update(x, 0, 1 / 60, true) || fired;
    }
    expect(fired).toBe(false);
  });

  it('fires when the body is trying to move but not moving', () => {
    const watch = new StuckDetector();
    watch.reset(0, 0);
    let fired = false;
    for (let i = 0; i < 70; i++) {
      fired = watch.update(0, 0, 1 / 60, true) || fired;
    }
    expect(fired).toBe(true);
  });

  it('resets when the body stops trying', () => {
    const watch = new StuckDetector();
    watch.reset(0, 0);
    for (let i = 0; i < 40; i++) watch.update(0, 0, 1 / 60, true);
    expect(watch.update(0, 0, 1 / 60, false)).toBe(false);
    // A standing guard is not stuck.
    let fired = false;
    for (let i = 0; i < 120; i++) fired = watch.update(0, 0, 1 / 60, false) || fired;
    expect(fired).toBe(false);
  });
});
