/**
 * A coarse navigation grid for the dungeon. Enemies still steer directly in the
 * open field; inside the dungeon the corridor walls make that useless, so they
 * follow a BFS flow field instead.
 *
 * The field is shared: every enemy chases the same player, so one BFS per
 * update serves them all.
 */

export interface NavBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Box colliders block; round ones (trees, the shrine) are walked around. */
export type NavCollider =
  | { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number }
  | { x: number; z: number; r: number; minY: number; maxY: number };

function blocks(collider: NavCollider, x: number, z: number): boolean {
  if ('r' in collider) {
    return Math.hypot(x - collider.x, z - collider.z) < collider.r + 0.3;
  }
  return (
    x > collider.minX - 0.3 &&
    x < collider.maxX + 0.3 &&
    z > collider.minZ - 0.3 &&
    z < collider.maxZ + 0.3 &&
    collider.maxY - collider.minY > 1
  );
}

const CELL = 1.5;
/** Rebuild the field at most this often, however many enemies ask. */
const REFRESH_SECONDS = 0.35;

export class NavGrid {
  readonly bounds: NavBounds;
  private readonly cols: number;
  private readonly rows: number;
  private readonly blocked: Uint8Array;
  private dist: Int16Array;
  private targetKey = '';
  private age = Number.POSITIVE_INFINITY;

  constructor(bounds: NavBounds, colliders: NavCollider[]) {
    this.bounds = bounds;
    this.cols = Math.ceil((bounds.maxX - bounds.minX) / CELL);
    this.rows = Math.ceil((bounds.maxZ - bounds.minZ) / CELL);
    this.blocked = new Uint8Array(this.cols * this.rows);
    this.dist = new Int16Array(this.cols * this.rows).fill(-1);

    // A cell is blocked when a wall covers its centre. Inflating by half a cell
    // keeps enemies from clipping corners they cannot physically pass.
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const x = bounds.minX + (col + 0.5) * CELL;
        const z = bounds.minZ + (row + 0.5) * CELL;
        const hit = colliders.some((collider) => blocks(collider, x, z));
        if (hit) this.blocked[row * this.cols + col] = 1;
      }
    }
  }

  /** True when the point lies inside the area this grid covers. */
  contains(x: number, z: number): boolean {
    return (
      x >= this.bounds.minX && x <= this.bounds.maxX && z >= this.bounds.minZ && z <= this.bounds.maxZ
    );
  }

  private index(x: number, z: number): number {
    const col = Math.min(this.cols - 1, Math.max(0, Math.floor((x - this.bounds.minX) / CELL)));
    const row = Math.min(this.rows - 1, Math.max(0, Math.floor((z - this.bounds.minZ) / CELL)));
    return row * this.cols + col;
  }

  private centre(index: number): { x: number; z: number } {
    const col = index % this.cols;
    const row = Math.floor(index / this.cols);
    return {
      x: this.bounds.minX + (col + 0.5) * CELL,
      z: this.bounds.minZ + (row + 0.5) * CELL,
    };
  }

  /** BFS outward from the target cell; cached until it moves or goes stale. */
  private ensureField(targetX: number, targetZ: number, dt: number): void {
    this.age += dt;
    const key = `${this.index(targetX, targetZ)}`;
    if (key === this.targetKey && this.age < REFRESH_SECONDS) return;
    this.targetKey = key;
    this.age = 0;

    this.dist.fill(-1);
    const start = this.index(targetX, targetZ);
    const queue = [start];
    this.dist[start] = 0;
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head]!;
      const col = current % this.cols;
      const row = Math.floor(current / this.cols);
      const next = this.dist[current]! + 1;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nc = col + dx;
          const nr = row + dz;
          if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
          const index = nr * this.cols + nc;
          if (this.blocked[index] || this.dist[index] !== -1) continue;
          this.dist[index] = next;
          queue.push(index);
        }
      }
    }
  }

  /**
   * The next point to walk toward, or null when the grid has no opinion (the
   * enemy is outside the grid, or no path exists).
   */
  stepFrom(x: number, z: number, targetX: number, targetZ: number, dt: number): { x: number; z: number } | null {
    if (!this.contains(x, z) || !this.contains(targetX, targetZ)) return null;
    this.ensureField(targetX, targetZ, dt);

    const here = this.index(x, z);
    const current = this.dist[here];
    if (current === undefined || current < 0) return null;
    if (current === 0) return null;

    const col = here % this.cols;
    const row = Math.floor(here / this.cols);
    let best = current;
    let bestIndex = -1;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue;
        const nc = col + dx;
        const nr = row + dz;
        if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
        const index = nr * this.cols + nc;
        const value = this.dist[index];
        if (value === undefined || value < 0) continue;
        if (value < best) {
          best = value;
          bestIndex = index;
        }
      }
    }
    return bestIndex >= 0 ? this.centre(bestIndex) : null;
  }
}
