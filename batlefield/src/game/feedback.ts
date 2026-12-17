// ============================================================
// FEEDBACK — the rules behind the combat read-outs (Phase 5C)
// ============================================================
//
// Presentation is allowed to be arbitrary; the *thresholds* it presents are not.
// Whether two kills read as a double, whether a bullet went "past your ear", and
// how long a plate is considered shattered are gameplay decisions, so they live
// here as pure functions with no React and no `three`:
//
//   • `MULTI_KILL_WINDOW` — kills chained inside this window escalate the banner;
//     outside it the chain resets to one.
//   • `NEAR_MISS_RADIUS` — the perpendicular distance at which a passing round
//     cracks. Four metres is close enough to be alarming, far enough that a
//     firefight does not rattle constantly.
//   • `PLATE_SHARDS` / `PLATE_FLINCH` — a broken plate throws a readable number
//     of shards and staggers the wearer for a beat.
//
// Everything is expressed in metres, radians and seconds; the HUD converts.

/** Kills inside this many seconds of each other chain into one banner. */
export const MULTI_KILL_WINDOW = 4.5;

/** A round closer than this to the head counts as a near miss. */
export const NEAR_MISS_RADIUS = 4;

/** How far a near miss must be from the muzzle to be audible at all. */
export const NEAR_MISS_RANGE = 90;

/** Shards thrown when a plate breaks — fixed, so the read is consistent. */
export const PLATE_SHARDS = 8;

/** Seconds of stagger after a plate breaks. */
export const PLATE_FLINCH = 0.35;

export interface ChainState {
  /** Consecutive kills inside the window; 0 when the chain has lapsed. */
  count: number;
  /** Seconds left before the chain resets. */
  timeLeft: number;
}

export const EMPTY_CHAIN: ChainState = { count: 0, timeLeft: 0 };

/** Counts a kill: extends a live chain, otherwise starts a new one. */
export function chainOnKill(prev: ChainState): ChainState {
  const chained = prev.timeLeft > 0 && prev.count > 0;
  return { count: chained ? prev.count + 1 : 1, timeLeft: MULTI_KILL_WINDOW };
}

/** Advances the chain clock; returns the same object when nothing changes. */
export function chainTick(prev: ChainState, dt: number): ChainState {
  if (!(dt > 0) || prev.timeLeft <= 0) return prev;
  const timeLeft = Math.max(0, prev.timeLeft - dt);
  if (timeLeft > 0) return { count: prev.count, timeLeft };
  return { count: 0, timeLeft: 0 };
}

/** The banner text for a chain length; empty below a double kill. */
export function chainLabel(count: number): string {
  if (count <= 1) return "";
  if (count === 2) return "DOUBLE KILL";
  if (count === 3) return "TRIPLE KILL";
  if (count === 4) return "QUAD KILL";
  return "MULTI KILL";
}

/** True when a round passing `miss` metres from the head should crack. */
export function isNearMiss(miss: number, range: number): boolean {
  if (!Number.isFinite(miss) || !Number.isFinite(range)) return false;
  return miss < NEAR_MISS_RADIUS && range < NEAR_MISS_RANGE;
}

/**
 * Where a near miss came from, as a signed sine of the bearing relative to the
 * player's facing: −1 is hard left, +1 is hard right, 0 is dead ahead or behind.
 * The audio layer pans on it.
 */
export function nearMissPan(bearing: number, yaw: number): number {
  if (!Number.isFinite(bearing) || !Number.isFinite(yaw)) return 0;
  return Math.max(-1, Math.min(1, Math.sin(bearing - yaw)));
}
