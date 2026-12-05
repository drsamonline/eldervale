// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { applyStickDeadzone } from '../game/src/core/stick';

/**
 * Stick shaping. The bug this guards against is subtle: a per-axis deadzone
 * looks correct on a straight push and ruins every diagonal, because the same
 * 0.2 that reads as "resting" on one axis is a real input on the other.
 */

describe('stick deadzone', () => {
  it('reads a resting stick as zero', () => {
    expect(applyStickDeadzone(0, 0)).toEqual({ x: 0, y: 0 });
    expect(applyStickDeadzone(0.05, -0.05)).toEqual({ x: 0, y: 0 });
  });

  it('ramps from zero at the edge of the deadzone', () => {
    // Just outside the deadzone the output is small, not a jump to the raw value.
    const justOutside = applyStickDeadzone(0.2, 0, { deadzone: 0.18 });
    expect(justOutside.x).toBeGreaterThan(0);
    expect(justOutside.x).toBeLessThan(0.05);
  });

  it('reaches full magnitude at the rim', () => {
    const full = applyStickDeadzone(1, 0, { deadzone: 0.18 });
    expect(full.x).toBeCloseTo(1, 5);
  });

  it('keeps a diagonal diagonal', () => {
    // A per-axis deadzone zeroes 0.15/0.15 entirely; the radial one keeps it.
    const diagonal = applyStickDeadzone(0.15, 0.15, { deadzone: 0.18 });
    expect(diagonal.x).toBeGreaterThan(0);
    expect(diagonal.y).toBeGreaterThan(0);
    expect(diagonal.x).toBeCloseTo(diagonal.y, 6);
  });

  it('does not let a diagonal move faster than a straight push', () => {
    const straight = applyStickDeadzone(0, 1, { deadzone: 0.18 });
    const diagonal = applyStickDeadzone(0.7071, 0.7071, { deadzone: 0.18 });
    const straightMag = Math.hypot(straight.x, straight.y);
    const diagonalMag = Math.hypot(diagonal.x, diagonal.y);
    expect(diagonalMag).toBeLessThanOrEqual(straightMag + 1e-6);
    expect(diagonalMag).toBeCloseTo(straightMag, 2);
  });

  it('clamps a pad that reports past the rim', () => {
    const over = applyStickDeadzone(1.4, 0, { deadzone: 0.18 });
    expect(Math.hypot(over.x, over.y)).toBeLessThanOrEqual(1.0000001);
  });

  it('applies the response curve', () => {
    const linear = applyStickDeadzone(0.6, 0, { deadzone: 0.18, curve: 1 });
    const shaped = applyStickDeadzone(0.6, 0, { deadzone: 0.18, curve: 2 });
    // A curve above 1 gives finer control near the centre.
    expect(shaped.x).toBeLessThan(linear.x);
    expect(shaped.x).toBeGreaterThan(0);
  });

  it('returns zero for impossible settings instead of freezing the player', () => {
    expect(applyStickDeadzone(0.9, 0.9, { deadzone: 1 })).toEqual({ x: 0, y: 0 });
    expect(applyStickDeadzone(0.9, 0.9, { deadzone: -1 })).toEqual({ x: 0, y: 0 });
    expect(applyStickDeadzone(0.9, 0.9, { curve: 0 })).toEqual({ x: 0, y: 0 });
  });

  it('preserves direction exactly', () => {
    const input = { x: -0.8, y: 0.4 };
    const out = applyStickDeadzone(input.x, input.y, { deadzone: 0.18 });
    const inAngle = Math.atan2(input.y, input.x);
    const outAngle = Math.atan2(out.y, out.x);
    expect(outAngle).toBeCloseTo(inAngle, 6);
  });
});
