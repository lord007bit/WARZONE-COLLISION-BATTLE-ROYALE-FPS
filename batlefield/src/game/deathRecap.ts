// ============================================================
// DEATH RECAP — the K.I.A. card's numbers, free of three.js and React
// ============================================================
//
// The engine records every hit the player takes; the death card shows the last
// few. Both the recording rules (merge rapid repeats from one source, cap the
// list) and the elimination distance live here so they can be tested directly
// instead of being buried in `Game`.

import type { DamageRecapEntry } from "./types";

/** One recorded hit, with the match time it landed. */
export interface DamageRecap extends DamageRecapEntry {
  t: number;
}

/** Hits kept for the card. Older entries are discarded. */
export const RECAP_LIMIT = 5;

/** Hits from the same source inside this window are merged into one line. */
export const RECAP_MERGE_WINDOW = 1.2;

/** A point in world space; structural so `THREE.Vector3` fits without importing it. */
export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Appends a hit to the recap (mutating, because the engine owns the list).
 *
 * Zone ticks and sustained fire would otherwise bury the shot that actually
 * mattered, so repeats from the same source within `RECAP_MERGE_WINDOW` seconds
 * accumulate instead of pushing a new line. Non-finite or non-positive damage
 * is ignored, and the list never grows past `RECAP_LIMIT`.
 */
export function recordRecap(
  list: DamageRecap[],
  source: string,
  amount: number,
  time: number,
): void {
  const dealt = Math.round(amount);
  if (!Number.isFinite(dealt) || dealt <= 0) return;
  const at = Number.isFinite(time) ? time : 0;
  const last = list[list.length - 1];
  if (last && last.source === source && at - last.t < RECAP_MERGE_WINDOW) {
    last.amount = Math.min(last.amount + dealt, 999);
    last.t = at;
    return;
  }
  list.push({ source, amount: Math.min(dealt, 999), t: at });
  while (list.length > RECAP_LIMIT) list.shift();
}

/** Strips the timestamps for the wire payload. */
export function recapEntries(list: readonly DamageRecap[]): DamageRecapEntry[] {
  return list.map(({ source, amount }) => ({ source, amount }));
}

/**
 * Distance from the shooter to the player, in whole metres.
 *
 * Environmental deaths have no origin, so the answer is 0 ("—" on the card)
 * rather than a fabricated number.
 */
export function eliminationDistance(origin: Point3 | null, target: Point3 | null): number {
  if (!origin || !target) return 0;
  const d = Math.hypot(origin.x - target.x, origin.y - target.y, origin.z - target.z);
  if (!Number.isFinite(d)) return 0;
  return Math.max(0, Math.min(999, Math.round(d)));
}
