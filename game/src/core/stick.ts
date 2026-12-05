/**
 * Analog stick shaping.
 *
 * Two things go wrong with a stick and both are easy to miss because a pad at
 * rest looks fine:
 *
 * 1. **Per-axis deadzones carve a square hole.** Checking `|x| > dead` and
 *    `|y| > dead` separately means a diagonal at 0.2 on both axes is zeroed while
 *    a straight push at 0.2 works, and movement snaps to the eight directions as
 *    the stick comes out of the hole. The deadzone belongs on the vector length.
 * 2. **No rescale leaves a cliff.** Even a radial deadzone that returns the raw
 *    magnitude jumps from 0 to `dead` the moment it engages. Rescaling to
 *    `(mag - dead) / (1 - dead)` makes motion ramp from zero.
 *
 * The response curve is separate from sensitivity: the curve shapes the stick,
 * sensitivity scales the camera or movement it drives.
 */

export interface StickOptions {
  /** 0..1. Anything inside this radius reads as zero. */
  deadzone?: number;
  /** Exponent on the rescaled magnitude. 1 = linear, >1 = finer near centre. */
  curve?: number;
}

/**
 * Radial deadzone with rescale and response curve.
 *
 * Returns a vector with the same direction and a magnitude in 0..1. A stick that
 * reports more than 1 on a diagonal (some pads do) is clamped rather than
 * letting the player move faster diagonally.
 */
export function applyStickDeadzone(x: number, y: number, options: StickOptions = {}): { x: number; y: number } {
  const dead = options.deadzone ?? 0.18;
  const curve = options.curve ?? 1;

  // Invalid settings are a bug in the caller, not a reason to freeze the player.
  if (!(dead >= 0 && dead < 1) || !(curve > 0)) return { x: 0, y: 0 };

  const magnitude = Math.hypot(x, y);
  if (magnitude <= dead || magnitude === 0) return { x: 0, y: 0 };

  const scaled = Math.min((magnitude - dead) / (1 - dead), 1);
  const shaped = Math.pow(scaled, curve);
  const factor = shaped / magnitude;
  return { x: x * factor, y: y * factor };
}

/** Convenience for the camera: shape the stick and scale by sensitivity. */
export function stickLook(
  x: number,
  y: number,
  sensitivity: number,
  options: StickOptions = {},
): { x: number; y: number } {
  const shaped = applyStickDeadzone(x, y, options);
  return { x: shaped.x * sensitivity, y: shaped.y * sensitivity };
}
