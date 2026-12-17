// ============================================================
// SPATIAL — a reusable uniform hash grid for proximity queries (task 3.3)
// ============================================================
//
// Hot paths used to ask "what is near this point?" by scanning every entity:
// loot pickup looked at every ground item, explosion damage at every bot and
// vehicle, bot target acquisition at every other bot. With 60 bots, ~900 loot
// items and a few hundred queries a second that is millions of pointless
// distance tests per match.
//
// This is a classic uniform grid:
//
//   • items are bucketed by `floor(x / cellSize)`, `floor(z / cellSize)`;
//   • a query visits only the cells its circle/AABB overlaps, then does the
//     exact distance test on the handful of candidates it finds;
//   • `update()` is cheap and only re-buckets when the item changed cell, so it
//     can be called every frame for moving entities;
//   • `queryRadius` fills a caller-owned array, so a per-frame query allocates
//     nothing after the first call.
//
// Deliberately three.js-free: the grid only knows about `{x, z}` accessors,
// which is what lets the benchmark and the soak test drive it head-lessly.

export interface SpatialPoint {
  readonly x: number;
  readonly z: number;
}

/** A grid key that survives negative coordinates (cx, cz ∈ ±32767). */
function cellKey(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768);
}

/** Default cell size: roughly one loot-interaction radius, rounded up. */
export const DEFAULT_CELL_SIZE = 12;

export interface SpatialStats {
  /** Occupied cells. */
  cells: number;
  /** Items indexed. */
  entries: number;
  /** Largest bucket (a proxy for how badly the cell size fits the data). */
  maxBucket: number;
}

export class SpatialHash<T> {
  private readonly cell: number;
  private readonly posOf: (item: T) => SpatialPoint;
  private readonly buckets = new Map<number, T[]>();
  /** Item → cell key, so `update`/`remove` never have to search. */
  private readonly assigned = new Map<T, number>();
  private maxBucket = 0;

  constructor(posOf: (item: T) => SpatialPoint, cellSize = DEFAULT_CELL_SIZE) {
    this.posOf = posOf;
    // Guard against a 0/NaN cell size turning every lookup into one bucket.
    this.cell = Number.isFinite(cellSize) && cellSize > 0 ? cellSize : DEFAULT_CELL_SIZE;
  }

  get size(): number {
    return this.assigned.size;
  }

  private keyAt(x: number, z: number): number {
    return cellKey(Math.floor(x / this.cell), Math.floor(z / this.cell));
  }

  /** Adds an item (a re-insert of the same item replaces its old position). */
  insert(item: T): void {
    const point = this.posOf(item);
    const key = this.keyAt(point.x, point.z);
    const previous = this.assigned.get(item);
    if (previous !== undefined) {
      if (previous === key) return;
      this.detach(item, previous);
    }
    const bucket = this.buckets.get(key);
    if (bucket) {
      bucket.push(item);
      if (bucket.length > this.maxBucket) this.maxBucket = bucket.length;
    } else {
      this.buckets.set(key, [item]);
    }
    this.assigned.set(item, key);
  }

  /** Re-buckets an item after it moved; a no-op while it stays in its cell. */
  update(item: T): void {
    const point = this.posOf(item);
    const key = this.keyAt(point.x, point.z);
    if (this.assigned.get(item) === key) return;
    this.insert(item);
  }

  /** Removes an item; returns false when it was not indexed. */
  remove(item: T): boolean {
    const key = this.assigned.get(item);
    if (key === undefined) return false;
    this.detach(item, key);
    return true;
  }

  private detach(item: T, key: number): void {
    const bucket = this.buckets.get(key);
    if (bucket) {
      const index = bucket.indexOf(item);
      if (index >= 0) {
        // Swap-remove: order inside a bucket is not meaningful.
        const last = bucket.length - 1;
        if (index !== last) bucket[index] = bucket[last];
        bucket.pop();
      }
      if (bucket.length === 0) this.buckets.delete(key);
    }
    this.assigned.delete(item);
  }

  /** Replaces the whole contents (used when a match restarts). */
  rebuild(items: Iterable<T>): void {
    this.clear();
    for (const item of items) this.insert(item);
  }

  clear(): void {
    this.buckets.clear();
    this.assigned.clear();
    this.maxBucket = 0;
  }

  /**
   * Every indexed item within `radius` of `(x, z)` in the XZ plane.
   *
   * `out` is reused (pass the same array each frame to stay allocation-free);
   * the result is unsorted, which is what callers that then apply a filter or
   * take a min want anyway.
   *
   * No per-query dedupe set is needed: `insert`/`update` guarantee that an item
   * is in exactly one bucket (the old bucket is detached first), and the loops
   * below visit each cell key once, so an item cannot be yielded twice. That
   * invariant is asserted by the spatial suite.
   */
  queryRadius(x: number, z: number, radius: number, out: T[] = []): T[] {
    out.length = 0;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius) || radius < 0) return out;
    const r2 = radius * radius;
    const minCx = Math.floor((x - radius) / this.cell);
    const maxCx = Math.floor((x + radius) / this.cell);
    const minCz = Math.floor((z - radius) / this.cell);
    const maxCz = Math.floor((z + radius) / this.cell);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.buckets.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const item of bucket) {
          const p = this.posOf(item);
          const dx = p.x - x;
          const dz = p.z - z;
          if (dx * dx + dz * dz <= r2) out.push(item);
        }
      }
    }
    return out;
  }

  /** Every indexed item inside an XZ rectangle (zone ticks, map culling). */
  queryAABB(minX: number, minZ: number, maxX: number, maxZ: number, out: T[] = []): T[] {
    out.length = 0;
    if (![minX, minZ, maxX, maxZ].every((v) => Number.isFinite(v))) return out;
    const minCx = Math.floor(minX / this.cell);
    const maxCx = Math.floor(maxX / this.cell);
    const minCz = Math.floor(minZ / this.cell);
    const maxCz = Math.floor(maxZ / this.cell);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.buckets.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const item of bucket) {
          const p = this.posOf(item);
          if (p.x >= minX && p.x <= maxX && p.z >= minZ && p.z <= maxZ) out.push(item);
        }
      }
    }
    return out;
  }

  /**
   * The single closest item within `radius`, or `null`.
   *
   * `filter` runs before the distance test so callers can skip taken loot or
   * dead bots without a second pass.
   */
  nearest(x: number, z: number, radius: number, filter?: (item: T) => boolean): T | null {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(radius) || radius < 0) return null;
    const r2 = radius * radius;
    const minCx = Math.floor((x - radius) / this.cell);
    const maxCx = Math.floor((x + radius) / this.cell);
    const minCz = Math.floor((z - radius) / this.cell);
    const maxCz = Math.floor((z + radius) / this.cell);
    let best: T | null = null;
    let bestD2 = r2;
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = this.buckets.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const item of bucket) {
          if (filter && !filter(item)) continue;
          const p = this.posOf(item);
          const dx = p.x - x;
          const dz = p.z - z;
          const d2 = dx * dx + dz * dz;
          if (d2 <= bestD2) {
            bestD2 = d2;
            best = item;
          }
        }
      }
    }
    return best;
  }

  stats(): SpatialStats {
    let maxBucket = 0;
    for (const bucket of this.buckets.values()) {
      if (bucket.length > maxBucket) maxBucket = bucket.length;
    }
    return { cells: this.buckets.size, entries: this.assigned.size, maxBucket };
  }
}

/**
 * Reference implementation of "everything within radius", used by the unit
 * suite and the benchmark to prove the grid returns exactly what a linear scan
 * does (same members, only faster).
 */
export function linearQueryRadius<T>(
  items: readonly T[],
  posOf: (item: T) => SpatialPoint,
  x: number,
  z: number,
  radius: number,
): T[] {
  const out: T[] = [];
  const r2 = radius * radius;
  for (const item of items) {
    const p = posOf(item);
    const dx = p.x - x;
    const dz = p.z - z;
    if (dx * dx + dz * dz <= r2) out.push(item);
  }
  return out;
}
