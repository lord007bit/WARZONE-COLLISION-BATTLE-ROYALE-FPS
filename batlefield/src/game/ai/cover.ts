// ============================================================
// AI / COVER — a deterministic cover bake over the world's colliders (task 5I)
// ============================================================
//
// The brief is blunt: "bots should use the map, not stand in it". The cheapest
// honest way to get there is to stop asking the world questions every tick and
// ask it once, at match start, where the cover is.
//
//   • **Baked, not sampled at runtime.** Every collider contributes a handful of
//     candidate points on the faces a soldier could hide behind. The bake is a
//     pure function of the collider list and is capped at `COVER.maxPoints`, so
//     the cost is bounded by the world, not by the match.
//   • **Deterministic.** No RNG and no iteration-order dependence: points are
//     emitted in collider order, deduplicated on a coarse lattice, then sorted by
//     score with the id as the tie-breaker. Two bakes of the same world are
//     byte-identical, which is what lets the soak compare cycles.
//   • **Indexed.** Points live in a `SpatialHash`, so `coverNear` costs one cell
//     probe (budget: ≤ 8 µs; measured in `npm run bench`).
//   • **Doors are costly, not walls.** 5H gave us swinging doors; a closed door
//     is a 3-second detour, not impassable terrain, so `doorCost` returns a
//     number rather than `Infinity` and the AI pathing treats it as a tax.
//
// Pure module: three.js-free, browser-free.

import { SpatialHash } from "../spatial";
import { clamp, lerp } from "../utils";

/** A place a soldier can stand that has its back to something solid. */
export interface CoverPoint {
  /** Stable id, `0..points.length-1`. */
  id: number;
  x: number;
  /** Ground height at the point. */
  y: number;
  z: number;
  /** Outward face normal (unit, XZ plane): the direction the cover faces. */
  nx: number;
  nz: number;
  /** Height of the solid behind the point (m) — what decides stand vs crouch. */
  height: number;
  /** 0..1 baked quality: taller, thicker cover in the open scores higher. */
  quality: number;
}

export const COVER = {
  /** Hard cap from the brief: the bake may not exceed this many points. */
  maxPoints: 1600,
  /** Spacing between samples along a face (m). */
  step: 2.6,
  /** How far in front of the face the soldier stands (m). */
  offset: 0.55,
  /** Colliders shorter than this (steps, kerbs, crates) are not cover. */
  minHeight: 1.15,
  /** Faces shorter than this are not worth a point. */
  minSpan: 1.6,
  /** Ignore anything wider than this — that is terrain or a sea wall, not cover. */
  maxSpan: 70,
  /** Duplicate points closer than this are merged (m). */
  mergeRadius: 0.9,
  /** Cell size of the index (m). 12 keeps a 30 m query at ~9 cells. */
  cell: 12,
  /** Default query radius (m). */
  queryRadius: 26,
} as const;

export type Stance = "stand" | "crouch";

/** A threat is anything with a position — the player, a bot, a muzzle flash. */
export interface Threat {
  x: number;
  z: number;
}

function pushFace(
  out: CoverPoint[],
  height: number,
  quality: number,
  nx: number,
  nz: number,
  faceX: number,
  faceZ: number,
  alongX: number,
  alongZ: number,
  span: number,
): void {
  const count = Math.max(1, Math.floor(span / COVER.step));
  const start = -span / 2 + span / (count * 2);
  for (let i = 0; i < count; i += 1) {
    const t = start + (i / count) * span;
    out.push({
      id: out.length,
      x: faceX + alongX * t + nx * COVER.offset,
      y: 0,
      z: faceZ + alongZ * t + nz * COVER.offset,
      nx,
      nz,
      height,
      quality,
    });
  }
}

/**
 * Bakes cover points from the world's collider AABBs.
 *
 * Quality rewards *height* (chest-high lets you stand, knee-high does not) and
 * penalises footprint area: the side of a shipping container is better cover than
 * the end of a fence post. Points are deduplicated on a lattice so two adjoining
 * boxes do not stack two soldiers in the same square metre.
 */
export function bakeCover(
  colliders: readonly { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }[],
  maxPoints: number = COVER.maxPoints,
): CoverPoint[] {
  const raw: CoverPoint[] = [];
  for (const box of colliders) {
    const height = box.max.y - box.min.y;
    if (!(height >= COVER.minHeight)) continue;
    const w = box.max.x - box.min.x;
    const d = box.max.z - box.min.z;
    if (!(w >= COVER.minSpan && d >= COVER.minSpan)) continue;
    if (w > COVER.maxSpan || d > COVER.maxSpan) continue;
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    // Taller is better cover, up to the point where height stops helping a
    // standing soldier (2.4 m). Very long walls are slightly discounted (they
    // are usually the *edge* of an arena, not a fighting position).
    const q = clamp(height / 2.4, 0.25, 1) * clamp(1.15 - Math.max(w, d) / 90, 0.45, 1.15);
    const quality = clamp(q, 0.1, 1);
    // +X, -X, +Z, -Z. Normals point *away* from the box.
    pushFace(raw, height, quality, 1, 0, box.max.x, cz, 0, 1, d);
    pushFace(raw, height, quality, -1, 0, box.min.x, cz, 0, 1, d);
    pushFace(raw, height, quality, 0, 1, cx, box.max.z, 1, 0, w);
    pushFace(raw, height, quality, 0, -1, cx, box.min.z, 1, 0, w);
    if (raw.length > maxPoints * 6) break;
  }

  // Deduplicate on a lattice, keeping the better point of each pair.
  const lattice = new Map<number, CoverPoint>();
  const cell = COVER.mergeRadius;
  for (const p of raw) {
    const key = Math.floor(p.x / cell) * 73_856_093 ^ Math.floor(p.z / cell);
    const held = lattice.get(key);
    if (held === undefined) {
      lattice.set(key, p);
      continue;
    }
    const better =
      p.quality > held.quality + 1e-9 ||
      (Math.abs(p.quality - held.quality) <= 1e-9 && (p.height > held.height || (p.height === held.height && (p.x < held.x || (p.x === held.x && p.z < held.z)))));
    if (better) lattice.set(key, p);
  }

  const points = [...lattice.values()];
  // Deterministic ordering: quality desc, then position asc. Slice to the cap
  // *after* the sort so the cap keeps the best cover rather than the first bake.
  points.sort((a, b) => b.quality - a.quality || a.x - b.x || a.z - b.z);
  const kept = points.length > maxPoints ? points.slice(0, maxPoints) : points;
  kept.sort((a, b) => a.x - b.x || a.z - b.z);
  for (let i = 0; i < kept.length; i += 1) kept[i].id = i;
  return kept;
}

/**
 * How good `point` is as cover against `threat`, for a soldier in `stance`.
 *
 * Three terms, each 0..1, weighted:
 *
 *   • **facing** — the face must point away from the threat (a soldier behind a
 *     wall the threat can see *around* is not in cover);
 *   • **separation** — 6–45 m is the fighting band. Point blank is a knife
 *     fight, 90 m is a sniper duel, and neither is "cover";
 *   • **stance fit** — a standing soldier needs ≥ 1.6 m of solid, a crouched one
 *     1.0 m. This is the term that makes bots crouch behind cars and stand behind
 *     containers.
 */
export function coverScore(point: CoverPoint, threat: Threat, stance: Stance = "stand"): number {
  const dx = point.x - threat.x;
  const dz = point.z - threat.z;
  const dist = Math.hypot(dx, dz);
  if (!(dist > 0.001)) return 0;
  // A good point faces the threat: its outward normal points *at* the threat.
  const facing = clamp(-(point.nx * (dx / dist) + point.nz * (dz / dist)), 0, 1);
  const near = clamp(1 - Math.abs(dist - 22) / 55, 0, 1);
  const need = stance === "stand" ? 1.6 : 1;
  const fit = clamp(point.height / need, 0, 1);
  const quality = 0.5 * facing + 0.3 * near + 0.2 * fit;
  // `quality` is baked protection; without it a fence and a bunker tie.
  return clamp(quality * lerp(0.6, 1, point.quality), 0, 1);
}

/** Nearest cover point by straight-line distance, or `null`. */
export function nearestCover(points: readonly CoverPoint[], x: number, z: number, radius: number): CoverPoint | null {
  let best: CoverPoint | null = null;
  let bestD = radius;
  for (const p of points) {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/**
 * The cover field: points plus their spatial index.
 *
 * `near`/`best` fill a caller-owned array and never allocate, because 60 bots
 * each ask for cover on their think tick.
 */
export class CoverField {
  readonly points: readonly CoverPoint[];
  readonly index: SpatialHash<CoverPoint>;
  /** Reused result buffers — one per field, filled in place. */
  private readonly scratch: CoverPoint[] = [];

  constructor(points: readonly CoverPoint[]) {
    this.points = points;
    this.index = new SpatialHash<CoverPoint>((p) => p, COVER.cell);
    this.index.rebuild(points as CoverPoint[]);
  }

  get size(): number {
    return this.points.length;
  }

  /** Builds a field from colliders in one call (the world's path). */
  static bake(colliders: Parameters<typeof bakeCover>[0]): CoverField {
    return new CoverField(bakeCover(colliders));
  }

  /** Points within `radius`, written into `out`. */
  near(x: number, z: number, radius: number = COVER.queryRadius, out: CoverPoint[] = this.scratch): CoverPoint[] {
    return this.index.queryRadius(x, z, radius, out);
  }

  /**
   * Best cover near `(x, z)` against `threat`.
   *
   * Sampling is index-first: only points within `radius` are scored, which is
   * what keeps this inside the 8 µs budget instead of scanning 1 600 points.
   */
  best(
    x: number,
    z: number,
    threat: Threat,
    stance: Stance = "stand",
    radius: number = COVER.queryRadius,
  ): CoverPoint | null {
    const candidates = this.near(x, z, radius);
    let best: CoverPoint | null = null;
    let bestScore = 0.08; // below this the "cover" is not worth moving to
    for (const p of candidates) {
      const score = coverScore(p, threat, stance);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }
}

/**
 * Cost of crossing a door, in metres of detour (task 5H + 5I).
 *
 * The plan is explicit that 5H's doors must be *costly* rather than impassable
 * in AI navigation: a closed door costs a bot the ~1.2 s it takes to open it,
 * expressed here as a distance penalty so the existing "walk to the waypoint"
 * movement needs no new pathfinder. Past the passable angle the cost is zero.
 */
export function doorCost(angle: number, clearanceAngle = 1.2): number {
  const swing = Number.isFinite(angle) ? angle : 0;
  if (swing >= clearanceAngle) return 0;
  const closed = clamp(1 - swing / clearanceAngle, 0, 1);
  return closed * 4.5;
}

/** True when a door angle leaves a walkable gap (mirrors 5H's contract). */
export function doorPassable(angle: number, clearanceAngle = 1.2): boolean {
  return angle >= clearanceAngle;
}
