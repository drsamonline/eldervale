/**
 * Seeded placement.
 *
 * Every dungeon in the game was hand-placed, which is fine for one and dull for
 * a second visit. This adds a seeded layer for the barrow's deep room: the
 * pillars you weave around and the keepers waiting there change with the run,
 * and reproduce exactly when the same seed is loaded.
 *
 * The rule that matters: a generator must never touch a global RNG. If it reads
 * `Math.random`, the same seed gives a different room every reload and the save
 * stops meaning anything. Everything here comes from the seed passed in.
 */

/** Mulberry32: small, fast, and good enough for placement. Returns 0..1. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Turns any string or number into a stable 32-bit seed. */
export function hashSeed(value: string | number): number {
  const text = String(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface Point {
  x: number;
  z: number;
}

export interface LayoutOptions {
  /** Centre of the area to fill. */
  cx: number;
  cz: number;
  /** Half-extents of the area, before the margin. */
  halfX: number;
  halfZ: number;
  /** Minimum distance between any two results, and from the walls. */
  spacing: number;
  count: number;
}

/**
 * Scatters `count` points inside a box with a minimum spacing, using only the
 * seed. Rejection sampling with a bounded number of attempts: a layout that
 * cannot fit is returned short rather than looping forever.
 */
export function scatter(seed: number, options: LayoutOptions): Point[] {
  const random = seededRandom(seed);
  const points: Point[] = [];
  const { cx, cz, halfX, halfZ, spacing, count } = options;
  const minX = cx - halfX + spacing;
  const maxX = cx + halfX - spacing;
  const minZ = cz - halfZ + spacing;
  const maxZ = cz + halfZ - spacing;

  const attempts = count * 40;
  for (let i = 0; i < attempts && points.length < count; i++) {
    const x = minX + random() * (maxX - minX);
    const z = minZ + random() * (maxZ - minZ);
    let clear = true;
    for (const point of points) {
      if (Math.hypot(point.x - x, point.z - z) < spacing) {
        clear = false;
        break;
      }
    }
    if (clear) points.push({ x, z });
  }
  return points;
}

/** Picks `count` distinct entries from a list, deterministically. */
export function pickSeeded<T>(seed: number, list: readonly T[], count: number): T[] {
  const random = seededRandom(seed);
  const pool = [...list];
  const picked: T[] = [];
  const take = Math.min(count, pool.length);
  for (let i = 0; i < take; i++) {
    const index = Math.floor(random() * pool.length);
    const [entry] = pool.splice(index, 1);
    if (entry !== undefined) picked.push(entry);
  }
  return picked;
}
