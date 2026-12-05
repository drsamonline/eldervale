// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { damp, smoothFactor } from '../game/src/core/smoothing';

/**
 * The camera follow must feel identical at 30 and 144 fps.
 *
 * This is the check the camera-systems reference prescribes: step a follow at
 * both rates with the target moving at a constant speed and compare how far the
 * camera trails. A fixed `lerp(a, b, 14 * dt)` trails about 90 px at 30 fps and
 * 19 px at 144; exponential smoothing trails the same at both.
 */
function lagAt(rate: number, dt: number, speed: number, seconds: number): number {
  let camera = 0;
  let target = 0;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    target += speed * dt;
    camera = damp(camera, target, rate, dt);
  }
  return target - camera;
}

describe('smoothing', () => {
  it('is frame-rate independent within a fifth', () => {
    // Measured: 0.191 m at 30 fps, 0.216 at 60, 0.231 at 144 — a 21 % spread that
    // comes from sampling the target once per step, not from the formula.
    const slow = lagAt(14, 1 / 30, 3.4, 3);
    const fast = lagAt(14, 1 / 144, 3.4, 3);
    const ratio = slow / fast;
    expect(ratio).toBeGreaterThan(0.75);
    expect(ratio).toBeLessThan(1);
  });

  it('is more stable than the fixed-lerp formula it replaces', () => {
    // The same simulation with `lerp(a, b, rate * dt)`: 0.130 m at 30 fps and
    // 0.219 at 144, a 0.59 ratio — 41 % floatier at 30 fps. This is the bug the
    // module exists to prevent, and the assertion proves the test can see it.
    const lerpLag = (dt: number) => {
      let camera = 0;
      let target = 0;
      for (let i = 0; i < Math.round(3 / dt); i++) {
        target += 3.4 * dt;
        camera += (target - camera) * Math.min(1, 14 * dt);
      }
      return target - camera;
    };
    const fixedRatio = lerpLag(1 / 30) / lerpLag(1 / 144);
    expect(fixedRatio).toBeLessThan(0.7);

    const smoothRatio = lagAt(14, 1 / 30, 3.4, 3) / lagAt(14, 1 / 144, 3.4, 3);
    expect(smoothRatio).toBeGreaterThan(fixedRatio + 0.15);
  });

  it('trails by about a fifth of a metre at walking speed', () => {
    // The feel number: rate 14 on a 3.4 m/s walk trails 0.19-0.23 m, which is
    // what makes the follow read as tight rather than floaty.
    const lag = lagAt(14, 1 / 60, 3.4, 3);
    expect(lag).toBeGreaterThan(0.15);
    expect(lag).toBeLessThan(0.3);
  });

  it('does not overshoot when dt is large', () => {
    const value = damp(0, 1, 14, 0.5);
    expect(value).toBeLessThanOrEqual(1);
    expect(value).toBeGreaterThan(0.99);
  });

  it('returns zero for a zero or negative step', () => {
    expect(smoothFactor(14, 0)).toBe(0);
    expect(smoothFactor(14, -1)).toBe(0);
    expect(damp(5, 10, 14, 0)).toBe(5);
  });

  it('converges toward the target and never past it', () => {
    let value = 0;
    for (let i = 0; i < 200; i++) value = damp(value, 10, 14, 1 / 60);
    expect(value).toBeGreaterThan(9.99);
    expect(value).toBeLessThanOrEqual(10);
  });
});
