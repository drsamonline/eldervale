/**
 * Line of sight, and the stuck detector that goes with it.
 *
 * An enemy that alerts on distance alone sees through walls: you are safe in a
 * corridor and it wakes anyway. The fix is a segment test against the world's
 * box colliders, throttled so it does not run every frame for every enemy.
 */

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

export interface CylinderCollider {
  x: number;
  z: number;
  r: number;
  minY: number;
  maxY: number;
}

export type AnyCollider = BoxCollider | CylinderCollider;

/** A cylinder is tested as the box it fits inside: good enough for sight. */
function asBox(collider: AnyCollider): BoxCollider {
  if ('minX' in collider) return collider;
  return {
    minX: collider.x - collider.r,
    maxX: collider.x + collider.r,
    minZ: collider.z - collider.r,
    maxZ: collider.z + collider.r,
    minY: collider.minY,
    maxY: collider.maxY,
  };
}

/**
 * Does the segment a→b pass through the box? A slab test per axis: for each axis
 * the segment's parameter range inside the slab is intersected, and if the
 * ranges still overlap at the end the segment hits the box.
 *
 * The segment is 3D because an eye at 1.5 m and a wall 3 m tall is not a 2D
 * problem — a low wall between two hills does not block sight.
 */
export function segmentHitsBox(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  box: BoxCollider,
): boolean {
  let tMin = 0;
  let tMax = 1;

  const axes: Array<[number, number, number, number]> = [
    [ax, bx, box.minX, box.maxX],
    [ay, by, box.minY, box.maxY],
    [az, bz, box.minZ, box.maxZ],
  ];

  for (const [start, end, low, high] of axes) {
    const delta = end - start;
    if (Math.abs(delta) < 1e-9) {
      // Parallel to this slab: it must already be inside it.
      if (start < low || start > high) return false;
      continue;
    }
    let t0 = (low - start) / delta;
    let t1 = (high - start) / delta;
    if (t0 > t1) [t0, t1] = [t1, t0];
    tMin = Math.max(tMin, t0);
    tMax = Math.min(tMax, t1);
    if (tMin > tMax) return false;
  }
  return true;
}

/** True when nothing in `boxes` stands between the two points. */
export function hasLineOfSight(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  boxes: readonly AnyCollider[],
): boolean {
  for (const collider of boxes) {
    if (segmentHitsBox(ax, ay, az, bx, by, bz, asBox(collider))) return false;
  }
  return true;
}

/**
 * Watches how far a body actually moved and reports when it is pushing into
 * geometry. An enemy that walks at a wall forever looks alive but does nothing;
 * one that notices can sidestep.
 */
export class StuckDetector {
  private lastX = 0;
  private lastZ = 0;
  private timer = 0;
  private moved = 0;
  /** True on the frame the body is judged stuck. */
  stuck = false;

  reset(x: number, z: number): void {
    this.lastX = x;
    this.lastZ = z;
    this.timer = 0;
    this.moved = 0;
    this.stuck = false;
  }

  /** Call every frame with the current position and whether it was trying to move. */
  update(x: number, z: number, dt: number, tryingToMove: boolean): boolean {
    this.stuck = false;
    if (!tryingToMove) {
      this.reset(x, z);
      return false;
    }
    this.moved += Math.hypot(x - this.lastX, z - this.lastZ);
    this.lastX = x;
    this.lastZ = z;
    this.timer += dt;
    // A body trying to move covers its speed in under a second; a tenth of that
    // over 0.9 s means it is against something.
    if (this.timer >= 0.9) {
      this.stuck = this.moved < 0.25;
      this.timer = 0;
      this.moved = 0;
    }
    return this.stuck;
  }
}
