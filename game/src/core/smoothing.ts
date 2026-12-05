/**
 * Frame-rate-independent smoothing.
 *
 * `lerp(a, b, 14 * dt)` is the classic camera bug: the factor grows with the
 * frame time, so the camera is floatier at 30 fps than at 144 and the game feels
 * different on every machine. `1 - exp(-rate * dt)` converges at the same rate
 * regardless of step size, so `rate` means the same thing everywhere.
 *
 * The trailing distance of an exponential follow is `speed / rate`, which is why
 * a single number describes the feel: rate 14 on a 3.4 m/s walk trails about
 * 0.24 m, and the same 0.24 m at any frame rate.
 */

/** The blend factor for this frame. Clamped so a huge dt cannot overshoot. */
export function smoothFactor(rate: number, dt: number): number {
  if (dt <= 0) return 0;
  return 1 - Math.exp(-Math.max(0, rate) * dt);
}

/** Scalar exponential follow. */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * smoothFactor(rate, dt);
}

/**
 * The steady-state lag of a follow at a constant speed. Used by the tests to
 * prove the lag does not depend on the step size.
 */
export function steadyLag(speed: number, rate: number): number {
  return speed / rate;
}
