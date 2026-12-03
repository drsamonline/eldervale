/**
 * P-02: the navigation flow field, computed off the main thread.
 *
 * The BFS over the dungeon grid is pure arithmetic over a typed array — no DOM,
 * no three.js — which makes it the one part of the simulation that can move to a
 * worker without rewriting the frame contract. The main thread sends the blocked
 * cells once and a target cell per request; the worker answers with distances.
 */

export interface NavRequest {
  id: number;
  cols: number;
  rows: number;
  targetIndex: number;
  blocked: Uint8Array;
}

export interface NavResponse {
  id: number;
  dist: Int16Array;
}

self.onmessage = (event: MessageEvent<NavRequest>) => {
  const { id, cols, rows, targetIndex, blocked } = event.data;
  const dist = new Int16Array(cols * rows).fill(-1);
  const total = cols * rows;

  if (targetIndex >= 0 && targetIndex < total && !blocked[targetIndex]) {
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    queue[tail++] = targetIndex;
    dist[targetIndex] = 0;

    while (head < tail) {
      const current = queue[head++]!;
      const col = current % cols;
      const row = (current - col) / cols;
      const next = dist[current]! + 1;

      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nc = col + dx;
          const nr = row + dz;
          if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
          const index = nr * cols + nc;
          if (blocked[index] || dist[index] !== -1) continue;
          dist[index] = next;
          queue[tail++] = index;
        }
      }
    }
  }

  const response: NavResponse = { id, dist };
  (self as unknown as Worker).postMessage(response, [dist.buffer]);
};
